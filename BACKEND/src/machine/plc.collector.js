const fs = require('fs/promises');
const path = require('path');
const os = require('os');

function createCollector({ sample, persist, directory, maxQueueFiles = 20000, recording = null, publishLive = null, log = (event, details) => console.log('[PLC-COLLECTOR]', JSON.stringify({ timestamp: new Date().toISOString(), event, ...details })) }) {
  const list = async () => {
    try {
      const names = (await fs.readdir(directory)).filter(name => /^[a-f0-9]{64}\.json$/.test(name));
      const dated = await Promise.all(names.map(async name => ({ name, time: (await fs.stat(path.join(directory, name))).mtimeMs })));
      return dated.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name)).map(item => item.name);
    }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  };
  async function flush(files) {
    let uploaded = 0;
    for (const file of files.slice(0, 20)) {
      try {
        const filePath = path.join(directory, file);
        const queued = JSON.parse(await fs.readFile(filePath, 'utf8'));
        await persist(queued);
        await fs.unlink(filePath);
        uploaded++;
        log('database.saved', { sampleId: queued.sampleId, machineId: queued.machineId, sampledAt: queued.sampledAt });
      } catch (error) {
        log('database.pending', { queued: files.length - uploaded, message: error.message });
        break;
      }
    }
    return uploaded;
  }
  async function tick() {
    let files = await list();
    // Drain even when PLC/VPN is unavailable. Never delete unacknowledged samples.
    let uploaded = files.length ? await flush(files) : 0;
    files = await list();
    if (files.length >= maxQueueFiles) {
      log('queue.full', { queued: files.length, limit: maxQueueFiles });
      throw Error('PLC outbox is full. Restore database delivery; collection paused to protect disk space.');
    }
    const { live, recording: sampleRecording } = await sample();
    if (publishLive) {
      try { await publishLive(live); }
      catch (error) { log('live.pending', { message: error.message }); }
    }
    if (live.cached) return { live, queued: files.length, uploaded };
    let decision;
    const checkpoint = path.join(directory, 'recording-state.json');
    if (recording) {
      let previous = null;
      try { previous = JSON.parse(await fs.readFile(checkpoint, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      decision = require('./plc.recording').recordingDecision(previous, live, recording);
      if (!decision.save) return { live, queued: files.length, uploaded, recorded: false };
    }
    const envelope = require('./machine.telemetry').envelope(live);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const target = path.join(directory, envelope.sampleId + '.json');
    const handle = await fs.open(target + '.tmp', 'w', 0o600);
    try { await handle.writeFile(JSON.stringify(envelope)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(target + '.tmp', target);
    const folder = await fs.open(directory, 'r');
    try { await folder.sync(); } finally { await folder.close(); }
    // Checkpoint only after the sample is durable. A crash before this point
    // may cause a repeated observation, never loss of the queued observation.
    if (decision) {
      const state = await fs.open(checkpoint + '.tmp', 'w', 0o600);
      try { await state.writeFile(JSON.stringify(decision.state)); await state.sync(); }
      finally { await state.close(); }
      await fs.rename(checkpoint + '.tmp', checkpoint);
      const stateFolder = await fs.open(directory, 'r');
      try { await stateFolder.sync(); } finally { await stateFolder.close(); }
    }
    log('sample.saved_locally' , { sampleId: envelope.sampleId, quality: live.quality, signals: live.successCount || 0, localHistoryError: sampleRecording?.error || null });
    // Newly generated samples are eligible immediately without retrying failed old files twice.
    if (!files.length) uploaded += await flush(await list());
    return { live, queued: (await list()).length, uploaded };
  }
  return { tick };
}

// Each failed attempt is closed before a retry, so stale MongoClients cannot
// accumulate sockets while the PLC continues saving samples locally.
function createDatabaseConnector({ mongoose, uri, now = Date.now, retryDelayMs = 30000, log = console.log }) {
  let pending = null, retryAt = 0, stopped = false;
  function connect() {
    if (stopped || mongoose.connection.readyState === 1) return pending;
    if (pending || mongoose.connection.readyState === 2 || now() < retryAt) return pending;
    pending = (async () => {
      try {
        await mongoose.disconnect();
        await mongoose.connect(uri, {
          serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000,
          maxPoolSize: 10, minPoolSize: 0, maxConnecting: 2, maxIdleTimeMS: 60000, socketTimeoutMS: 10000,
        });
        log('[PLC-COLLECTOR] database.connected');
      } catch {
        await mongoose.disconnect().catch(() => {});
        retryAt = now() + retryDelayMs;
        log('[PLC-COLLECTOR] database.unavailable; samples remain queued; retry in 30 seconds');
      } finally { pending = null; }
    })();
    return pending;
  }
  async function close() {
    stopped = true;
    if (pending) await pending;
    await mongoose.disconnect();
  }
  return { connect, close };
}

async function main() {
  require('dotenv').config({ path: process.env.PLC_ENV_FILE || path.join(__dirname, '../../.env'), quiet: true });
  const mongoose = require('mongoose');
  const { loadConfig } = require('./plc.config');
  const config = loadConfig();
  const recording = require('./plc.recording').recordingConfig();
  if (!config.enabled || config.errors.length || !config.tags.length) throw Error('PLC configuration is not ready: ' + config.errors.join('; '));
  if (!process.env.MONGO_URI) throw Error('MONGO_URI is required for database collection');
  const root = process.env.PLC_STATE_DIR || path.join(__dirname, '../../data');
  const maxQueueFiles = Number(process.env.PLC_OUTBOX_MAX_FILES || 20000);
  if (!Number.isInteger(maxQueueFiles) || maxQueueFiles < 1 || maxQueueFiles > 100000) throw Error('PLC_OUTBOX_MAX_FILES must be 1–100000');
  const historyDays = Number(process.env.PLC_LOCAL_HISTORY_DAYS || 7);
  if (!Number.isInteger(historyDays) || historyDays < 1 || historyDays > 90) throw Error('PLC_LOCAL_HISTORY_DAYS must be 1–90');
  const lock = path.join(root, 'plc-collector.lock');
  await fs.mkdir(root, { recursive: true });
  try { await fs.mkdir(lock); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let previous;
    try { previous = JSON.parse(await fs.readFile(path.join(lock, 'owner.json'), 'utf8')); } catch { throw Error('Collector lock exists without an owner. Check that no collector is starting.'); }
    if (previous.host !== os.hostname()) throw Error('Collector lock belongs to another host');
    try { process.kill(previous.pid, 0); throw Error(`Collector is already running (PID ${previous.pid})`); }
    catch (cause) { if (cause.code !== 'ESRCH') throw cause; }
    await fs.unlink(path.join(lock, 'owner.json')); await fs.rmdir(lock); await fs.mkdir(lock);
  }
  await fs.writeFile(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, host: os.hostname() }), { mode: 0o600 });
  const { assertVpnRoute } = require('./plc.vpn');
  const historyDirectory = path.join(root, 'plc-history');
  const overview = require('./machine.overview').createOverview({ directory: historyDirectory });
  const collector = createCollector({
    sample: async () => {
      await assertVpnRoute(config);
      return overview.sample({ record: false });
    },
    persist: require('./machine.telemetry').save,
    publishLive: require('./machine.telemetry').publishLive,
    directory: path.join(root, 'plc-outbox'), maxQueueFiles, recording
  });
  let maintenanceAt = 0;
  let failedAttempts = 0;
  async function writeHealth(data) {
    const file = path.join(root, 'health.json');
    await fs.writeFile(file + '.tmp', JSON.stringify({ ...data, checkedAt: new Date().toISOString(), machineId: require('./machine.telemetry').machineId() }), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  }
  let stopped = false, timer, wake;
  const database = createDatabaseConnector({ mongoose, uri: process.env.MONGO_URI });
  const stop = () => { stopped = true; clearTimeout(timer); wake?.(); require('./plc.protocol').closeConnections(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  console.log('[PLC-COLLECTOR] Background collection started; page can be closed. Ctrl+C stops collection.');
  try {
    while (!stopped) {
      const cycleStarted = Date.now();
      database.connect();
      try {
        const result = await collector.tick();
        const good = result?.live?.quality === 'GOOD';
        failedAttempts = good ? 0 : Math.min(failedAttempts + 1, 6);
        await writeHealth({ state: good ? 'READING' : 'DEGRADED', quality: result?.live?.quality || null, queued: result?.queued, sampledAt: result?.live?.timestamp });
        if (Date.now() > maintenanceAt) {
          maintenanceAt = Date.now() + 3600000;
          const cutoff = new Date(Date.now() - historyDays * 86400000).toISOString().slice(0, 10);
          const names = await fs.readdir(historyDirectory).catch(() => []);
          for (const name of names) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name) && name.slice(0, 10) < cutoff) await fs.unlink(path.join(historyDirectory, name));
        }
      } catch (error) {
        failedAttempts = Math.min(failedAttempts + 1, 6);
        require('./plc.protocol').closeConnections();
        console.error('[PLC-COLLECTOR] sample.failed', error.message);
        await writeHealth({ state: 'DEGRADED', error: error.message });
      }
      if (stopped) break;
      await new Promise(resolve => { wake = resolve; timer = setTimeout(resolve, Math.max(100, Math.min(60000, config.pollMs * (2 ** failedAttempts)) - (Date.now() - cycleStarted))); });
      wake = null;
    }
  } finally {
    await writeHealth({ state: 'STOPPED' }).catch(() => {});
    await database.close();
    await fs.unlink(path.join(lock, 'owner.json')); await fs.rmdir(lock);
  }
}
if (require.main === module) main().catch(error => { console.error('[PLC-COLLECTOR]', error.message); process.exitCode = 1; });
module.exports = { main, createCollector, createDatabaseConnector };

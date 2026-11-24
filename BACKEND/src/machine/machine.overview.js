const fs = require('fs/promises');
const path = require('path');
const service = require('./machine.service');

function createOverview({ directory = path.join(__dirname, '../../data/plc-history'), read = service.getMachineData } = {}) {
  let queue = Promise.resolve();
  let lastTimestamp = null;
  async function history() {
    let files;
    try { files = (await fs.readdir(directory)).filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort().reverse(); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const rows = [];
    for (const name of files.slice(0, 7)) {
      const file = await fs.open(path.join(directory, name), 'r');
      let text;
      try {
        const { size } = await file.stat();
        const start = Math.max(0, size - 1024 * 1024);
        const buffer = Buffer.alloc(size - start);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
        text = buffer.subarray(0, bytesRead).toString('utf8');
        if (start) text = text.slice(text.indexOf('\n') + 1);
      } finally { await file.close(); }
      for (const line of text.trim().split('\n').reverse()) {
        if (!line) continue;
        try { rows.push(JSON.parse(line)); } catch { /* Ignore an incomplete final line after interruption. */ }
        if (rows.length >= 300) return rows.reverse();
      }
    }
    return rows.reverse();
  }
  async function sample({ record: shouldRecord = true } = {}) {
    const live = await read();
    let recordingError = null;
    const record = { timestamp: live.timestamp, machineName: live.machineName, protocol: live.plc.protocol,
      quality: live.quality, mappingConfirmed: live.mappingConfirmed,
      rows: live.rows.map(row => ({ id: row.id, value: row.value, rawWords: row.rawWords, quality: row.quality, sampledAt: row.sampledAt, error: row.error })) };
    const save = queue.then(async () => {
      if (!shouldRecord || live.cached || lastTimestamp === record.timestamp || live.quality === 'NOT_READY') return;
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      await fs.appendFile(path.join(directory, record.timestamp.slice(0, 10) + '.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 });
      lastTimestamp = record.timestamp;
    });
    queue = save.catch(() => {});
    try { await save; } catch (error) { recordingError = `Local history could not be saved: ${error.message}`; }
    let recorded = [];
    try { recorded = await history(); } catch (error) { recordingError = `Local history could not be loaded: ${error.message}`; }
    return { live, history: recorded, recording: { location: 'Factory computer', mode: 'Samples recorded while overview is refreshing', error: recordingError, shown: recorded.length } };
  }
  return { sample, history };
}
module.exports = { ...createOverview(), createOverview };

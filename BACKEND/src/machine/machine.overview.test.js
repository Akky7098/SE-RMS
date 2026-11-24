const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createOverview } = require('./machine.overview');
const { createMonitorApp } = require('./plc.monitor.server');
const { integerReadback, machineState } = require('./machine.presentation');
test('machine colours require a fresh verified BOOL signal; absence or stale data never means stopped', () => {
  const now = Date.now();
  const live = { timestamp: new Date(now).toISOString(), pollIntervalMs: 5000, mappingConfirmed: true,
    mapping: [{ id: 'machine_running', type: 'BOOL' }], rows: [{ id: 'machine_running', quality: 'GOOD', value: true }] };
  assert.equal(machineState(live, now).tone, 'running');
  assert.equal(machineState({ ...live, rows: [{ ...live.rows[0], value: false }] }, now).tone, 'stopped');
  assert.equal(machineState({ ...live, mapping: [] }, now).tone, 'unknown');
  assert.equal(machineState({ ...live, mappingConfirmed: false }, now).tone, 'unknown');
  assert.equal(machineState({ ...live, rows: [{ ...live.rows[0], quality: 'BAD' }] }, now).tone, 'unknown');
  assert.equal(machineState(live, now + 30000).tone, 'unknown');
});
test('HMI integer presentation matches photographed values without treating failures as zero', () => {
  assert.equal(integerReadback({ quality: 'GOOD', rawWords: [652, 0] }), 652);
  assert.equal(integerReadback({ quality: 'GOOD', rawWords: [22, 0] }), 22);
  assert.equal(integerReadback({ quality: 'GOOD', rawWords: [0, 1] }), 65536);
  assert.equal(integerReadback({ quality: 'BAD', rawWords: [652, 0] }), null);
  assert.equal(integerReadback({ quality: 'GOOD', rawWords: [] }), null);
});
const fixture = { timestamp: '2026-10-29T07:40:00.000Z', machineName: 'Test', plc: { protocol: 'FINS_TCP' }, quality: 'GOOD', mappingConfirmed: false, rows: [{ id: 'actual_pieces_count', value: 9e-43, rawWords: [652, 0], quality: 'GOOD', sampledAt: '2026-10-29T07:40:00.000Z', error: null }] };
test('overview persists original raw values across instances and deduplicates concurrent samples', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plc-history-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const overview = createOverview({ directory, read: async () => fixture });
  await Promise.all([overview.sample(), overview.sample()]);
  const restored = createOverview({ directory });
  const history = await restored.history();
  assert.equal(history.length, 1);
  assert.equal(history[0].mappingConfirmed, false);
  assert.equal(history[0].rows[0].value, 9e-43, 'Never substitute a plausible integer');
  assert.deepEqual(history[0].rows[0].rawWords, [652, 0]);
});
test('failed reads are recorded as missing values, and cache hits do not become new observations', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plc-history-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const bad = { ...fixture, quality: 'BAD', rows: [{ ...fixture.rows[0], value: null, rawWords: [], quality: 'BAD', error: 'Disconnected' }] };
  const overview = createOverview({ directory, read: async () => bad });
  const result = await overview.sample();
  assert.equal(result.history[0].rows[0].value, null);
  assert.equal(result.history[0].quality, 'BAD');
  const cached = createOverview({ directory, read: async () => ({ ...fixture, cached: true, timestamp: '2026-10-29T07:41:00.000Z' }) });
  assert.equal((await cached.sample()).history.length, 1);
});
test('storage failure is explicit without discarding a live PLC sample', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plc-history-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'not-a-directory'); await fs.writeFile(file, 'x');
  const result = await createOverview({ directory: file, read: async () => fixture }).sample();
  assert.equal(result.live.quality, 'GOOD');
  assert(result.recording.error);
});
test('overview page and assets load while machine history and samples require authentication', async t => {
  const server = await new Promise((resolve, reject) => {
    const instance = createMonitorApp().listen(0, '127.0.0.1', () => resolve(instance)); instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/machine`;
  for (const suffix of ['/overview', '/overview.js', '/presentation.js', '/overview.css']) assert.equal((await fetch(base + suffix)).status, 200);
  for (const suffix of ['/overview-data', '/history.csv']) assert([401, 503].includes((await fetch(base + suffix)).status));
  const redirect = await fetch(base + '/overview/', { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), '/api/machine/overview');
});

 test('live-only refresh returns readings without writing history', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plc-live-only-'));
  try {
    const overview = createOverview({ directory, read: async () => fixture });
    const result = await overview.sample({ record: false });
    assert.equal(result.live, fixture);
    assert.equal(result.history.length, 0);
    assert.deepEqual(await fs.readdir(directory), []);
    await overview.sample();
    assert.equal((await overview.history()).length, 1);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

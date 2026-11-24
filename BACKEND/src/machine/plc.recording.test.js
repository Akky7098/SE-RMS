const test = require('node:test');
const assert = require('node:assert/strict');
const { recordingDecision } = require('./plc.recording');
const live = (time, count = 1, speed = 80, quality = 'GOOD') => ({
  timestamp: new Date(time).toISOString(), quality, mappingConfirmed: true,
  rows: [
    { id: 'actual_pieces_count', rawWords: [count, 0], quality },
    { id: 'set_blade_speed', rawWords: [speed, 0], quality }
  ]
});
const config = { heartbeatMs: 900000, piece: { tag: 'actual_pieces_count', epoch: 'job1', encoding: 'UINT32_LSW_BE' } };
test('verified counter recording ignores changing speed and timestamps, records completed-count changes', () => {
  const initial = recordingDecision(null, live(1000), config);
  assert.equal(initial.save, true);
  assert.equal(recordingDecision(initial.state, live(6000, 1, 90), config).save, false);
  assert.equal(recordingDecision(initial.state, live(11000, 2), config).save, true);
  assert.equal(recordingDecision(initial.state, live(901000), config).save, true);
  assert.equal(recordingDecision(initial.state, live(6000, 1, 80, 'BAD'), config).save, true);
});
test('unverified telemetry preserves register changes and validates timestamps', () => {
  const telemetry = { heartbeatMs: 900000, piece: null };
  const first = recordingDecision(null, live(1000), telemetry);
  assert.equal(recordingDecision(first.state, live(6000), telemetry).save, false);
  assert.equal(recordingDecision(first.state, live(6000, 1, 81), telemetry).save, true);
  assert.throws(() => recordingDecision(null, { timestamp: 'bad' }, telemetry));
});
test('durable collector checkpoint suppresses identical readings after restart', async () => {
  const fs = require('fs/promises');
  const os = require('os');
  const path = require('path');
  const { createCollector } = require('./plc.collector');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'plc-recording-'));
  let time = 1000, saved = 0;
  const options = { directory, recording: config, log: () => {},
    sample: async () => ({ live: live(time) }), persist: async () => { saved++; } };
  try {
    await createCollector(options).tick();
    time = 6000;
    await createCollector(options).tick();
    assert.equal(saved, 1);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planPieces, pieceConfig } = require('./machine.pieces');
const config = { tag: 'actual_pieces_count', encoding: 'UINT32_LSW_BE', epoch: 'job1' };
const sample = (count, second = 0, quality = 'GOOD') => ({ machineId: 'one', sampleId: `sample-${second}`, sampledAt: new Date(Date.UTC(2026, 10, 19, 0, 0, second)).toISOString(), live: { rows: [{ id: config.tag, quality, rawWords: [count, 0] }] } });
test('baseline and unchanged count never create a cut; increment creates one observed event', () => {
  const baseline = planPieces(null, sample(200), config);
  assert.equal(baseline.event.kind, 'BASELINE'); assert.equal(baseline.event.quantity, 0);
  const unchanged = planPieces(baseline.state, sample(200, 5), config);
  assert.equal(unchanged.event, null);
  const next = planPieces(unchanged.state, sample(201, 10), config);
  assert.equal(next.event.kind, 'PIECE_OBSERVED'); assert.equal(next.event.quantity, 1);
  assert.equal(next.event.completedAt, null); assert.equal(next.event.intervalStart, sample(200, 5).sampledAt);
});
test('restart uses persisted state; replay is ignored and gaps never fabricate separate cuts', () => {
  const baseline = planPieces(null, sample(10), config).state;
  const recovered = planPieces(JSON.parse(JSON.stringify(baseline)), sample(13, 20), config);
  assert.equal(recovered.event.kind, 'COUNTER_GAP'); assert.equal(recovered.event.quantity, 3);
  assert.equal(planPieces(recovered.state, sample(13, 20), config).event, null);
  assert.equal(planPieces(recovered.state, sample(9, 5), config).event, null);
});
test('counter decrease halts attribution until an explicit epoch change', () => {
  const state = planPieces(null, sample(50), config).state;
  const reset = planPieces(state, sample(0, 5), config);
  assert.equal(reset.event.kind, 'COUNTER_RESET'); assert.equal(reset.state.halted, true);
  assert.equal(planPieces(reset.state, sample(1, 10), config).event, null);
  assert.equal(planPieces(reset.state, sample(1, 10), { ...config, epoch: 'job2' }).event.kind, 'BASELINE');
});
test('bad reads and unverified configurations cannot create production entries', () => {
  assert.equal(planPieces(null, sample(10, 0, 'BAD'), config).event, null);
  assert.equal(pieceConfig({}), null);
  assert.throws(() => pieceConfig({ PLC_PIECE_TRACKING: 'true' }), /verified retained/);
});

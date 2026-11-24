const crypto = require('crypto');

function pieceConfig(env = process.env) {
  if (env.PLC_PIECE_TRACKING !== 'true') return null;
  if (env.PLC_PIECE_COUNTER_VERIFIED !== 'true' || env.PLC_PIECE_COUNTER_RETAINED !== 'true') {
    throw Error('Piece tracking requires a verified retained completion counter');
  }
  const epoch = env.PLC_PIECE_COUNTER_EPOCH;
  const encoding = env.PLC_PIECE_COUNTER_ENCODING;
  if (!epoch || !/^[a-zA-Z0-9_-]{1,80}$/.test(epoch)) throw Error('Set PLC_PIECE_COUNTER_EPOCH after confirming counter reset/job boundaries');
  if (!['UINT16', 'UINT32_LSW_BE', 'UINT32_MSW_BE'].includes(encoding)) throw Error('Set the verified PLC_PIECE_COUNTER_ENCODING');
  return { epoch, encoding, tag: env.PLC_PIECE_COUNTER_TAG || 'actual_pieces_count' };
}

function counterOf(sample, config) {
  const row = sample.live?.rows?.find(item => item.id === config.tag);
  const words = row?.rawWords;
  if (row?.quality !== 'GOOD' || !Array.isArray(words) || !words.every(word => Number.isInteger(word) && word >= 0 && word <= 65535)) return null;
  if (config.encoding === 'UINT16') return words.length === 1 ? words[0] : null;
  if (words.length !== 2) return null;
  return config.encoding === 'UINT32_LSW_BE' ? words[0] + words[1] * 65536 : words[1] + words[0] * 65536;
}

// Pure state transition; database persistence wraps this in a transaction.
function planPieces(previous, sample, config) {
  const count = counterOf(sample, config);
  const observedAt = new Date(sample.sampledAt).toISOString();
  if (count === null) return { state: previous, event: null };
  if (previous && Date.parse(observedAt) <= Date.parse(previous.observedAt)) return { state: previous, event: null };
  const base = { machineId: sample.machineId, epoch: config.epoch, count, observedAt, halted: false };
  let kind, quantity = 0;
  if (!previous || previous.epoch !== config.epoch) kind = 'BASELINE';
  else if (previous.halted) return { state: previous, event: null };
  else if (count < previous.count) { kind = 'COUNTER_RESET'; base.halted = true; }
  else if (count === previous.count) return { state: base, event: null };
  else { quantity = count - previous.count; kind = quantity === 1 ? 'PIECE_OBSERVED' : 'COUNTER_GAP'; }
  const eventId = crypto.createHash('sha256').update(`${sample.machineId}:${config.epoch}:${sample.sampleId}:${kind}`).digest('hex');
  return { state: base, event: {
    eventId, machineId: sample.machineId, epoch: config.epoch, kind, quantity,
    counterFrom: previous?.epoch === config.epoch ? previous.count : null, counterTo: count,
    intervalStart: previous?.epoch === config.epoch ? previous.observedAt : null,
    observedAt, completedAt: null, sampleId: sample.sampleId,
    // Sequential polling is not an atomic PLC cycle snapshot.
    readingContext: sample.live.rows, contextQuality: 'OBSERVED_SNAPSHOT_NOT_LATCHED',
  } };
}
module.exports = { pieceConfig, counterOf, planPieces };

const crypto = require('crypto');

function recordingConfig(env = process.env) {
  const heartbeatMs = Number(env.PLC_RECORD_HEARTBEAT_MS || 900000);
  if (!Number.isInteger(heartbeatMs) || heartbeatMs < 60000 || heartbeatMs > 86400000) {
    throw Error('PLC_RECORD_HEARTBEAT_MS must be 60000–86400000');
  }
  return { heartbeatMs, piece: require('./machine.pieces').pieceConfig(env) };
}

// Polling and durable production records are independent. Never compare timestamps
// or fluctuating feed/speed when a verified completion counter drives recording.
function recordingDecision(previous, live, config) {
  const sampleTime = Date.parse(live.timestamp);
  if (!Number.isFinite(sampleTime)) throw Error('PLC sample timestamp is invalid');
  const rows = config.piece
    ? (live.rows || []).filter(row => row.id === config.piece.tag || row.id === 'machine_running')
    : (live.rows || []);
  if (config.piece && live.quality === 'GOOD' &&
      require('./machine.pieces').counterOf({ live }, config.piece) === null) {
    throw Error('Verified piece counter is not readable with the configured encoding');
  }
  const signature = crypto.createHash('sha256').update(JSON.stringify({
    quality: live.quality, mappingConfirmed: live.mappingConfirmed,
    epoch: config.piece?.epoch || null,
    rows: rows.map(row => ({ id: row.id, quality: row.quality,
      words: row.quality === 'GOOD' ? row.rawWords : null }))
      .sort((a, b) => a.id.localeCompare(b.id))
  })).digest('hex');
  const changed = !previous || previous.signature !== signature;
  const heartbeat = previous && sampleTime - previous.recordedAt >= config.heartbeatMs;
  return {
    save: changed || Boolean(heartbeat),
    reason: changed ? (config.piece ? 'COUNTER_OR_QUALITY_CHANGE' : 'REGISTER_OR_QUALITY_CHANGE') : 'HEARTBEAT',
    state: { signature, recordedAt: sampleTime }
  };
}
module.exports = { recordingConfig, recordingDecision };

const mongoose = require('mongoose');
const crypto = require('crypto');
const schema = new mongoose.Schema({
  sampleId: { type: String, required: true, unique: true },
  machineId: { type: String, required: true, index: true },
  sampledAt: { type: Date, required: true },
  receivedAt: { type: Date, required: true, default: Date.now },
  live: { type: mongoose.Schema.Types.Mixed, required: true }
}, { collection: 'machine_telemetry', bufferCommands: false });
schema.index({ machineId: 1, sampledAt: -1 });
const Telemetry = mongoose.models.MachineTelemetry || mongoose.model('MachineTelemetry', schema);
// One replaceable current document per machine; history stays change-based.
const latestSchema = new mongoose.Schema({
  machineId: { type: String, required: true, unique: true },
  receivedAt: Date, live: mongoose.Schema.Types.Mixed
}, { collection: 'machine_live', bufferCommands: false });
const MachineLive = mongoose.models.MachineLive || mongoose.model('MachineLive', latestSchema);
async function publishLive(live) {
  if (mongoose.connection.readyState !== 1) throw Error('Telemetry database is not connected');
  await MachineLive.updateOne({ machineId: machineId() },
    { $set: { live, receivedAt: new Date() } }, { upsert: true, maxTimeMS: 5000 });
}
const machineId = () => process.env.PLC_MACHINE_ID || 'indotech-lmga-01';
function envelope(live, id = machineId()) {
  return { sampleId: crypto.createHash('sha256').update(`${id}:${live.timestamp}`).digest('hex'), machineId: id, sampledAt: live.timestamp, live };
}
const pieceEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  machineId: { type: String, required: true },
  epoch: String, kind: String, quantity: Number, counterFrom: Number, counterTo: Number,
  intervalStart: Date, observedAt: Date, completedAt: Date, sampleId: String,
  readingContext: mongoose.Schema.Types.Mixed, contextQuality: String,
}, { collection: 'machine_piece_events', bufferCommands: false });
pieceEventSchema.index({ machineId: 1, observedAt: -1 });
const stateSchema = new mongoose.Schema({
  machineId: { type: String, required: true, unique: true }, epoch: String,
  count: Number, observedAt: Date, halted: Boolean,
}, { collection: 'machine_piece_states', bufferCommands: false });
const PieceEvent = mongoose.models.MachinePieceEvent || mongoose.model('MachinePieceEvent', pieceEventSchema);
const PieceState = mongoose.models.MachinePieceState || mongoose.model('MachinePieceState', stateSchema);
async function save(sample) {
  if (mongoose.connection.readyState !== 1) throw Error('Telemetry database is not connected');
  const { pieceConfig, planPieces } = require('./machine.pieces');
  const config = pieceConfig();
  const writeSample = session => Telemetry.updateOne({ sampleId: sample.sampleId },
    { $setOnInsert: { ...sample, receivedAt: new Date() } },
    { upsert: true, maxTimeMS: 5000, ...(session ? { session } : {}) });
  if (!config) { await writeSample(); return; }
  // Requires MongoDB replica set/Atlas transactions. On failure the durable outbox remains.
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (await Telemetry.exists({ sampleId: sample.sampleId }).session(session)) return;
      const previous = await PieceState.findOne({ machineId: sample.machineId }).session(session).lean();
      const plan = planPieces(previous, sample, config);
      if (plan.event) await PieceEvent.updateOne({ eventId: plan.event.eventId },
        { $setOnInsert: plan.event }, { upsert: true, session, maxTimeMS: 5000 });
      if (plan.state && plan.state !== previous) await PieceState.updateOne({ machineId: sample.machineId },
        { $set: plan.state }, { upsert: true, session, maxTimeMS: 5000 });
      await writeSample(session);
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 });
  } finally { await session.endSession(); }
}
function toHistory(sample) {
  const live = sample.live;
  return { timestamp: live.timestamp, quality: live.quality, mappingConfirmed: live.mappingConfirmed,
    rows: live.rows.map(row => ({ id: row.id, value: row.value, rawWords: row.rawWords, quality: row.quality, sampledAt: row.sampledAt, error: row.error })) };
}
async function overview(id = machineId()) {
  if (mongoose.connection.readyState !== 1) throw Object.assign(Error('Telemetry database is not connected'), { statusCode: 503 });
  const since = new Date(Date.now() - 7 * 86400000);
  const samples = await Telemetry.find({ machineId: id, sampledAt: { $gte: since } }).sort({ sampledAt: -1 }).limit(300).lean();
  const current = await MachineLive.findOne({ machineId: id }).lean().maxTimeMS(5000);
  if (!samples.length && !current) throw Object.assign(Error('No recorded PLC samples yet. Start the factory collector.'), { statusCode: 404 });
  const latest = current || samples[0];
  return { live: latest.live, history: samples.reverse().map(toHistory),
    recording: { location: 'Database', mode: 'Background factory collector', error: null, shown: samples.length, source: 'database',
      receivedAt: new Date(latest.receivedAt).toISOString(), stale: Date.now() - new Date(latest.sampledAt).getTime() > Math.max(20000, (latest.live.pollIntervalMs || 5000) * 3) } };
}
module.exports = { MachineLive, publishLive, PieceEvent, PieceState, Telemetry, envelope, save, overview, toHistory, machineId };

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { createCollector } = require('./plc.collector');
const { envelope, toHistory } = require('./machine.telemetry');
const live = { timestamp: '2026-10-29T08:00:00.000Z', quality: 'GOOD', successCount: 1, mappingConfirmed: false, rows: [{ id: 'feed', value: 6.6, rawWords: [1, 2], quality: 'GOOD' }] };
test('collector queues before upload, retains outage samples and replays them on recovery', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'collector-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let offline = true, index = 0;
  const saved = new Set(), events = [];
  const collector = createCollector({ directory, log: (event, data) => events.push({ event, data }),
    sample: async () => ({ live: { ...live, timestamp: new Date(Date.parse(live.timestamp) + index++ * 5000).toISOString() } }),
    persist: async sample => {
      assert((await fs.readdir(directory)).some(file => file === sample.sampleId + '.json'), 'Durable queue exists before upload');
      if (offline) throw Error('Network unavailable');
      saved.add(sample.sampleId);
    } });
  assert.equal((await collector.tick()).queued, 1);
  assert.equal(saved.size, 0);
  offline = false;
  const recovered = await collector.tick();
  assert.equal(recovered.uploaded, 2);
  assert.equal(recovered.queued, 0);
  assert.equal((await fs.readdir(directory)).length, 0);
  assert(events.some(entry => entry.event === 'database.pending'));
  assert.equal(events.filter(entry => entry.event === 'database.saved').length, 2);
});
test('sample IDs are stable per machine and timestamp; raw values and quality are preserved', () => {
  assert.equal(envelope(live, 'one').sampleId, envelope(live, 'one').sampleId);
  assert.notEqual(envelope(live, 'one').sampleId, envelope(live, 'two').sampleId);
  const result = toHistory({ live });
  assert.equal(result.mappingConfirmed, false);
  assert.deepEqual(result.rows[0].rawWords, [1, 2]);
  assert.equal(result.rows[0].value, 6.6);
});
test('cached reads do not generate queue entries or uploads', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'collector-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const collector = createCollector({ directory, sample: async () => ({ live: { ...live, cached: true } }), persist: () => assert.fail('No duplicate upload'), log() {} });
  await collector.tick();
  assert.equal((await fs.readdir(directory)).length, 0);
});

test('database retries close failed clients, back off and never accumulate pools', async () => {
  const { createDatabaseConnector } = require('./plc.collector');
  let clock=0,attempts=0,active=0,peak=0;
  const mongoose={connection:{readyState:0},disconnect:async()=>{active=0;mongoose.connection.readyState=0;},connect:async(uri,options)=>{
    assert.equal(options.maxPoolSize,10);assert.equal(options.minPoolSize,0);assert.equal(options.maxConnecting,2);
    attempts++;active++;peak=Math.max(peak,active);throw Error('Database unavailable');
  }};
  const database=createDatabaseConnector({mongoose,uri:'not-a-real-uri',now:()=>clock,log(){}});
  const first=database.connect();assert.equal(database.connect(),first);await first;
  assert.equal(attempts,1);assert.equal(active,0);
  await database.connect();assert.equal(attempts,1,'No retry on every PLC sample');
  for(let i=0;i<5;i++){clock+=30000;await database.connect();}
  assert.equal(attempts,6);assert.equal(peak,1);assert.equal(active,0);
  await database.close();clock+=30000;await database.connect();assert.equal(attempts,6);
});

test('successful collector connection is reused and closed on shutdown',async()=>{
  const { createDatabaseConnector } = require('./plc.collector');let attempts=0;
  const mongoose={connection:{readyState:0},disconnect:async()=>{mongoose.connection.readyState=0;},connect:async()=>{attempts++;mongoose.connection.readyState=1;}};
  const database=createDatabaseConnector({mongoose,uri:'not-a-real-uri',log(){}});
  await database.connect();await database.connect();assert.equal(attempts,1);
  await database.close();assert.equal(mongoose.connection.readyState,0);
});

test('queued samples replay even when VPN/PLC sampling fails', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'collector-vpn-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const item = envelope(live, 'test');
  await fs.writeFile(path.join(directory, item.sampleId + '.json'), JSON.stringify(item));
  let saves = 0;
  const collector = createCollector({ directory, log() {}, persist: async () => { saves++; }, sample: async () => { throw Error('VPN unavailable'); } });
  await assert.rejects(collector.tick(), /VPN unavailable/);
  assert.equal(saves, 1);
  assert.equal((await fs.readdir(directory)).length, 0);
});
test('full outbox prevents new PLC sampling and preserves unacknowledged readings', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'collector-full-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const item = envelope(live, 'test');
  const file = path.join(directory, item.sampleId + '.json');
  await fs.writeFile(file, JSON.stringify(item));
  const collector = createCollector({ directory, maxQueueFiles: 1, log() {}, persist: async () => { throw Error('DB unavailable'); }, sample: async () => assert.fail('Do not keep sampling with full storage') });
  await assert.rejects(collector.tick(), /outbox is full/);
  assert.deepEqual(JSON.parse(await fs.readFile(file)), item);
});

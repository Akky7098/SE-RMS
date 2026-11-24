const el = id => document.getElementById(id);
const base = new URL('./', location.href);
const databaseView = new URLSearchParams(location.search).get('source') === 'database';
let timer, controller, generation = 0, wantLive = false, lastLive = null;
const number = value => Number.isFinite(value) ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(value) : '—';
const clock = value => new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function stop() { generation++; clearTimeout(timer); controller?.abort(); el('start').disabled = false; el('pause').disabled = true; }
function state() {
  if (!lastLive) return;
  const result = machinePresentation.machineState(lastLive);
  el('machine-state').textContent = result.tone === 'running' ? 'Running' : result.tone === 'stopped' ? 'Stopped' : 'Unknown';
  el('machine-state-card').className = `machine-state ${result.tone}`;
  el('machine-state-card').title = result.detail;
  const age = Math.max(0, Date.now() - Date.parse(lastLive.timestamp));
  el('age').textContent = `${Math.floor(age / 1000)} seconds ago`;
  if (age > Math.max(20000, (lastLive.pollIntervalMs || 5000) * 3)) { el('connection').textContent = 'Data delayed'; el('connection').className = 'connection'; }
}
function render({ live, history, recording }) {
  lastLive = live;
  const get = id => live.rows.find(row => row.id === id);
  const value = id => { const row = get(id); return row?.quality === 'GOOD' ? number(row.value) : '—'; };
  el('pieces').textContent = number(machinePresentation.integerReadback(get('actual_pieces_count')));
  el('blade').textContent = number(machinePresentation.integerReadback(get('set_blade_speed')));
  el('length').textContent = value('set_cut_length'); el('height').textContent = value('set_job_height'); el('target').textContent = value('set_number_of_pieces');
  const feed = get('actual_cutting_feed'); el('feed').textContent = feed?.quality === 'GOOD' && Number.isFinite(feed.value) ? feed.value.toFixed(1) : '—';
  const parts = ['cutting_time_hours', 'cutting_time_minutes', 'cutting_time_seconds'].map(get);
  el('cut-time').textContent = parts.every(row => row?.quality === 'GOOD') ? parts.map(row => String(row.value).padStart(2, '0')).join(':') : '—';
  el('last-sample').textContent = clock(live.timestamp);
  el('connection').textContent = live.quality === 'GOOD' ? 'Data online' : live.quality === 'PARTIAL' ? 'Partial data' : 'Data unavailable';
  el('connection').className = `connection ${live.quality === 'GOOD' ? 'good' : 'bad'}`;
  el('sample-count').textContent = `${history.length} samples`;
  const tbody = el('recent'); tbody.replaceChildren();
  for (const sample of history.slice(-5).reverse()) {
    const row = document.createElement('tr'); const find = id => sample.rows.find(r => r.id === id);
    const reading = id => { const r = find(id); return r?.quality === 'GOOD' ? number(r.value) : '—'; };
    const values = [clock(sample.timestamp), number(machinePresentation.integerReadback(find('actual_pieces_count'))), reading('set_number_of_pieces'), reading('set_cut_length'), reading('actual_cutting_feed'), sample.quality === 'GOOD' ? 'Received' : 'Unavailable'];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    row.lastChild.className = sample.quality === 'GOOD' ? 'quality-good' : 'quality-bad'; tbody.append(row);
  }
  el('message').textContent = recording.error || '';
  el('access').open = Boolean(recording.error);
  state();
}
async function poll() {
  const current = generation; controller = new AbortController(); const deadline = setTimeout(() => controller.abort(), 35000);
  try {
    const response = await fetch(new URL('overview-data' + (databaseView ? '?source=database' : ''), base), { headers: { Authorization: `Bearer ${el('token').value}` }, signal: controller.signal, credentials: 'omit', cache: 'no-store' });
    const body = await response.json(); if (!response.ok) throw Error(body.message || `HTTP ${response.status}`);
    if (current === generation) render(body.data);
  } catch (error) {
    if (current === generation) { el('connection').textContent = 'Connection unavailable'; el('connection').className = 'connection bad'; el('message').textContent = error.message; el('access').open = true;
      if (/key|token|401|403/i.test(error.message)) { wantLive = false; stop(); }
    }
  } finally { clearTimeout(deadline); if (wantLive && current === generation && !document.hidden) timer = setTimeout(poll, 5000); }
}
function start() { stop(); wantLive = true; el('start').disabled = true; el('pause').disabled = false; poll(); }
el('start').addEventListener('click', start);
el('pause').addEventListener('click', () => { wantLive = false; stop(); el('connection').textContent = 'View paused'; el('connection').className = 'connection'; });
el('token').addEventListener('input', () => { wantLive = false; stop(); });
el('token').addEventListener('keydown', event => { if (event.key === 'Enter') start(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (wantLive && el('token').value) start(); });
setInterval(state, 1000);
el('access').open = true;

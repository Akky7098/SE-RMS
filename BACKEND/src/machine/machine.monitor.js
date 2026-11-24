/* Credentials are deliberately not persisted or placed in links. */
const element = id => document.getElementById(id);
const apiBase = new URL('./', window.location.href);
let timer = null;
let active = false;
let request = null;
let generation = 0;
let interval = 5000;
function pause() {
  active = false;
  generation++;
  clearTimeout(timer);
  request?.abort();
  element('start').disabled = false;
  element('stop').disabled = true;
}
async function call(endpoint, signal, csv = false) {
  const response = await fetch(new URL(endpoint, apiBase), {
    headers: { Authorization: `Bearer ${element('token').value}` }, signal,
    cache: 'no-store', credentials: 'omit'
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw Error(error.message || `HTTP ${response.status}`);
  }
  return csv ? response.blob() : (await response.json()).data;
}
function render(data, configurationOnly = false) {
  if (!configurationOnly) {
    const failure = data.rows?.find(row => row.error);
    console.info('[PLC] sample', { quality: data.quality, timestamp: data.timestamp, cached: data.cached, rows: data.rows });
    if (failure) {
      console.error('[PLC] read failed', { error: failure.error, networkCode: failure.networkCode, diagnostics: failure.diagnostics });
      element('diagnostic-log').textContent = JSON.stringify({ error: failure.error, networkCode: failure.networkCode, diagnostics: failure.diagnostics }, null, 2);
    }
  }
  if (!configurationOnly && !['GOOD', 'PARTIAL'].includes(data.quality)) {
    element('connection-result').className = 'bad';
    element('connection-result').textContent = data.message || 'The latest register read failed.';
  }
  if (!configurationOnly && ['GOOD', 'PARTIAL'].includes(data.quality)) {
    element('connection-result').className = 'good';
    element('connection-result').textContent = 'PLC replied to a register read through the configured endpoint.';
  }
  element('machine').textContent = data.machineName;
  element('plc').textContent = `${data.plc.ip || 'No IP'}:${data.plc.port || '—'} · ${data.plc.protocol}`;
  element('quality').textContent = configurationOnly ? 'NOT TESTED' : data.quality === 'GOOD' ? 'CONNECTED · GOOD' : data.quality === 'PARTIAL' ? 'CONNECTED · PARTIAL' : data.quality === 'NOT_READY' ? 'NOT READY' : 'READ FAILED';
  element('quality').className = !configurationOnly && data.quality === 'GOOD' ? 'good' : 'bad';
  element('sample').textContent = configurationOnly || data.quality === 'NOT_READY' ? '—' : new Date(data.timestamp).toLocaleString();
  element('message').textContent = data.message || 'Configuration loaded';
  element('errors').hidden = !data.configurationErrors.length;
  element('errors').textContent = data.configurationErrors.join('\n');
  interval = Math.max(1000, data.pollIntervalMs || 5000);
  const settings = data.connectionSettings || {};
  element('commissioning').hidden = data.mappingConfirmed || !(data.mappingNotes || []).length;
  element('connection-settings').textContent = `Unit ID: ${settings.unitId ?? '—'} · Read function: ${settings.readFunction ?? 'per tag'} · Modbus address offset: ${settings.addressOffset ?? 0} · Float order: ${settings.wordOrder || 'per tag'} / ${settings.byteOrder || 'per tag'}. Read quality confirms communication, not the meaning of the values.`;
  const notes = element('mapping-notes');
  notes.replaceChildren();
  for (const note of data.mappingNotes || []) {
    const item = document.createElement('li'); item.textContent = note; notes.append(item);
  }
  const body = element('rows');
  body.replaceChildren();
  const rows = configurationOnly ? data.mapping.map(tag => ({ ...tag, value: null, rawWords: [], quality: 'NOT TESTED', address: tag.functionCode ? `FC${tag.functionCode}:${tag.address}` : `${tag.area}${tag.address}${tag.type === 'BOOL' ? `.${tag.bit}` : ''}` })) : data.rows;
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const value of [row.label, row.sourceReference ? `${row.sourceReference} → ${row.address}` : row.address, row.type, row.value === null || row.value === undefined ? '—' : String(row.value), row.unit, row.rawWords.map(word => `${word} / 0x${word.toString(16).padStart(4, '0').toUpperCase()}`).join(', '), row.quality, row.error || (row.sampledAt ? new Date(row.sampledAt).toLocaleString() : '—')]) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    if (row.alternateWordOrder) {
      const details = document.createElement('details');
      const summary = document.createElement('summary'); summary.textContent = 'Compare float order';
      const text = document.createElement('p');
      text.textContent = `Current ${row.wordOrder}: ${row.value ?? '—'} · Alternative ${row.alternateWordOrder}: ${row.alternateValue ?? 'not finite'}. Compare with the HMI before confirming.`;
      details.append(summary, text); tr.children[3].append(details);
    }
    tr.children[6].className = row.quality === 'GOOD' ? 'good' : 'bad';
    body.append(tr);
  }
  if (!rows.length) {
    const tr = document.createElement('tr'), td = document.createElement('td');
    td.colSpan = 8; td.textContent = 'No enabled mapped signals. Add vendor-confirmed addresses to plc.mapping.json.';
    tr.append(td); body.append(tr);
  }
  element('csv').disabled = !rows.length || configurationOnly;
}
function showFailure(error) {
  element('connection-result').className = 'bad';
  element('connection-result').textContent = error.message;
  element('errors').hidden = false;
  element('errors').textContent = error.message;
  element('quality').textContent = 'REQUEST FAILED';
  element('quality').className = 'bad';
  element('sample').textContent = '—';
  element('rows').replaceChildren(); // Never leave old values looking live.
  element('csv').disabled = true;
}
async function poll() {
  const current = generation;
  request = new AbortController();
  const timeout = setTimeout(() => request?.abort(), 35000);
  try {
    const data = await call('data', request.signal);
    if (current !== generation) return;
    render(data);
    if (data.quality === 'NOT_READY' || data.rows?.some(row => ['PLC_CONNECTION_CLOSED', 'PLC_RESPONSE_TIMEOUT', 'PLC_CONNECT_TIMEOUT', 'PLC_NETWORK_ERROR'].includes(row.errorCode))) {
      pause();
      element('message').textContent = `${data.message}. Live reads paused after connection failure; no automatic retry.`;
    }
  } catch (error) {
    if (current === generation) {
      showFailure(error);
      if (/correct.*key|Configure PLC_MONITOR_TOKEN/i.test(error.message)) pause();
    }
  } finally {
    clearTimeout(timeout);
    if (active && current === generation) timer = setTimeout(poll, interval);
  }
}
element('configure').addEventListener('click', async () => {
  pause();
  const current = generation;
  request = new AbortController();
  try { const data = await call('status', request.signal); if (current === generation) render(data, true); }
  catch (error) { if (current === generation) showFailure(error); }
});
element('diagnostics').addEventListener('click', async () => {
  try {
    const data = await call('diagnostics');
    element('diagnostic-log').textContent = JSON.stringify(data, null, 2);
    console.info('[PLC] diagnostics', data);
  } catch (error) { element('diagnostic-log').textContent = error.message; }
});
element('start').addEventListener('click', () => {
  pause(); active = true; element('start').disabled = true; element('stop').disabled = false; poll();
});
element('stop').addEventListener('click', () => { pause(); element('message').textContent = 'Paused. Displayed values are the last sample, not live.'; });
element('token').addEventListener('input', () => { pause(); element('rows').replaceChildren(); element('csv').disabled = true; });
element('csv').addEventListener('click', async () => {
  try {
    const blob = await call('data.csv', undefined, true);
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'plc-readings.csv'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { showFailure(error); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { pause(); element('message').textContent = 'Paused while this tab is hidden. Press Start to resume.'; } });


element('probe-form').addEventListener('submit', async event => {
  event.preventDefault();
  pause();
  const current = generation;
  request = new AbortController();
  element('probe').disabled = true;
  const parameters = new URLSearchParams({
    area: element('probe-area').value,
    address: element('probe-address').value,
    count: element('probe-count').value,
    functionCode: element('probe-function').value
  });
  try {
    const data = await call(`probe?${parameters}`, request.signal);
    if (current !== generation) return;
    render(data);
    element('csv').disabled = true; // CSV endpoint exports mapped samples only.
  } catch (error) { if (current === generation) showFailure(error); }
  finally { element('probe').disabled = false; }
});

element('connection').addEventListener('click', async () => {
  pause();
  const button = element('connection');
  const result = element('connection-result');
  button.disabled = true;
  result.className = '';
  result.textContent = 'Testing TCP connection… up to 5 seconds. No registers are being read.';
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 8000);
  try {
    const data = await call('connection', controller.signal);
    result.className = data.connected ? 'good' : 'bad';
    const addresses = data.interfaces.map(item => `${item.name}: ${item.address} / ${item.netmask}`).join('; ');
    result.textContent = `${data.connected ? 'TCP CONNECTED' : 'NOT CONNECTED'} · ${data.ip}:${data.port} · ${data.message} Backend network: ${addresses || 'No IPv4 interface'}.`;
  } catch (error) {
    result.className = 'bad';
    result.textContent = error.name === 'AbortError' ? 'Backend request timed out. Check that the backend is running.' : error.message;
  } finally {
    clearTimeout(deadline);
    button.disabled = false;
  }
});

// Explicit Pause releases the PLC's single-client socket, not just the browser timer.
element('stop').addEventListener('click', async () => {
  try {
    await fetch(new URL('disconnect', apiBase), {
      method: 'POST',
      headers: { Authorization: `Bearer ${element('token').value}` },
      credentials: 'omit'
    });
  } catch { /* Backend may already be disconnected. */ }
});

// Display interpretation matched against the supplied 29-Oct HMI photo.
// Original PLC values/raw words remain unchanged in storage. Integer width still
// requires the HMI tag configuration; two-word low-first is provisional.
(function (root) {
  function integerReadback(row) {
    if (row?.quality !== 'GOOD' || row.rawWords?.length !== 2 ||
        !row.rawWords.every(word => Number.isInteger(word) && word >= 0 && word <= 65535)) return null;
    return row.rawWords[0] + row.rawWords[1] * 65536;
  }
  function machineState(live, now = Date.now()) {
    const age = now - Date.parse(live.timestamp);
    const row = live.rows?.find(row => row.id === 'machine_running');
    const mapping = live.mapping?.find(tag => tag.id === 'machine_running');
    if (!Number.isFinite(age) || age > Math.max(20000, (live.pollIntervalMs || 5000) * 3) || age < -5000) return { label: 'STATUS UNAVAILABLE', tone: 'unknown', detail: 'No fresh machine-status reading' };
    if (!mapping || mapping.type !== 'BOOL' || !live.mappingConfirmed || row?.quality !== 'GOOD' || typeof row.value !== 'boolean') return { label: 'STATUS NOT CONNECTED', tone: 'unknown', detail: 'Running/stopped signal address still needed' };
    return row.value ? { label: 'RUNNING', tone: 'running', detail: 'Verified machine running signal' } : { label: 'STOPPED', tone: 'stopped', detail: 'Verified machine stopped signal' };
  }
  const api = { integerReadback, machineState };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.machinePresentation = api;
})(globalThis);

export const fields = [['cutLength', 'Set cut length', 'D5500', 'Reported'], ['jobHeight', 'Set job height', 'D5502', 'Reported'], ['target', 'Set pieces', 'D5508', 'pieces'], ['pieces', 'Actual pieces', 'D5510', 'pieces'], ['feed', 'Cutting feed', 'D5518', 'Reported'], ['speed', 'Blade speed', 'D5520', 'm/min'], ['seconds', 'Cutting seconds', 'D5522', 's'], ['minutes', 'Cutting minutes', 'D5524', 'min'], ['hours', 'Cutting hours', 'D5526', 'h']];
export const machines = [{
  id: 'machine-1',
  name: 'Machine 01',
  model: 'Indotech · LMGA 300',
  status: 'unknown',
  area: 'Indotech · LMGA 300',
  accent: 'teal'
}, {
  id: 'machine-2',
  name: 'Machine 02',
  model: 'Machine configuration pending',
  status: 'unknown',
  area: 'Not assigned',
  accent: 'orange'
}, {
  id: 'machine-3',
  name: 'Machine 03',
  model: 'Machine configuration pending',
  status: 'unknown',
  area: 'Not assigned',
  accent: 'slate'
}];
export const dateKey = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(new Date());
// Readings stay empty until authenticated telemetry is connected.
// Never infer a machine's operating state from missing or stale data.
export function machineRows(machine) {
  return Array.isArray(machine.readings) ? machine.readings : [];
}
export const timeLabel = value => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

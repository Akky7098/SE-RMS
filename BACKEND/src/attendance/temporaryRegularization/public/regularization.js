'use strict';
const $ = id => document.getElementById(id);
let selectedEmployee = null;
let page = 1;
let total = 0;
let lookupVersion = 0;
let listVersion = 0;
let saving = false;
let requestKey = newKey();
function newKey() { return crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(24)), value => value.toString(16).padStart(2, '0')).join(''); }
function istDate() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function message(id, text, failed = false) { $(id).textContent = text; $(id).classList.toggle('error', failed); }
async function api(url, options = {}) {
  const response = await fetch(`/regularization/api${url}`, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  let result;
  try { result = await response.json(); } catch { throw Error(response.status === 429 ? 'Too many requests. Please wait a minute and retry.' : 'Server did not return a response. Please retry.'); }
  if (!response.ok) throw Error(result.message || 'Could not complete the request.');
  return result;
}
function dirty() { requestKey = newKey(); message('form-message', ''); }
function invalidateEmployee() { selectedEmployee = null; lookupVersion++; $('employee-card').hidden = true; message('employee-message', 'Enter the employee code and press Find.'); dirty(); }
async function lookup() {
  const code = $('employee-code').value.trim().toUpperCase();
  if (!code) { message('employee-message', 'Enter an employee code.', true); return; }
  const version = ++lookupVersion;
  selectedEmployee = null; $('employee-card').hidden = true;
  message('employee-message', 'Finding employee…');
  try {
    const { data } = await api(`/employee/${encodeURIComponent(code)}`);
    if (version !== lookupVersion) return;
    selectedEmployee = data;
    $('employee-code').value = data.employeeCode;
    $('employee-name').textContent = `${data.employeeName} · ${data.employeeCode}`;
    $('employee-meta').textContent = [data.department, data.designation, data.workLocation].filter(Boolean).join(' · ');
    $('employee-card').hidden = false; message('employee-message', 'Employee found.');
  } catch (error) { if (version === lookupVersion) message('employee-message', error.message, true); }
}
function countRows() {
  const rows = [...$('date-rows').children];
  rows.forEach((row, i) => { row.querySelector('legend').textContent = `Date ${i + 1}`; });
  $('row-count').textContent = `${rows.length} / 31 dates`;
  $('add-row').disabled = rows.length >= 31 || saving;
}
function addRow() {
  if ($('date-rows').children.length >= 31) return;
  const fragment = $('row-template').content.cloneNode(true);
  const row = fragment.querySelector('fieldset');
  const input = row.querySelector('.date');
  const month = $('month').value;
  input.min = `${month}-01`;
  input.max = `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()).padStart(2, '0')}`;
  if (input.max > istDate()) input.max = istDate();
  row.querySelector('.remove-row').addEventListener('click', () => { row.remove(); dirty(); countRows(); });
  row.addEventListener('input', dirty);
  $('date-rows').append(fragment); dirty(); countRows();
}
function text(tag, value, className) { const element = document.createElement(tag); element.textContent = value; if (className) element.className = className; return element; }
async function loadList() {
  const version = ++listVersion;
  message('list-message', 'Loading requests…');
  const query = new URLSearchParams({ page });
  if ($('filter-month').value) query.set('month', $('filter-month').value);
  if ($('filter-code').value.trim()) query.set('code', $('filter-code').value.trim().toUpperCase());
  try {
    const { data } = await api(`/requests?${query}`);
    if (version !== listVersion) return;
    total = data.total;
    $('request-list').replaceChildren();
    for (const item of data.items) {
      const row = document.createElement('tr');
      const employee = document.createElement('td'); employee.append(text('strong', item.employeeName), text('small', `${item.employeeCode} · ${item.department || '—'}`));
      const dates = document.createElement('td'); dates.append(text('strong', item.month), text('small', `${item.daysCount} date${item.daysCount === 1 ? '' : 's'}`));
      const status = document.createElement('td'); status.append(text('span', item.status, 'badge'));
      const action = document.createElement('td'); const button = text('button', 'View →', 'secondary'); button.type = 'button'; button.setAttribute('aria-label', `View ${item.employeeName} regularization`); button.addEventListener('click', () => openDetail(item._id)); action.append(button);
      row.append(employee, dates, status, action); $('request-list').append(row);
    }
    message('list-message', total ? `${total} request${total === 1 ? '' : 's'}` : 'No requests found.');
    $('page-info').textContent = `Page ${page} of ${Math.max(1, Math.ceil(total / 20))}`;
    $('previous-page').disabled = page <= 1; $('next-page').disabled = page * 20 >= total;
  } catch (error) { if (version === listVersion) message('list-message', error.message, true); }
}
async function openDetail(id) {
  $('detail-heading').textContent = 'Request details'; $('detail-meta').textContent = 'Loading…'; $('detail-content').replaceChildren(); $('detail-dialog').showModal();
  try {
    const { data } = await api(`/requests/${id}`);
    $('detail-heading').textContent = data.employeeName;
    $('detail-meta').textContent = [data.employeeCode, data.department, data.month, data.status].filter(Boolean).join(' · ');
    for (const day of data.days) {
      const section = document.createElement('section'); section.className = 'detail-day';
      section.append(text('h3', day.businessDate));
      const times = document.createElement('div'); times.className = 'detail-times'; times.append(text('strong', `Check-in ${day.checkIn}`), text('strong', `Check-out ${day.checkOut}${day.checkoutNextDay ? ' (next day)' : ''}`));
      section.append(times); $('detail-content').append(section);
    }
  } catch (error) { $('detail-meta').textContent = error.message; }
}
$('employee-code').addEventListener('input', invalidateEmployee);
$('employee-code').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); lookup(); } });
$('lookup-button').addEventListener('click', lookup);
$('month').value = istDate().slice(0, 7); $('month').max = istDate().slice(0, 7);
$('filter-month').value = $('month').value;
$('month').addEventListener('change', () => { if (!$('month').value) return; $('date-rows').replaceChildren(); addRow(); });
$('add-row').addEventListener('click', addRow);
$('request-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (saving) return;
  if (!selectedEmployee || selectedEmployee.employeeCode !== $('employee-code').value.trim().toUpperCase()) { message('form-message', 'Find the employee before submitting.', true); $('employee-code').focus(); return; }
  const days = [...$('date-rows').children].map(row => ({ businessDate: row.querySelector('.date').value, checkIn: row.querySelector('.check-in').value, checkOut: row.querySelector('.check-out').value, checkoutNextDay: row.querySelector('.next-day-input').checked }));
  if (!days.length) { message('form-message', 'Add at least one date.', true); return; }
  const payload = { employeeCode: selectedEmployee.employeeCode, month: $('month').value, days, requestKey };
  saving = true; $('request-form').querySelectorAll('input, button').forEach(control => { control.disabled = true; }); $('submit-button').textContent = 'Submitting…';
  try {
    const result = await api('/requests', { method: 'POST', body: JSON.stringify(payload) });
    $('date-rows').replaceChildren(); addRow();
    message('form-message', result.message); $('form-message').focus();
    $('filter-month').value = payload.month; $('filter-code').value = payload.employeeCode; page = 1; await loadList();
  } catch (error) { message('form-message', error.message, true); $('form-message').focus(); }
  finally { saving = false; $('request-form').querySelectorAll('input, button').forEach(control => { control.disabled = false; }); $('submit-button').textContent = 'Submit for approval'; countRows(); }
});
$('filter-form').addEventListener('submit', event => { event.preventDefault(); page = 1; loadList(); });
$('refresh-list').addEventListener('click', loadList);
$('clear-filter').addEventListener('click', () => { $('filter-month').value = ''; $('filter-code').value = ''; page = 1; loadList(); });
$('previous-page').addEventListener('click', () => { if (page > 1) { page--; loadList(); } });
$('next-page').addEventListener('click', () => { if (page * 20 < total) { page++; loadList(); } });
$('close-detail').addEventListener('click', () => $('detail-dialog').close());
addRow(); loadList();

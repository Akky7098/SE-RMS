# Sunday attendance credit

- Every elapsed Sunday in an attendance range is credited as PRESENT for totals,
  including employees with no punch/Attendance document for that Sunday.
- Calendar `presenceStatus`, colours, punch times and actual working hours stay
  unchanged. The API annotates `accountingPresenceStatus: PRESENT` and
  `sundayCredit: true`; missing Sundays are virtual WEEK_OFF rows, not DB writes.
- Missing rows use Employee Master with the same employee/department authorization
  and office filters as the original query. Active/notice-period workforce members
  are included even without any attendance rows. Actual records retain their
  original identity. Real and virtual Sunday rows must not count twice.
- Mobile and web Present totals include Sunday credits and leave colours unchanged.
  Upcoming Sundays are not included in current attendance totals.
- Payroll uses every Sunday in its selected payroll period as one present and paid
  day, independent of week-off-paid settings. These days cannot contribute to
  unmarked/absent/leave/half-day loss of pay. Existing physical work and overtime
  remain actual recorded minutes, not invented Sunday hours.
- Payroll generation uses the corrected snapshot/payable-day count for salary
  proration. Previously generated payroll snapshots are not silently rewritten;
  regenerate eligible drafts using the existing payroll workflow. Existing
  finalized/locked payroll protections remain in force.

Checks: `node --test src/attendance/sundayCredit.test.js src/payroll/payroll.contracts.test.js`

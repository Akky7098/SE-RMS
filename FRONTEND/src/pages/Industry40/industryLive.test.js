import { sampleRow } from './industryLive';
jest.mock('../../services/api', () => ({ get: jest.fn() }));

test('preserves legitimate zero and hides failed decoded readings', () => {
  const row = sampleRow({ timestamp: '2026-11-19T06:00:00Z', quality: 'PARTIAL', rows: [
    { id: 'actual_pieces_count', value: 0, quality: 'GOOD', rawWords: [0, 0] },
    { id: 'set_blade_speed', value: 100, quality: 'BAD', rawWords: [] }
  ] });
  expect(row.pieces).toBe(0);
  expect(row.speed).toBeNull();
  expect(row.status).toBe('unknown');
  expect(row.quality).toBe('PARTIAL');
});

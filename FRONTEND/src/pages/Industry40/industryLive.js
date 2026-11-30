import api from '../../services/api';
import { API_BASE_URL } from '../../config/urls';

const keys = {
  set_cut_length: 'cutLength', set_job_height: 'jobHeight',
  set_number_of_pieces: 'target', actual_pieces_count: 'pieces',
  actual_cutting_feed: 'feed', set_blade_speed: 'speed',
  cutting_time_seconds: 'seconds', cutting_time_minutes: 'minutes',
  cutting_time_hours: 'hours'
};

export function sampleRow(sample) {
  const result = {
    id: sample.timestamp, time: sample.timestamp,
    quality: sample.quality, status: 'unknown', raw: []
  };
  for (const row of sample.rows || []) {
    if (keys[row.id]) result[keys[row.id]] = row.quality === 'GOOD' ? row.value : null;
    if (keys[row.id]) result.raw.push(`${row.id}: ${(row.rawWords || []).join(', ')}`);
  }
  return result;
}

export async function fetchIndustryReadings(signal) {
  const origin = API_BASE_URL.replace(/\/api\/v1$/, '');
  const response = await api.get(`${origin}/api/machine/erp-data`, { signal });
  return response.data.data;
}

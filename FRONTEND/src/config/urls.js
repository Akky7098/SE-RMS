// All authenticated and public services use the same production API origin.
const PRODUCTION_API_URL = 'https://api.nuvanata.io/api/v1';
const configuredApiUrl = (
  process.env.REACT_APP_API_BASE_URL || process.env.REACT_APP_API_URL || PRODUCTION_API_URL
).trim().replace(/\/+$/, '');

function productionSafeApiUrl(value) {
  if (process.env.NODE_ENV !== 'production') return value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const local = host === 'localhost' || host.endsWith('.localhost') ||
      /^127\./.test(host) || ['0.0.0.0', '[::1]', '::1'].includes(host);
    return local || !['https:', 'http:'].includes(url.protocol) ? PRODUCTION_API_URL : value;
  } catch {
    return PRODUCTION_API_URL;
  }
}
export const API_BASE_URL = productionSafeApiUrl(configuredApiUrl);

const publicBase = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
export const APP_BASENAME = publicBase
  ? new URL(publicBase, window.location.origin).pathname.replace(/\/+$/, '')
  : '';
export const appUrl = path => `${APP_BASENAME}/${String(path).replace(/^\/+/, '')}`;
export const publicAsset = path => `${publicBase}/${String(path).replace(/^\/+/, '')}`;

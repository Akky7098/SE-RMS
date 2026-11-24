const FRONTEND_ORIGINS = [
  'https://www.erp1.sandeepedgetech.com',
  'https://erp1.sandeepedgetech.com',
  'https://sandeepedgetech.com',
  'https://www.sandeepedgetech.com',
  'https://nuvanata.io',
  'https://www.nuvanata.io',
  'https://api.nuvanata.io',
];

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value).trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isLoopbackOrigin(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      url.origin === value;
  } catch {
    return false;
  }
}

function createCorsOptions(frontendUrls = []) {
  const configured = Array.isArray(frontendUrls) ? frontendUrls : String(frontendUrls).split(',');
  const additional = String(process.env.CORS_ORIGINS || '').split(',');
  const allowedOrigins = new Set(
    [...FRONTEND_ORIGINS, ...configured, ...additional].map(normalizeOrigin).filter(Boolean)
  );
  return {
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin) || isLoopbackOrigin(origin)) {
        return callback(null, true);
      }
      const error = new Error(`CORS origin not allowed: ${origin}`);
      error.statusCode = 403;
      return callback(error);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  };
}

module.exports = { createCorsOptions };

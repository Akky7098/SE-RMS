const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const helmet = require('helmet');
const router = require('./machine.route');
const { createMonitorApp } = require('./plc.monitor.server');

test('standalone monitor serves without ERP/database configuration and preserves access control', async t => {
  const server = await new Promise((resolve, reject) => {
    const instance = createMonitorApp().listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/machine`;
  const page = await fetch(base + '/monitor');
  assert.equal(page.status, 200);
  assert(!page.headers.get('content-security-policy').includes('upgrade-insecure-requests'));
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const denied = await fetch(base + '/data');
  assert([401, 503].includes(denied.status));
  assert.equal((await denied.json()).success, false);
});

test('monitor serves styled external assets with correct MIME types and canonical URL', async t => {
  const app = express();
  app.use(helmet());
  app.use('/api/machine', router);
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base + '/api/machine/monitor');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-plc-monitor-version'), '3');
  const html = await page.text();
  assert(!html.includes('__MACHINE_BASE__'));
  const cssPath = html.match(/href="([^"]+monitor\.css[^\"]*)"/)[1];
  const jsPath = html.match(/src="([^"]+monitor\.js[^\"]*)"/)[1];
  const css = await fetch(base + cssPath), js = await fetch(base + jsPath);
  assert.equal(css.status, 200); assert.match(css.headers.get('content-type'), /text\/css/);
  assert.equal(js.status, 200); assert.match(js.headers.get('content-type'), /javascript/);
  assert((await css.text()).includes('.probe-fields'));
  assert((await js.text()).includes('probe-form'));
  const canonical = await fetch(base + '/api/machine/monitor/', { redirect: 'manual' });
  assert.equal(canonical.status, 302);
  assert.equal(canonical.headers.get('location'), '/api/machine/monitor');
  const denied = await fetch(base + '/api/machine/probe?address=0&count=1&area=D');
  assert([401, 503].includes(denied.status));
});

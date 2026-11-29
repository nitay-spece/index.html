const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

let server;
let baseUrl;

test.before(async () => {
  const root = path.resolve(__dirname, '..');
  baseUrl = 'http://127.0.0.1:3217';
  server = spawn(process.execPath, [path.join(root, 'server.js')], {
    cwd: root,
    env: { ...process.env, PORT: '3217', ANTHROPIC_API_KEY: '', HOURLY_LIMIT: '15' },
    stdio: 'ignore'
  });

  for (let attempt = 0; attempt < 40; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    try {
      await fetch(baseUrl + '/api/health');
      return;
    } catch (_) {}
  }
  throw new Error('Server did not start');
});

test.after(() => {
  if (server) server.kill();
});

test('health endpoint reports service status', async () => {
  const response = await fetch(baseUrl + '/api/health');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.hasKey, false);
});

test('tractates endpoint includes Berakhot', async () => {
  const response = await fetch(baseUrl + '/api/tractates');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.some(t => t.en === 'Berakhot'));
});

test('Sefaria endpoint loads Berakhot 2a', async () => {
  const response = await fetch(baseUrl + '/api/daf?m=Berakhot&d=2&a=a');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.ref, 'Berakhot.2a');
  assert.ok(body.segments.length > 0);
});

test('explanation request fails clearly without an API key', async () => {
  const response = await fetch(baseUrl + '/api/explain', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ m: 'Berakhot', d: 2, a: 'a' })
  });
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.error.code, 'NO_API_KEY');
});

test('invalid tractate returns a structured 400 error', async () => {
  const response = await fetch(baseUrl + '/api/daf?m=Unknown&d=2&a=a');
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, 'BAD_INPUT');
  assert.ok(body.error.requestId);
});

test('invalid image format returns a structured 400 error', async () => {
  const response = await fetch(baseUrl + '/api/explain', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      m: 'Berakhot',
      d: 2,
      a: 'a',
      image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP'
    })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, 'BAD_INPUT');
});

test('invalid daf page returns a structured 400 error', async () => {
  const response = await fetch(baseUrl + '/api/daf?m=Berakhot&d=1&a=a');
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, 'BAD_INPUT');
});

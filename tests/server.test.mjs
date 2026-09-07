import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validate } from '../scripts/schema.mjs';

// Tests use an isolated fixture. No request can touch the real notebook or Git repository.
const port = 4181;
const host = `127.0.0.1:${port}`;
let fixture;
let child;
const initialData = { meta: { title: 'Fixture', description: 'Isolated test', updatedAt: '2026-09-07', repoUrl: 'https://example.com/repo', siteUrl: 'https://example.com/' }, columns: [{ id: 'main', title: 'Main' }], cards: [], reports: [], updates: [] };
const initialContent = JSON.stringify(initialData) + '\n';
const publishHeaders = { Origin: `http://${host}`, 'x-notebook-request': 'publish', 'Content-Type': 'application/json' };
const mockStatePath = () => path.join(fixture, 'mock-git-state.json');
const getMockState = async () => JSON.parse(await readFile(mockStatePath(), 'utf8'));
async function resetFixture(extra = {}) {
  await writeFile(path.join(fixture, 'data', 'research.json'), initialContent);
  await writeFile(mockStatePath(), JSON.stringify({ head: 'a'.repeat(40), remote: 'a'.repeat(40), pending: [], calls: [], committed: initialContent, ...extra }));
}
async function publicationPayload(data = initialData) {
  const response = await request('/api/editor');
  return JSON.stringify({ revision: JSON.parse(response.text).revision, data });
}

function request(route, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: route, method, headers: { Host: host, ...headers } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('Fixture request timed out')));
    req.end(body);
  });
}

before(async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), 'aging-notebook-server-test-'));
  for (const dir of ['scripts', 'data', 'assets', 'reports', '.local', '.git']) await mkdir(path.join(fixture, dir));
  for (const name of ['serve.mjs', 'schema.mjs']) await copyFile(new URL(`../scripts/${name}`, import.meta.url), path.join(fixture, 'scripts', name));
  await resetFixture();
  await writeFile(path.join(fixture, 'index.html'), '<!doctype html><title>Fixture</title>');
  await writeFile(path.join(fixture, 'assets', 'public.js'), 'export const fixture = true;');
  await writeFile(path.join(fixture, 'reports', 'public.md'), '# Public fixture');
  for (const relative of ['.local/backup.json', '.git/config', '.env']) await writeFile(path.join(fixture, relative), 'private-fixture');
  // Replace Node's child_process export before loading the fixture server. All Git operations
  // are simulated in this temporary file; no Git executable or network process is invoked.
  await writeFile(path.join(fixture, 'mock-git.cjs'), `
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
cp.execFile = (file, args, options, callback) => {
  if (file !== 'git') return callback(new Error('Unexpected process'));
  const filename = path.join(__dirname, 'mock-git-state.json');
  const target = path.join(__dirname, 'data/research.json');
  const state = JSON.parse(fs.readFileSync(filename, 'utf8'));
  state.calls.push(args);
  let output = ''; let error;
  const current = () => fs.readFileSync(target, 'utf8');
  const item = () => state.pending.find(c => c.id === args.at(-1));
  switch (args[0]) {
    case 'remote': output = 'https://github.com/superantichrist/aging-research-notebook'; break;
    case 'branch': output = 'main'; break;
    case 'fetch': if (state.externalEdit) fs.writeFileSync(target, state.externalEdit); break;
    case 'rev-parse': output = args[1] === 'HEAD' ? state.head : state.remote; break;
    case 'merge-base': if (state.diverged) error = new Error('Not ancestor'); break;
    case 'rev-list': output = args[1] === '--parents' ? args.at(-1) + ' ' + state.remote : state.pending.map(c => c.id).join('\\n'); break;
    case 'show': output = item().message; break;
    case 'diff-tree': output = item().files.join('\\n'); break;
    case 'status': output = current() === state.committed ? '' : ' M data/research.json'; break;
    case 'commit': state.head = String(state.pending.length + 1).padStart(40, 'b'); state.committed = current(); state.pending.push({ id: state.head, message: 'Update research notebook content', files: ['data/research.json'] }); break;
    case 'push': if (state.failPush) error = new Error('Simulated push failure'); else { state.remote = state.head; state.pending = []; } break;
    default: error = new Error('Unexpected simulated Git operation');
  }
  fs.writeFileSync(filename, JSON.stringify(state));
  setImmediate(() => callback(error, output, ''));
};
cp.execFile[require('node:util').promisify.custom] = (file, args, options) => new Promise((resolve, reject) => cp.execFile(file, args, options, (error, stdout, stderr) => error ? reject(error) : resolve({ stdout, stderr })));
require('node:module').syncBuiltinESMExports();
`);
  child = spawn(process.execPath, ['--require', './mock-git.cjs', 'scripts/serve.mjs'], {
    cwd: fixture, env: { ...process.env, NOTEBOOK_PORT: String(port) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Fixture server did not start')), 5000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture server exited: ${code}`)); });
    child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
  });
});

after(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit');
    child.kill();
    await stopped;
  }
  if (fixture) {
    const parent = path.resolve(os.tmpdir());
    const resolved = path.resolve(fixture);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith('aging-notebook-server-test-'));
    await rm(resolved, { recursive: true, force: true });
  }
});

test('loopback editor exposes revision without granting cross-origin access', async () => {
  const result = await request('/api/editor', { headers: { Origin: 'https://untrusted.example' } });
  assert.equal(result.status, 200);
  const data = JSON.parse(result.text);
  assert.equal(data.enabled, true);
  assert.match(data.revision, /^[a-f0-9]{64}$/);
  assert.equal(result.headers['access-control-allow-origin'], undefined);
  assert.equal(result.headers['cache-control'], 'no-store');
  const wrongHost = await request('/api/editor', { headers: { Host: 'untrusted.example' } });
  assert.equal(wrongHost.status, 403);
});

test('public files are readable and HEAD omits response content', async () => {
  for (const route of ['/', '/assets/public.js', '/data/research.json', '/reports/public.md']) {
    const result = await request(route);
    assert.equal(result.status, 200, route);
    assert.ok(result.text.length > 0);
    assert.equal(result.headers['x-content-type-options'], 'nosniff');
  }
  const result = await request('/data/research.json', { method: 'HEAD' });
  assert.equal(result.status, 200);
  assert.equal(result.text, '');
});

test('private repository paths and encoded traversal are not served', async () => {
  for (const route of ['/.git/config', '/.env', '/.local/backup.json', '/scripts/serve.mjs', '/assets/%2e%2e%2f.git%2fconfig', '/assets/%5c..%5c.git%5cconfig', '/reports/../../.env', '/data/research.json.pending']) {
    const result = await request(route);
    assert.equal(result.status, 404, route);
    assert.ok(!result.text.includes('private-fixture'));
  }
});

test('cross-origin preflight does not authorize publishing', async () => {
  const result = await request('/api/publish', {
    method: 'OPTIONS',
    headers: { Origin: 'https://untrusted.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-notebook-request,content-type' },
  });
  assert.equal(result.status, 404);
  assert.equal(result.headers['access-control-allow-origin'], undefined);
  assert.equal(result.headers['access-control-allow-methods'], undefined);
});

test('publishing rejects missing origin, missing request header and misleading content type before Git', async () => {
  await resetFixture();
  for (const headers of [{ 'Content-Type': 'application/json' }, { ...publishHeaders, Origin: 'https://untrusted.example' }, { ...publishHeaders, 'x-notebook-request': '' }, { ...publishHeaders, 'Content-Type': 'application/json-malicious' }]) {
    const response = await request('/api/publish', { method: 'POST', headers, body: '{}' });
    assert.equal(response.status, 403);
  }
  assert.deepEqual((await getMockState()).calls, []);
});

test('malformed JSON, null payload, malformed URL and impossible dates are rejected', async () => {
  await resetFixture();
  for (const body of ['{', 'null', '[]']) {
    const response = await request('/api/publish', { method: 'POST', headers: publishHeaders, body });
    assert.equal(response.status, 400, body);
  }
  assert.equal((await request('/%C3')).status, 400);
  assert.ok(validate({ ...initialData, meta: { ...initialData.meta, updatedAt: '2026-02-31' } }).some(error => error.includes('updatedAt')));
  assert.deepEqual(validate({ ...initialData, meta: { ...initialData.meta, updatedAt: '2024-02-29' } }), []);
  assert.deepEqual((await getMockState()).calls, []);
});

test('a pending request excludes a simultaneous publication and releases the lock on error', async () => {
  await resetFixture();
  const pending = http.request({ hostname: '127.0.0.1', port, path: '/api/publish', method: 'POST', headers: { Host: host, ...publishHeaders, 'Content-Length': '1' } });
  const firstResponse = new Promise((resolve, reject) => { pending.on('response', res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); pending.on('error', reject); });
  pending.flushHeaders();
  await new Promise(resolve => setTimeout(resolve, 50));
  const second = await request('/api/publish', { method: 'POST', headers: publishHeaders, body: '{}' });
  assert.equal(second.status, 409);
  pending.end('{');
  assert.equal(await firstResponse, 400);
  assert.equal((await request('/api/publish', { method: 'POST', headers: publishHeaders, body: 'null' })).status, 400);
  assert.deepEqual((await getMockState()).calls, []);
});

test('an external edit during fetch is preserved and not committed', async () => {
  await resetFixture({ externalEdit: 'external edit during fetch' });
  const response = await request('/api/publish', { method: 'POST', headers: publishHeaders, body: await publicationPayload() });
  assert.equal(response.status, 409, response.text);
  assert.equal(await readFile(path.join(fixture, 'data/research.json'), 'utf8'), 'external edit during fetch');
  assert.ok(!(await getMockState()).calls.some(args => ['commit', 'push'].includes(args[0])));
});

test('unrelated local commits cannot be published by the editor', async () => {
  const pending = { id: 'c'.repeat(40), message: 'Update research notebook content', files: ['assets/private-change.js'] };
  await resetFixture({ head: pending.id, pending: [pending] });
  const response = await request('/api/publish', { method: 'POST', headers: publishHeaders, body: await publicationPayload() });
  assert.equal(response.status, 409, response.text);
  assert.equal(await readFile(path.join(fixture, 'data/research.json'), 'utf8'), initialContent);
  assert.ok(!(await getMockState()).calls.some(args => ['commit', 'push'].includes(args[0])));
});

test('failed simulated push preserves data and revision, and a retry pushes only the verified commit', async () => {
  await resetFixture({ failPush: true });
  const modified = structuredClone(initialData);
  modified.meta.title = 'Saved after simulated failure';
  const failed = await request('/api/publish', { method: 'POST', headers: publishHeaders, body: await publicationPayload(modified) });
  assert.equal(failed.status, 502, failed.text);
  const saved = JSON.parse(await readFile(path.join(fixture, 'data/research.json'), 'utf8'));
  assert.equal(saved.meta.title, modified.meta.title);
  assert.equal(JSON.parse(failed.text).revision, JSON.parse((await request('/api/editor')).text).revision);
  const state = await getMockState();
  state.failPush = false;
  await writeFile(mockStatePath(), JSON.stringify(state));
  const retried = await request('/api/publish', { method: 'POST', headers: publishHeaders, body: await publicationPayload(saved) });
  assert.equal(retried.status, 200, retried.text);
  const final = await getMockState();
  assert.equal(final.calls.filter(args => args[0] === 'commit').length, 1);
  assert.equal(final.calls.filter(args => args[0] === 'push').at(-1)[2], final.head + ':refs/heads/main');
});

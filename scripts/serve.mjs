import http from 'node:http';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validate } from './schema.mjs';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const target = path.join(root, 'data', 'research.json');
const repo = 'https://github.com/superantichrist/aging-research-notebook';
const site = 'https://superantichrist.github.io/aging-research-notebook/';
const port = Number(process.env.NOTEBOOK_PORT || 4173);
const origin = `http://127.0.0.1:${port}`;
const digest = text => createHash('sha256').update(text).digest('hex');
const git = async (...args) => (await run('git', args, { cwd: root, timeout: 120000, windowsHide: true })).stdout.trim();
let publishing = false;
const publicationMessage = 'Update research notebook content';
const requestError = (status, message) => Object.assign(new Error(message), { status });

async function verifyUnpushedCommits(head) {
  try { await git('merge-base', '--is-ancestor', 'origin/main', head); }
  catch { throw requestError(409, 'GitHub 원본에 새 변경이 있습니다. 초안을 내보내고 저장소를 업데이트한 뒤 다시 게시하세요.'); }
  const commits = (await git('rev-list', `origin/main..${head}`)).split('\n').filter(Boolean);
  for (const commit of commits) {
    const parents = (await git('rev-list', '--parents', '-n', '1', commit)).split(' ');
    const message = await git('show', '-s', '--format=%s', commit);
    const files = (await git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', commit)).split('\n').filter(Boolean);
    if (parents.length !== 2 || message !== publicationMessage || files.length !== 1 || files[0] !== 'data/research.json') {
      throw requestError(409, '이 편집기 밖에서 만든 미게시 커밋이 있습니다. 저장소 상태를 확인한 뒤 다시 게시하세요.');
    }
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}
async function body(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 8 * 1024 * 1024) throw requestError(413, '파일은 8MB 이하여야 합니다.'); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw requestError(400, '올바른 JSON 형식의 게시 요청이 필요합니다.'); }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.headers.host !== `127.0.0.1:${port}`) return json(res, 403, { error: '127.0.0.1 주소로 접속해 주세요.' });
    const url = new URL(req.url, origin);
    let route;
    try { route = decodeURIComponent(url.pathname); }
    catch { throw requestError(400, '올바른 요청 주소가 필요합니다.'); }
    if (route === '/api/editor' && req.method === 'GET') {
      return json(res, 200, { enabled: true, revision: digest(await readFile(target)), repoUrl: repo });
    }
    if (route === '/api/publish' && req.method === 'POST') {
      if (req.headers.origin !== origin || req.headers['x-notebook-request'] !== 'publish' || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return json(res, 403, { error: '이 편집 화면에서 보낸 게시 요청만 허용됩니다.' });
      if (publishing) return json(res, 409, { error: '게시 중입니다. 잠시 후 다시 시도하세요.' });
      publishing = true;
      try {
        const payload = await body(req);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw requestError(400, '노트와 원본 버전을 담은 JSON 객체가 필요합니다.');
        const before = await readFile(target);
        if (payload.revision !== digest(before)) return json(res, 409, { error: '원본이 다른 곳에서 변경되었습니다. 초안을 내보낸 뒤 새로고침해 변경 내용을 합쳐 주세요.' });
        const errors = validate(payload.data);
        if (errors.length) return json(res, 400, { error: errors.slice(0, 8).join('\n') });
        const remote = (await git('remote', 'get-url', 'origin')).replace(/\.git$/, '');
        if (![repo, 'git@github.com:superantichrist/aging-research-notebook'].includes(remote)) throw new Error('예상한 연구 노트 저장소가 아닙니다. 게시를 중단했습니다.');
        if (await git('branch', '--show-current') !== 'main') throw new Error('main 브랜치에서만 게시할 수 있습니다.');
        await git('fetch', 'origin', 'main');
        const local = await git('rev-parse', 'HEAD');
        const remoteHead = await git('rev-parse', 'origin/main');
        if (local !== remoteHead) await verifyUnpushedCommits(local);
        if (digest(await readFile(target)) !== payload.revision) return json(res, 409, { error: '게시 준비 중 원본이 변경되었습니다. 초안을 내보낸 뒤 새로고침해 변경 내용을 합쳐 주세요.' });
        const content = JSON.stringify(payload.data, null, 2) + '\n';
        await mkdir(path.join(root, '.local'), { recursive: true });
        await writeFile(path.join(root, '.local', `before-publish-${Date.now()}.json`), before);
        const pending = `${target}.${randomUUID()}.pending`;
        try {
          await writeFile(pending, content, { flag: 'wx' });
          if (digest(await readFile(target)) !== payload.revision) return json(res, 409, { error: '게시 준비 중 원본이 변경되었습니다. 초안을 내보낸 뒤 새로고침해 변경 내용을 합쳐 주세요.' });
          await rename(pending, target);
        } finally { await rm(pending, { force: true }); }
        try {
          if (await git('status', '--porcelain', '--', 'data/research.json')) await git('commit', '--only', '-m', publicationMessage, '--', 'data/research.json');
          const publishHead = await git('rev-parse', 'HEAD');
          await verifyUnpushedCommits(publishHead);
          // Push the reviewed commit, even if another process moves the local branch meanwhile.
          await git('push', 'origin', `${publishHead}:refs/heads/main`);
          return json(res, 200, { ok: true, revision: digest(content), commit: publishHead.slice(0, 7), url: site });
        } catch (error) {
          return json(res, 502, { error: '내용은 이 컴퓨터에 저장되었지만 GitHub 게시가 완료되지 않았습니다. 로그인 또는 원격 변경을 확인하세요. 초안을 내보내 보관할 수 있습니다.', revision: digest(content) });
        }
      } finally { publishing = false; }
    }
    if (route.startsWith('/api/')) return json(res, 404, { error: '지원하지 않는 요청입니다.' });
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: '지원하지 않는 요청입니다.' });
    const relative = route === '/' ? 'index.html' : route.replace(/^\//, '');
    // Only public files are served. Git credentials, backups, scripts and repository metadata stay local.
    if (!/^(index\.html|assets\/[a-zA-Z0-9_./-]+|data\/research\.json|reports\/[a-zA-Z0-9_-]+\.md)$/.test(relative) || relative.split('/').includes('..')) return json(res, 404, { error: '파일을 찾을 수 없습니다.' });
    const filename = path.resolve(root, relative);
    if (!filename.startsWith(path.resolve(root) + path.sep)) return json(res, 404, { error: '파일을 찾을 수 없습니다.' });
    const content = await readFile(filename);
    const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/plain', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(filename)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (error) {
    json(res, error.status || (error.code === 'ENOENT' ? 404 : 500), { error: error.code === 'ENOENT' ? '파일을 찾을 수 없습니다.' : error.message || '요청을 처리하지 못했습니다.' });
  }
});
server.listen(port, '127.0.0.1', () => console.log(`연구 노트 편집: ${origin}\n종료: Ctrl+C. 공개 게시에는 이 컴퓨터의 GitHub 로그인을 사용합니다.`));

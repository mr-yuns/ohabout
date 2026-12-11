// 개선 요청 → GitLab 이슈 시험: 가짜 GitLab(로컬 http 서버)으로 업로드·이슈 생성·다시 시도·중복 방지·닫힌 이슈 맞추기·무력화·토큰 비노출·권한
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';
import { createGitlab, gitlabConfig, issueDescription, issueTitle, legacyIssueOrigin, neutralizeMarkdown } from '../src/gitlab.js';

const TOKEN = 'glpat-SECRET-TOKEN-1234';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 7)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(40, 1)]);

test('GitLab 삭제는 자동으로 붙인 프로젝트 첨부부터 지우고 요청 본문에 인용된 다른 업로드는 보존한다', async () => {
  const url = 'https://gitlab.example.invalid';
  const projectUrl = `${url}/team/ohabout`;
  const issueUrl = `${projectUrl}/-/issues/23`;
  const prefix = '/api/v4/projects/team%2Fohabout';
  const attachment = '/uploads/648d97c6eef5fc5df8d1004565b3ee5a/old%20file.png';
  const unrelated = '/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/other.png';
  const text = `참고 자료:\n![동료 파일](${unrelated})`;
  const description = issueDescription({
    id: 53, body: text, created_at: '2026-11-12T00:00:00.000Z',
  }, [{ name: '화면[1].png', mime: 'image/png', url: attachment }]);
  const calls = [];
  let failUpload = true;
  let liveUpload = true;
  let gitlabVersion = '18.10.0-ee';
  let removedIssue = false;
  let checked = false;
  function fetchImpl(target, req) {
    const path = target.pathname;
    calls.push([req.method, path]);
    assert.equal(req.headers['PRIVATE-TOKEN'], 'erasure-fixture');
    const json = (data) => new Response(JSON.stringify(data), { status: 200 });
    if (path === prefix) return json({ web_url: projectUrl, permissions: { project_access: { access_level: 50 } } });
    if (path === '/api/v4/version') return json({ version: gitlabVersion });
    if (req.method === 'GET' && path === `${prefix}/issues/23`) {
      if (removedIssue) return new Response(null, { status: 404 });
      return json({ iid: 23, web_url: issueUrl, description, labels: ['ohabout-feedback'] });
    }
    if (req.method === 'DELETE' && path === prefix + attachment) {
      return new Response(null, { status: failUpload ? 503 : 404 });
    }
    if (req.method === 'GET' && path === prefix + attachment) return new Response(null, { status: liveUpload ? 200 : 404 });
    if (req.method === 'DELETE' && path === `${prefix}/issues/23`) {
      assert.equal(checked, true);
      removedIssue = true;
      throw new Error('fixture response lost');
    }
    assert.fail(`Unexpected request ${req.method} ${path}`);
  }
  const gl = createGitlab({ url, project: 'team/ohabout', token: 'publish-fixture', erasureToken: 'erasure-fixture' }, { fetchImpl });
  await assert.rejects(gl.eraseIssue({ id: 53, url: issueUrl.replace('/team/ohabout/', '/other/project/') }), { code: 'external_scope' });
  await assert.rejects(gl.eraseIssue({ id: 54, url: issueUrl }), { code: 'external_origin' });
  assert.ok(calls.every(([method]) => method !== 'DELETE'));
  const check = () => { checked = true; };
  const input = { id: 53, url: issueUrl, recordAttachmentsChecked: check,
    verifyOrigin: (value) => value === legacyIssueOrigin(text, [{ name: '화면[1].png' }]) };
  await assert.rejects(gl.eraseIssue({ ...input, verifyOrigin: () => false }), { code: 'external_uploads_unknown' });
  await assert.rejects(gl.eraseIssue({ ...input, legacyAttempts: 2 }), { code: 'external_uploads_unknown' });
  gitlabVersion = '17.3.9-ee';
  await assert.rejects(gl.eraseIssue(input), { code: 'external_uploads_unsupported' });
  gitlabVersion = '18.10.0-ee';
  await assert.rejects(gl.eraseIssue(input), { code: 'external_retry' });
  assert.equal(checked, false);
  assert.equal(removedIssue, false);
  failUpload = false;
  await assert.rejects(gl.eraseIssue(input), { code: 'external_retry' });
  assert.equal(checked, false);
  assert.equal(removedIssue, false);
  liveUpload = false;
  await assert.rejects(gl.eraseIssue(input), { code: 'external_retry' });
  assert.equal(removedIssue, true);
  await assert.rejects(gl.eraseIssue({ id: 53, url: issueUrl, attachmentsChecked: false }), { code: 'external_missing_issue' });
  assert.equal(await gl.eraseIssue({ id: 53, url: issueUrl, attachmentsChecked: true }), true);
  assert.deepEqual(calls.filter(([method]) => method === 'DELETE'), [
    ['DELETE', prefix + attachment], ['DELETE', prefix + attachment], ['DELETE', prefix + attachment], ['DELETE', `${prefix}/issues/23`],
  ]);
});

// ---------- 가짜 GitLab ----------
const gl = { uploads: [], issues: [], calls: [], failIssues: 0, failUploadNamed: '', failUploads: 0, closed: new Set() };
let fake, fakeUrl;
function startFake() {
  fake = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      gl.calls.push({ method: req.method, path: url.pathname, token: req.headers['private-token'], query: Object.fromEntries(url.searchParams) });
      const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.headers['private-token'] !== TOKEN) return send(401, { message: 'no' });
      if (req.method === 'POST' && url.pathname === '/api/v4/projects/team%2Fohabout/uploads') {
        const name = /filename="([^"]*)"/.exec(raw.toString('utf8'))?.[1] || '';
        if (gl.failUploadNamed && name === gl.failUploadNamed) return send(500, { message: 'boom' });
        if (gl.failUploads > 0) { gl.failUploads -= 1; return send(503, { message: 'busy' }); } // 잠깐의 오류
        gl.uploads.push({ name, size: raw.length });
        return send(201, { url: `/uploads/abc123/${name}`, markdown: '' });
      }
      if (req.method === 'POST' && url.pathname === '/api/v4/projects/team%2Fohabout/issues') {
        if (gl.failIssues > 0) { gl.failIssues -= 1; return send(500, { message: 'secret detail' }); }
        const body = JSON.parse(raw.toString('utf8'));
        const iid = gl.issues.length + 12;
        gl.issues.push({ iid, ...body, web_url: `${fakeUrl}/team/ohabout/-/issues/${iid}` });
        return send(201, { iid, web_url: `${fakeUrl}/team/ohabout/-/issues/${iid}` });
      }
      if (req.method === 'GET' && url.pathname === '/api/v4/projects/team%2Fohabout/issues') {
        const state = url.searchParams.get('state');
        if (state === 'closed') return send(200, gl.issues.filter((i) => gl.closed.has(i.iid)).map((i) => ({ iid: i.iid })));
        const s = url.searchParams.get('search') || '';
        return send(200, gl.issues.filter((i) => i.description.includes(s)).map((i) => ({ iid: i.iid, description: i.description, web_url: i.web_url })));
      }
      return send(404, {});
    });
  });
  return new Promise((r) => fake.listen(0, '127.0.0.1', () => { fakeUrl = `http://127.0.0.1:${fake.address().port}`; r(); }));
}

// ---------- 방 서버 ----------
let srv, base, dir, offsetMs = 0;
const T = {};
const logs = [];
const origError = console.error;
const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
async function up(token, id, name, bytes) {
  const res = await fetch(`${base}/api/feedback/${id}/files`, { method: 'POST', headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${token}`, 'X-File-Name': encodeURIComponent(name) }, body: bytes });
  return res.status;
}
const send = (token, extra = {}) => call('POST', '/api/feedback', { kind: 'request', title: '다크 모드', body: '원하는 것: 다크 모드', appVersion: '0.5.3', os: 'macOS 15.1', ...extra }, token);
const row = (id) => srv.db.prepare('SELECT * FROM feedback WHERE id = ?').get(id);
// 앞 시험에서 남은 요청이 이번 시험에 끼지 않게 모두 처리된 것으로 돌려 둡니다.
const reset = () => { srv.db.exec("UPDATE feedback SET issue_state = 'closed'"); gl.uploads.length = 0; gl.issues.length = 0; gl.calls.length = 0; gl.failIssues = 0; gl.failUploadNamed = ''; gl.failUploads = 0; gl.closed.clear(); };
const issueCalls = () => gl.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/issues'));
async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 20)); }
  return false;
}

before(async () => {
  console.error = (...a) => { logs.push(a.map(String).join(' ')); };
  await startFake();
  dir = mkdtempSync(join(tmpdir(), 'ohabout-feedback-gl-'));
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, limits: { feedbackPerDay: 100 }, clock: () => Date.now() + offsetMs, gitlabTickMs: 3600e3,
    gitlab: gitlabConfig({ url: fakeUrl, project: 'team/ohabout', token: TOKEN }),
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  for (const [email, name] of [['a@example.com', '가나'], ['b@example.com', '다라']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  srv.db.prepare("UPDATE users SET status = 'active', org_admin = CASE WHEN email = 'admin@example.com' THEN 1 ELSE org_admin END WHERE status = 'pending'").run();
  for (const k of ['a', 'b']) T[k] = (await call('POST', '/api/login', { email: `${k}@example.com`, password: 'password-test-2' })).token;
});
after(async () => { console.error = origError; await srv.close(); await new Promise((r) => fake.close(r)); rmSync(dir, { recursive: true, force: true }); });

test('순수 함수: @이름과 줄 맨 앞의 /명령이 무력화되고 보이는 글자는 그대로', () => {
  const out = neutralizeMarkdown('@admin 확인 부탁해요\n/close\n  /label ~bug\n본문 중간의 a/b 는 그대로\n메일 a@b.com');
  assert.ok(!/@(?=admin)/.test(out), '@admin 이 그대로 남지 않음');
  assert.ok(!/^\s*\//m.test(out), '줄 맨 앞에 / 가 남지 않음');
  assert.equal(out.replace(/​/g, ''), '@admin 확인 부탁해요\n/close\n  /label ~bug\n본문 중간의 a/b 는 그대로\n메일 a@b.com');
  assert.match(out, /a\/b 는/);
  assert.equal(issueTitle('issue', '  멈춰요\n@all '), `[이슈] 멈춰요 @​all`);
  assert.equal(issueTitle('request', '다크 모드'), '[요청] 다크 모드');
  const desc = issueDescription({ id: 5, body: '```js\nx', user_name: '가|나', app_version: '1.0', os: 'macOS 15', created_at: '2026-11-12T00:00:00.000Z' },
    [{ name: 'a[1].png', mime: 'image/png', url: '/uploads/h/a.png' }, { name: 'b.mp4', mime: 'video/mp4', url: '/uploads/h/b.mp4' }, { name: 'c.png', mime: 'image/png', url: '' }]);
  assert.ok(desc.includes('![a\\[1\\].png](/uploads/h/a.png)'));
  assert.ok(desc.includes('\n[b.mp4](/uploads/h/b.mp4)'));
  assert.ok(desc.includes('첨부를 올리지 못했어요: c.png'));
  assert.ok(desc.includes('| 보낸 사람 | 가\\|나 |') && desc.includes('| Oh! About 요청 번호 | ohabout-feedback-5 |') && desc.includes('2026-11-12 09:00 (KST)'));
  assert.equal((desc.match(/^```/gm) || []).length % 2, 0, '열린 코드 블록은 닫아 줌');
  assert.equal(gitlabConfig({ url: 'http://x', project: 'p' }), null);
  assert.equal(gitlabConfig({}), null);
});

test('요청 + 첨부 → submit: 업로드와 이슈 생성 호출의 본문·라벨·헤더, 보낸 사람에게는 주소를 돌려주지 않음', async () => {
  reset();
  const r = await send(T.a, { kind: 'issue', title: '멈춰요', body: '@관리자 봐 주세요\n/close\n다시 해 보는 순서:\n1. 열기' });
  assert.equal(await up(T.a, r.id, '화면.png', PNG), 200);
  assert.equal(await up(T.a, r.id, '영상.mp4', MP4), 200);
  assert.equal(gl.calls.length, 0, 'submit 전에는 GitLab 을 부르지 않음');
  assert.equal((await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a)).ok, true);
  assert.ok(await waitFor(() => row(r.id).issue_state === 'created'));
  assert.deepEqual(gl.uploads.map((u) => u.name), ['화면.png', '영상.mp4']);
  assert.ok(gl.calls.every((c) => c.token === TOKEN), '모든 호출에 토큰 헤더');
  const issue = gl.issues[0];
  assert.equal(issue.title, '[이슈] 멈춰요');
  assert.equal(issue.labels, 'ohabout-feedback,kind::issue');
  assert.ok(issue.description.includes('![화면.png](/uploads/abc123/화면.png)'));
  assert.ok(issue.description.includes('\n[영상.mp4](/uploads/abc123/영상.mp4)'));
  assert.ok(!/@(?=관리자)/.test(issue.description) && !/^\//m.test(issue.description));
  assert.ok(issue.description.includes('| 보낸 사람 | 가나 |') && issue.description.includes('| 앱 버전 | 0.5.3 |') && issue.description.includes(`ohabout-feedback-${r.id}`));
  assert.ok(issue.description.indexOf('---') < issue.description.indexOf('![화면.png]'));
  const saved = row(r.id);
  assert.equal(saved.issue_iid, issue.iid);
  assert.equal(saved.issue_url, issue.web_url);
  // 관리자 응답에는 주소가 있고, 보낸 사람의 응답(보내기·submit)에는 없음
  const list = await call('GET', '/api/feedback', null, T.admin);
  const item = list.items.find((x) => x.id === r.id);
  assert.equal(item.issueUrl, issue.web_url);
  assert.equal(item.issueIid, issue.iid);
  assert.equal(item.issueState, 'created');
  assert.ok(!JSON.stringify(await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a)).includes('issue'));
  assert.equal((await send(T.a)).issueUrl, undefined);
  // 두 번째 이후 submit 은 이슈를 더 만들지 않음, 남의 요청은 submit 할 수 없음
  assert.equal(issueCalls().length, 1);
  assert.equal((await call('POST', `/api/feedback/${r.id}/submit`, {}, T.b)).status, 404);
});

test('#45 첨부 업로드가 잠깐 실패하면 이슈를 만들지 않고 다시 시도해, 첨부가 모두 든 이슈 하나를 만듦', async () => {
  reset();
  gl.failUploads = 1; // 첫 업로드만 실패
  const r = await send(T.a, { title: '첨부 재시도' });
  await up(T.a, r.id, '화면.png', PNG);
  await up(T.a, r.id, '둘째.png', PNG);
  await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a);
  assert.ok(await waitFor(() => row(r.id).issue_state === 'failed'));
  assert.equal(gl.issues.length, 0, '첨부가 빠진 이슈를 만들지 않음');
  // 실패 까닭은 사전 키로 저장하고 보여 줄 때 요청의 언어로 그려요(한국어 글은 예전과 같음)
  assert.deepEqual(JSON.parse(row(r.id).issue_error), { key: 'errors.issue_attach', params: { name: 'GitLab' } });
  assert.match((await call('GET', '/api/feedback', null, T.admin)).items.find((i) => i.id === r.id).issueError, /^GitLab에 첨부를 올리지 못했어요/);
  offsetMs += 61e3;
  await srv.gitlabTick();
  assert.equal(row(r.id).issue_state, 'created');
  assert.equal(gl.issues.length, 1);
  assert.ok(gl.issues[0].description.includes('![화면.png](/uploads/abc123/화면.png)'));
  assert.ok(gl.issues[0].description.includes('![둘째.png](/uploads/abc123/둘째.png)'));
  assert.ok(!gl.issues[0].description.includes('첨부를 올리지 못했어요'));
});

test('#45 첨부 하나가 계속 실패하면 세 번째 시도에서 그 줄만 안내하고 이슈는 만듦', async () => {
  reset();
  gl.failUploadNamed = '깨짐.png';
  const r = await send(T.a);
  await up(T.a, r.id, '깨짐.png', PNG);
  await up(T.a, r.id, '멀쩡.png', PNG);
  await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a);
  assert.ok(await waitFor(() => row(r.id).issue_state === 'failed'));
  offsetMs += 61e3;
  await srv.gitlabTick();
  assert.deepEqual([row(r.id).issue_state, row(r.id).issue_tries, gl.issues.length], ['failed', 2, 0]);
  offsetMs += 5 * 60e3 + 1e3;
  await srv.gitlabTick();
  assert.deepEqual([row(r.id).issue_state, row(r.id).issue_tries, gl.issues.length], ['created', 3, 1]);
  assert.ok(gl.issues[0].description.includes('첨부를 올리지 못했어요: 깨짐.png'));
  assert.ok(gl.issues[0].description.includes('![멀쩡.png](/uploads/abc123/멀쩡.png)'));
});

test('GitLab 500: failed 로 남기고 다시 시도하면 성공, 같은 요청으로 이슈는 하나, 토큰은 응답·로그에 없음', async () => {
  reset();
  logs.length = 0;
  gl.failIssues = 1;
  const r = await send(T.a, { title: '재시도' });
  await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a);
  assert.ok(await waitFor(() => row(r.id).issue_state === 'failed'));
  assert.equal(row(r.id).issue_tries, 1);
  assert.match(row(r.id).issue_error, /500/);
  assert.ok(!row(r.id).issue_error.includes('secret'), 'GitLab 응답 본문은 남기지 않음');
  // 1분이 지나기 전에는 다시 하지 않음
  await srv.gitlabTick();
  assert.equal(issueCalls().length, 1);
  offsetMs += 61e3;
  await srv.gitlabTick();
  assert.equal(row(r.id).issue_state, 'created');
  assert.equal(row(r.id).issue_tries, 2);
  assert.equal(gl.issues.length, 1);
  await srv.gitlabTick();
  offsetMs += 3600e3;
  await srv.gitlabTick();
  assert.equal(gl.issues.length, 1, '이미 만든 요청은 다시 올리지 않음');
  // 토큰은 어디에도 없음
  const all = JSON.stringify([(await call('GET', '/api/feedback', null, T.admin)), srv.db.prepare('SELECT * FROM feedback').all(), logs]);
  assert.ok(!all.includes(TOKEN) && !all.includes('SECRET'));
});

test('등록 도중 끊긴 뒤 다시 시도해도, 이미 GitLab 에 있는 요청 번호면 새로 만들지 않고 이어받음', async () => {
  reset();
  const r = await send(T.a, { title: '끊김' });
  // GitLab 에는 만들어졌지만 서버가 기록하기 전에 멈춘 상황
  gl.issues.push({ iid: 77, title: 'x', description: `본문\n| ohabout 요청 번호 | ohabout-feedback-${r.id} |`, web_url: `${fakeUrl}/team/ohabout/-/issues/77` });
  await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a);
  assert.ok(await waitFor(() => row(r.id).issue_state === 'created'));
  assert.equal(row(r.id).issue_iid, 77);
  assert.equal(issueCalls().length, 0);
});

test('앱이 submit 을 못 한 요청은 10분이 지나면 서버가 올림(그 전에는 안 올림), 이미 있던 미등록 요청도 같은 규칙', async () => {
  reset();
  const r = await send(T.a, { title: '옛 앱' });
  srv.db.prepare('UPDATE feedback SET created_at = ? WHERE id = ?').run(new Date(Date.now() + offsetMs).toISOString(), r.id); // 시험 시계 기준으로 "방금" 만든 요청
  await up(T.a, r.id, '옛.png', PNG);
  await srv.gitlabTick();
  assert.equal(gl.calls.filter((c) => c.method === 'POST').length, 0, '10분 전에는 올리지 않음');
  offsetMs += 11 * 60e3;
  await srv.gitlabTick();
  assert.equal(row(r.id).issue_state, 'created');
  assert.equal(gl.issues.length, 1);
  assert.ok(gl.issues[0].description.includes('![옛.png]'));
  assert.equal(gl.issues[0].labels, 'ohabout-feedback,kind::request');
});

test('닫힌 이슈는 ohabout의 완료로 바뀜(열린 이슈의 요청은 그대로)', async () => {
  reset();
  const [a, b] = [await send(T.a, { title: '닫힐 것' }), await send(T.a, { title: '열린 것' })];
  for (const x of [a, b]) await call('POST', `/api/feedback/${x.id}/submit`, {}, T.a);
  assert.ok(await waitFor(() => row(a.id).issue_state === 'created' && row(b.id).issue_state === 'created'));
  await srv.gitlabTick(true);
  assert.equal(row(a.id).status, 'new');
  gl.closed.add(row(a.id).issue_iid);
  await srv.gitlabTick(true);
  assert.equal(row(a.id).status, 'done');
  assert.equal(row(a.id).issue_state, 'closed');
  assert.equal(row(b.id).status, 'new');
  const closedCall = gl.calls.filter((c) => c.query.state === 'closed').pop();
  assert.equal(closedCall.query.labels, 'ohabout-feedback');
  assert.ok(closedCall.query.updated_after);
});

test('다시 올리기: 서버 관리자만, 이미 이슈가 있으면 거절, 실패한 요청은 올라감', async () => {
  reset();
  gl.failIssues = 20;
  const r = await send(T.a, { title: '수동' });
  await call('POST', `/api/feedback/${r.id}/submit`, {}, T.a);
  assert.ok(await waitFor(() => row(r.id).issue_state === 'failed'));
  assert.equal((await call('POST', `/api/feedback/${r.id}/issue`, {}, T.a)).status, 403, '보낸 사람도 못 함');
  assert.equal((await call('POST', `/api/feedback/${r.id}/issue`, {})).status, 401);
  assert.equal((await call('POST', '/api/feedback/99999/issue', {}, T.admin)).status, 404);
  const failed = await call('POST', `/api/feedback/${r.id}/issue`, {}, T.admin);
  assert.equal(failed.item.issueState, 'failed');
  gl.failIssues = 0;
  const ok = await call('POST', `/api/feedback/${r.id}/issue`, {}, T.admin);
  assert.equal(ok.status, 200);
  assert.equal(ok.item.issueState, 'created');
  assert.ok(ok.item.issueUrl);
  assert.equal((await call('POST', `/api/feedback/${r.id}/issue`, {}, T.admin)).error.code, 'issue_exists');
});

test('연동 설정이 없으면 GitLab 을 부르지 않고 지금처럼만 동작', async () => {
  reset();
  const dir2 = mkdtempSync(join(tmpdir(), 'ohabout-feedback-gl-off-'));
  const off = createRoomServer({ dbPath: join(dir2, 'rooms.db'), rateLimit: false, gitlab: gitlabConfig({ url: fakeUrl, project: 'team/ohabout' }), gitlabTickMs: 20 });
  await new Promise((r) => off.server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${off.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(at + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const c = appClient(raw, { files: fileTransport(() => at) });
  try {
    await c('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
    const token = (await c('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
    const r = await c('POST', '/api/feedback', { kind: 'request', title: '제목', body: '내용' }, token);
    assert.equal((await c('POST', `/api/feedback/${r.id}/submit`, {}, token)).ok, true);
    await off.gitlabTick(true);
    await new Promise((x) => setTimeout(x, 100));
    assert.equal(gl.calls.length, 0);
    assert.equal((await c('POST', `/api/feedback/${r.id}/issue`, {}, token)).error.code, 'gitlab_off');
    assert.equal(off.db.prepare('SELECT issue_state FROM feedback WHERE id = ?').get(r.id).issue_state, 'pending');
  } finally {
    await off.close();
    rmSync(dir2, { recursive: true, force: true });
  }
});

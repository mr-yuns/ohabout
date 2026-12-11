// 개선 요청 → GitHub 이슈(src/github.js): 가짜 GitHub API 로 이슈 만들기·같은 요청 두 번 만들지 않기·첨부는 이름과 ohabout 안내만·닫힌 이슈 반영·권한 오류 문구.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createGithub, githubConfig } from '../src/github.js';
import { issueDescription } from '../src/gitlab.js';

const TOKEN = 'github_pat_SECRET_1234';
const gh = { issues: [], calls: [], closed: new Set(), deleted: [], deletionStatus: 200 };
let fake, api;
before(async () => {
  fake = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
      gh.calls.push({ method: req.method, path: url.pathname, auth: req.headers.authorization, query: Object.fromEntries(url.searchParams), body });
      const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: 'Bad credentials' });
      if (url.pathname === '/repos/me/ohabout') return send(200, { id: 43, full_name: 'me/ohabout', permissions: { admin: true } });
      if (url.pathname === '/repos/me/renamed' || url.pathname === '/repos/me/unrelated') {
        res.writeHead(301, { Location: '/repositories/' + (url.pathname.endsWith('renamed') ? 43 : 12) });
        return res.end();
      }
      const match = /^\/repos\/me\/ohabout\/issues\/(\d+)$/.exec(url.pathname);
      if (match) {
        const issue = gh.issues.find((item) => item.number === Number(match[1]));
        return issue ? send(200, issue) : send(404, {});
      }
      if (url.pathname === '/graphql') {
        if (gh.deletionStatus !== 200) return send(gh.deletionStatus, {});
        const at = gh.issues.findIndex((item) => item.node_id === body?.variables?.issueId);
        if (at < 0) return send(200, { errors: [{ message: 'unknown node' }] });
        gh.deleted.push(gh.issues.splice(at, 1)[0]);
        return send(200, { data: { deleteIssue: { clientMutationId: body.variables.request } } });
      }
      if (url.pathname !== '/repos/me/ohabout/issues') return send(404, {});
      if (req.method === 'POST') {
        const number = gh.issues.length + 7;
        gh.issues.push({ number, ...body, node_id: `opaque-node-${number}`, html_url: `https://github.com/me/ohabout/issues/${number}` });
        return send(201, { number, html_url: `https://github.com/me/ohabout/issues/${number}` });
      }
      if (url.searchParams.get('state') === 'closed') return send(200, [...gh.issues.filter((i) => gh.closed.has(i.number)), { number: 99, pull_request: {} }]);
      return send(200, gh.issues);
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${fake.address().port}`;
});
after(() => fake.close());

test('설정: 저장소·토큰이 모두 있어야 켜지고, 저장소 모양을 확인함', () => {
  assert.equal(githubConfig({ repo: 'me/ohabout' }), null);
  assert.equal(githubConfig({ token: 'x' }), null);
  assert.deepEqual(githubConfig({ repo: ' me/ohabout ', token: 't' }), { repo: 'me/ohabout', token: 't' });
  assert.throws(() => githubConfig({ repo: 'https://github.com/me/ohabout', token: 't' }), /주인\/저장소/);
});

test('이슈 만들기·같은 요청 찾기·닫힌 이슈 번호(PR 은 뺌), 첨부는 올리지 않음', async () => {
  const g = createGithub({ repo: 'me/ohabout', token: TOKEN, api });
  assert.equal(g.name, 'GitHub');
  assert.equal(g.upload, null);
  const row = { id: 3, body: '본문 @someone', user_name: '김하늘', app_version: '1.0.10', os: 'macOS 26', created_at: '2026-11-23T01:00:00Z' };
  const description = issueDescription(row, [{ name: '화면.png', mime: 'image/png', url: null }]);
  assert.match(description, /첨부: 화면\.png \(Oh! About 설정 › 개선 요청에서 보기\)/);
  assert.doesNotMatch(description, /@someone/, '사람 부르기 무력화');
  assert.equal(await g.findByRequest(3), null);
  const made = await g.createIssue({ title: '[요청] 테스트', description, labels: ['ohabout-feedback', 'kind::request'] });
  assert.deepEqual(made, { iid: 7, url: 'https://github.com/me/ohabout/issues/7' });
  assert.deepEqual(gh.issues[0].labels, ['ohabout-feedback', 'kind::request']);
  assert.equal(gh.issues[0].body, description);
  assert.deepEqual(await g.findByRequest(3), made, '같은 요청 번호면 다시 만들지 않게 찾음');
  assert.equal(await g.findByRequest(33), null, '번호 앞부분만 같은 요청은 다른 요청');
  gh.closed.add(7);
  assert.deepEqual([...await g.closedIids('2026-11-22T00:00:00Z')], [7]);
  const closedCall = gh.calls.find((c) => c.query.state === 'closed');
  assert.deepEqual(gh.calls.filter(c => c.query.state === 'closed').map(c => c.query.labels), ['ohabout-feedback']);
  assert.equal(closedCall.query.since, '2026-11-22T00:00:00Z');
});

test('권한 오류는 토큰을 드러내지 않는 문구로', async () => {
  const g = createGithub({ repo: 'me/ohabout', token: 'wrong-token', api });
  await assert.rejects(g.createIssue({ title: 't', description: 'd', labels: [] }), (e) => /권한 오류\(401\)/.test(e.message) && !e.message.includes('wrong-token'));
});

test('삭제는 설정된 저장소와 원 요청 표식이 일치하는 이슈 한 건만 대상으로 한다', async () => {
  const g = createGithub({ repo: 'me/ohabout', token: TOKEN, erasureToken: TOKEN, api });
  const issue = await g.createIssue({
    title: '삭제 대상 시험', description: issueDescription({ id: 83, body: '시험 자료' }, []), labels: ['ohabout-feedback'],
  });
  await assert.rejects(g.eraseIssue({ id: 83, url: issue.url.replace('/me/ohabout/', '/other/repo/') }), { code: 'external_scope' });
  await assert.rejects(g.eraseIssue({ id: 83, url: issue.url.replace('/me/ohabout/', '/me/unrelated/') }), { code: 'external_scope' });
  await assert.rejects(g.eraseIssue({ id: 83, url: issue.url.replace('/me/ohabout/', '/me/unknown/') }), { code: 'external_scope' });
  await assert.rejects(g.eraseIssue({ id: 84, url: issue.url }), { code: 'external_origin' });
  assert.equal(gh.calls.filter((entry) => entry.path === '/graphql').length, 0);
  gh.deletionStatus = 503;
  try {
    await assert.rejects(g.eraseIssue({ id: 83, url: issue.url }), { code: 'external_retry' });
    assert.equal(gh.deleted.length, 0);
  } finally { gh.deletionStatus = 200; }
  assert.equal(await g.eraseIssue({ id: 83, url: issue.url.replace('/me/ohabout/', '/me/renamed/') }), true);
  assert.equal(await g.eraseIssue({ id: 83, url: issue.url }), true);
  assert.deepEqual(gh.deleted.map(({ number }) => number), [issue.iid]);
  const calls = gh.calls.filter((entry) => entry.path === '/graphql');
  assert.equal(calls.at(-1).body.variables.issueId, `opaque-node-${issue.iid}`);
  assert.match(calls.at(-1).body.query, /deleteIssue/);
});

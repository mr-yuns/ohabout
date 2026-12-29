// 웹훅 프리셋(core/hookPresets): 방 서버 사본이 글자 하나까지 같음, 서명 확인이 웹 crypto 로 node:crypto 의 HMAC 과 같은 답을 냄(출처마다 맞음·틀림·재전송 시각),
// 이벤트 분류(classify)가 거르기 전 프로젝트·브랜치를 줌. 문장·거르기 자체는 hooks/test/events.test.js 가 봐요(옛 ohabout 연결이 같은 파일을 씀).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PRESETS, SKEW_MS, verify } from '../core/hookPresets/verify.mjs';
import { EVENTS, classify, toMessage } from '../core/hookPresets/events.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const hex = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex');

test('사본: 방 서버가 쓰는 server/src/hookPresets/*.mjs 가 core/hookPresets 와 같음', () => {
  for (const f of ['verify.mjs', 'events.mjs', 'github.mjs', 'gitlab.mjs', 'jira.mjs', 'slack.mjs', 'google.mjs', 'seenText.mjs']) assert.equal(read(`../../server/src/hookPresets/${f}`), read(`../core/hookPresets/${f}`), `다르면 app/core/hookPresets/${f} 를 server/src/hookPresets/ 로 복사해 주세요.`);
  assert.deepEqual(PRESETS, ['github', 'gitlab', 'jira', 'generic']);
  assert.deepEqual(Object.keys(EVENTS).sort(), [...PRESETS].sort());
});

test('서명: 깃헙·지라·범용(HMAC 16진수), 깃랩 토큰·서명 토큰(±5분), 옛 범용(X-Ohabout-Secret), 빈 비밀값·모르는 출처는 틀림', async () => {
  const body = Buffer.from('{"a":1}');
  const secret = 'secret-0123456789';
  assert.equal(await verify({ source: 'github', secret }, { 'x-hub-signature-256': `sha256=${hex(secret, body)}` }, body), true);
  assert.equal(await verify({ source: 'github', secret }, { 'x-hub-signature-256': `sha256=${hex('other', body)}` }, body), false);
  assert.equal(await verify({ source: 'jira', secret }, { 'x-hub-signature': `sha256=${hex(secret, body)}` }, body), true);
  assert.equal(await verify({ source: 'jira', secret }, { 'x-hub-signature-256': `sha256=${hex(secret, body)}` }, body), false);
  // 범용: 시각(X-Ohabout-Timestamp)을 넣은 "<시각>.<본문>" 서명, ±5분(가로챈 요청을 나중에 다시 보내지 못하게)
  const at = 1_800_000_000_000;
  const gts = String(Math.floor(at / 1000));
  const gsig = (s, b, t = gts) => `sha256=${crypto.createHmac('sha256', s).update(`${t}.`).update(b).digest('hex')}`;
  assert.equal(await verify({ source: 'generic', secret }, { 'x-ohabout-timestamp': gts, 'x-ohabout-signature': gsig(secret, body) }, body, at), true);
  assert.equal(await verify({ source: 'generic', secret }, { 'x-ohabout-timestamp': gts, 'x-ohabout-signature': gsig(secret, Buffer.from('{"a":2}')) }, body, at), false);
  assert.equal(await verify({ source: 'generic', secret }, { 'x-ohabout-signature': `sha256=${hex(secret, body)}` }, body, at), false, '시각 없는 옛 서명은 받지 않음');
  assert.equal(await verify({ source: 'generic', secret }, { 'x-ohabout-timestamp': gts, 'x-ohabout-signature': gsig(secret, body) }, body, at + 5 * 60e3 + 1000), false, '5분이 지나면 틀림');
  assert.equal(await verify({ source: 'generic', secret }, { 'x-ohabout-timestamp': String(Number(gts) + 60), 'x-ohabout-signature': gsig(secret, body) }, body, at), false, '시각을 바꾸면 틀림');
  assert.equal(await verify({ source: 'generic', secret }, { 'x-ohabout-secret': secret }, body), false, '서비스 봇 범용은 서명이 꼭 있어야 함');
  assert.equal(await verify({ source: 'generic-secret', secret }, { 'x-ohabout-secret': secret }, body), true);
  assert.equal(await verify({ source: 'gitlab', secret }, { 'x-gitlab-token': secret }, body), true);
  assert.equal(await verify({ source: 'gitlab', secret }, { 'x-gitlab-token': `${secret}x` }, body), false);
  const signing = `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`;
  const now = 1_800_000_000_000;
  const ts = String(Math.floor(now / 1000));
  const sig = crypto.createHmac('sha256', Buffer.from(signing.slice(6), 'base64')).update(`m1.${ts}.${body}`).digest('base64');
  const hook = { source: 'gitlab', secret: signing };
  assert.equal(await verify(hook, { 'webhook-id': 'm1', 'webhook-timestamp': ts, 'webhook-signature': `v1,AAAA v1,${sig}` }, body, now), true);
  assert.equal(await verify(hook, { 'webhook-id': 'm2', 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` }, body, now), false);
  assert.equal(await verify(hook, { 'webhook-id': 'm1', 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` }, body, now + SKEW_MS + 1000), false, '오래된 서명');
  assert.equal(await verify({ source: 'github', secret: '' }, { 'x-hub-signature-256': `sha256=${hex('', body)}` }, body), false);
  assert.equal(await verify({ source: 'slack', secret }, { 'x-ohabout-secret': secret }, body), false);
});

test('분류: 거르기 전 이벤트·프로젝트·브랜치(서버가 거름), toMessage 는 거른 뒤 글', () => {
  const run = { action: 'completed', repository: { full_name: 'owner/api' }, workflow_run: { name: 'CI', conclusion: 'failure', head_branch: 'main', html_url: 'https://github.com/owner/api/actions/runs/1', pull_requests: [] } };
  const out = classify({ source: 'github' }, { 'x-github-event': 'workflow_run' }, run);
  assert.deepEqual([out.event, out.project, out.branch], ['workflow_run.failed', 'owner/api', 'main']);
  assert.equal(classify({ source: 'github' }, { 'x-github-event': 'push' }, run), null, '프리셋이 모르는 이벤트');
  assert.equal(toMessage({ source: 'github', branches: ['release'] }, { 'x-github-event': 'workflow_run' }, run), null);
  assert.match(toMessage({ source: 'github' }, { 'x-github-event': 'workflow_run' }, run).text, /owner\/api CI 실패/);
});

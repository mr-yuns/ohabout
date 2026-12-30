// 화면이 본문과 함께 보내는 요청은 모두 잠그기 계층(core/content.mjs seal)을 지나야 해요.
// 새 경로를 화면에 쓰고 잠그기 규칙·평문 목록(PLAIN_BODY)에 넣지 않으면 앱이 "요청을 보내지 못했어요."로 막아요
// (회사 가입 방식 '승인 없이 바로 가입' 저장이 이렇게 막혔음). Mac(app/src)·폰(mobile/src) 화면의 api 부르기를 훑어 막히는 것이 없는지 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { Content } from '../electron/content.mjs';
import { passwordRequestKind } from '../core/account.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? files(p) : /\.(?:jsx?|mjs)$/.test(name) ? [p] : [];
});
// api('PATCH', '/api/...', { ... }) · api('POST', `/api/x/${id}`, body) 처럼 주소가 글자 그대로이고 본문이 있는 부르기
// 폰 다리(mobile/src/bridge/session.js DIRECT)가 잠그기 계층을 거치지 않고 바로 보내는 요청
const MOBILE_DIRECT = [['PATCH', /^\/api\/me\/push-prefs$/], ['PATCH', /^\/api\/org\/users\/\d+$/], ['PATCH', /^\/api\/org\/admins\/(?:main\/)?\d+$/]];
// 주소 속 ${…} 자리에 넣어 볼 값(번호·이름·22자 식별자·24자 세션 번호(기기 목록의 id))
const FILL = ['7', 'name', 'A'.repeat(22), 'a'.repeat(24)];
// 바깥 서비스 화면은 서비스 이름을 변수로 불러요. 그 화면이 쓰는 서비스마다 모두 지나가야 해요(하나만 되면 나머지가 막힌 것을 놓쳐요)
const SERVICES = [
  ['/api/svc-connect/${provider}/${given.connectionId}/secret', '${provider}', ['gitlab', 'jira']],
  ['/api/svc-connect/${id}/${k.connectionId}/secret', '${id}', ['gitlab', 'jira']],
  ['/api/svc-connect/${id}/link', '${id}', ['gitlab', 'jira']],
  ['/api/svc-connect/${id}', '${id}', ['gitlab', 'jira', 'slack']],
];
const byService = (path) => { const s = SERVICES.find(([p]) => p === path); return s ? s[2].map((name) => path.replace(s[1], name)) : [path]; };
const fills = (path) => {
  const n = (path.match(/\$\{[^}]*\}/g) || []).length;
  const out = [];
  for (let i = 0; i < FILL.length ** n; i += 1) {
    let k = i;
    out.push(path.replace(/\$\{[^}]*\}/g, () => { const v = FILL[k % FILL.length]; k = Math.floor(k / FILL.length); return v; }));
  }
  return out;
};
// 마지막 자리가 동작 이름 변수라 넣어 볼 값을 알 수 없는 부르기(투표·게임 동작, 공간의 지우기·되살리기). 동작마다 PLAIN_BODY 에 있어요.
const DYNAMIC_ACTION = new Set([
  '/api/rooms/${m.roomId}/messages/${m.id}/${path}', '/api/rooms/${game.roomId}/games/${game.id}/${path}',
  '/api/rooms/${game.roomId}/games/${game.id}/${action.path}', '/api/spaces/${sp.id}/${kind}',
]);
// 알고 두는 한계: 메서드나 주소가 변수인 부르기(api(method, …)), 감싼 함수로 부르는 것, 큰따옴표 주소는 훑지 못해요.
// 방 서버로 바로 가는 통로(conn.api, 로그인 전 요청 등)는 빼요.
const CALL = /(?<!conn\.)\bapi\(\s*'(POST|PATCH|PUT)'\s*,\s*(['`])(\/api\/[^'`]*)\2\s*,\s*(?!undefined\b|null\b)/g;

test('Mac·폰 화면이 본문과 함께 보내는 요청은 잠그기 계층이 막지 않음', async () => {
  const content = new Content({ api: async () => ({}) });
  const calls = [];
  for (const dir of ['app/src', 'mobile/src']) {
    // 폰 알림 등록(bridge/push.js)은 방 서버로 바로 가는 통로(notificationApi)를 받아 써요.
    for (const file of files(join(root, dir)).filter((f) => !f.endsWith(join('bridge', 'push.js')))) {
      for (const m of readFileSync(file, 'utf8').matchAll(CALL)) for (const raw of byService(m[3])) calls.push({ file: file.slice(root.length + 1), method: m[1], paths: fills(raw), raw });
    }
  }
  assert.ok(calls.some((c) => c.raw === '/api/org/settings'), '훑기가 회사 가입 방식 저장을 찾음');
  const passes = async (method, path, file) => {
    if (passwordRequestKind(method, path, { newPassword: 'x', password: 'x' })) return true;
    if (file.startsWith('mobile/') && MOBILE_DIRECT.some(([m, re]) => m === method && re.test(path))) return true;
    // Assignment rejects an empty body. Exercise the same payload used by both clients.
    const body = /^\/api\/rooms\/\d+\/stage\/assignment$/.test(path)
      ? { action: 'nominate', stageId: 's1', stageSeq: 1, revision: 0, targetId: 2 } : {};
    try { await content.seal(method, path, body); return true; } catch (e) { return e?.code !== 'not_sealed'; }
  };
  const blocked = [];
  for (const c of calls) {
    let ok = false;
    for (const path of c.paths) if (await passes(c.method, path, c.file)) { ok = true; break; }
    if (!ok && !DYNAMIC_ACTION.has(c.raw)) blocked.push(`${c.method} ${c.raw} (${c.file})`);
  }
  assert.deepEqual(blocked, []);
});

test('AI consent updates transmit only the selected metadata on the exact PUT route', async () => {
  const content = new Content({ api: async () => ({}) });
  const path = '/api/me/ai-consents';
  for (const allowed of [true, false]) {
    const choice = { provider: 'claude', scope: 'service', roomId: null, version: 1, allowed };
    assert.deepEqual(await content.seal('PUT', path, { ...choice, body: 'private', userId: 4 }), choice);
  }
  const auto = { provider: 'claude', scope: 'service', roomId: null, version: 1, allowed: true, auto: true };
  assert.deepEqual(await content.seal('PUT', path, auto), auto, '자동 실행까지 물은 표지');
  assert.deepEqual(await content.seal('PUT', path, { changes: [auto] }), { changes: [auto] });
  assert.ok(!('auto' in await content.seal('PUT', path, { ...auto, auto: 'private' })), '표지는 true 만');
  assert.deepEqual(await content.seal('PUT', path, { clear: true, note: 'private' }), { clear: true });
  assert.deepEqual(await content.seal('PUT', path, { allow: ['claude', 'codex'], note: 'private' }), { allow: ['claude', 'codex'] }, '[모두 허용]은 플랫폼 이름만');
  for (const body of [{ allow: [] }, { allow: 'claude' }, { allow: [{ note: 'private' }] }, { allow: ['내가 쓴 글'] }, { allow: ['claude'], clear: true }]) await assert.rejects(content.seal('PUT', path, body), { code: 'not_sealed' }, JSON.stringify(body));
  await assert.rejects(content.seal('POST', path, { clear: true }), { code: 'not_sealed' });
  await assert.rejects(content.seal('PUT', path + '/extra', { clear: true }), { code: 'not_sealed' });
});

test('space consent strips effective room IDs and rejects ambiguous grant targets', async () => {
  const content = new Content({});
  const choice = { provider: 'codex', scope: 'game', spaceId: 31, version: 1, allowed: true };
  const path = '/api/me/ai-consents';
  assert.deepEqual(await content.seal('PUT', path, { ...choice, roomIds: [88], body: 'private' }), choice);
  await assert.rejects(content.seal('PUT', path, { ...choice, roomId: 88 }), { code: 'not_sealed' });
});

test('batch permission writes expose only grant fields and reject mixed targets and clear', async () => {
  const content = new Content({});
  const path = '/api/me/ai-consents';
  const changes = ['bot', 'game', 'workspace', 'service', 'context'].map(scope => ({
    scope, version: 1, provider: 'codex', roomId: 88, allowed: false,
  }));
  const extras = changes.map(g => ({ ...g, body: 'private', roomIds: [91] }));
  assert.deepEqual(await content.seal('PUT', path, { changes: extras }), { changes });
  const all = CHAT_PLATFORM_IDS.flatMap((provider) => changes.map((g) => ({ ...g, provider })));
  assert.deepEqual(await content.seal('PUT', path, { changes: all }), { changes: all });
  for (const body of [{ changes, clear: true }, { changes: [null] }, { changes: [] }, { changes: [...all, extras[0]] },
    { changes: [{ ...changes[0], spaceId: 55 }] }]) await assert.rejects(content.seal('PUT', path, body), { code: 'not_sealed' });
});

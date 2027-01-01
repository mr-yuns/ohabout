// 프로필 공개 스위치(회사 계정은 회사 안에서만 공개로, 그 밖은 비공개로 시작. 이메일은 회사 밖에 늘 비공개, 사진은 이름과 함께): 새는 곳 훑기, 공개와 비공개, 임시 이름, 찾기, 관리자 화면, 옛 앱의 저장, 옮기기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ALIAS_WORDS, nameKey, newAlias } from '../src/aliasNames.mjs';
import { aliasTaken, openDb } from '../src/db.js';
import { newSalt } from '../src/games/index.mjs';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket, PROTO_HEADER } from './support/client.js';
import { quoteOf } from './support/quotes.mjs';
import { sleep, until } from './support/until.mjs';

const PW = 'fixture-password';
const PUBLIC = new Set(['gmail.com', 'naver.com', 'daum.net', 'kakao.com']); // 회사가 아닌 메일
const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';
const SRC = fileURLToPath(new URL('../src/', import.meta.url));

async function start(t, options = {}) {
  const srv = createRoomServer({ allowedDomain: '', rateLimit: false, backupDir: '', requestLog: 'off', privateProfiles: true, serviceBots: true, svcConnectors: true, ...options });
  t.after(() => srv.close());
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const send = (method, path, body, token, headers = {}) => fetch(base + path, {
    method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined || body === null ? undefined : JSON.stringify(body),
  });
  const answers = []; // 앱이 받은 답 모두(쓰기의 답 포함): 새는 곳 훑기가 봐요
  const raw = async (...args) => { const res = await send(...args), text = await res.text(); answers.push({ token: args[3], where: `${args[0]} ${args[1]}`, text }); return { status: res.status, ...JSON.parse(text) }; };
  const app = appClient(raw, { approve: 'grant' });
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  const do_ = async (...args) => ok(await app(...args));
  const P = {};
  // 앱 관리자(첫 가입자)가 회사마다 첫 사람을 승인하고, 그 뒤의 사람은 그 회사 관리자가 승인해요
  const join_ = async (key, profile) => {
    const { user } = await do_('POST', '/api/signup', { password: PW, title: '', ...profile });
    const domain = profile.email.split('@')[1];
    const boss = Object.values(P).find((p) => p.boss && p.email.endsWith(`@${domain}`));
    if (user.status === 'pending') await (boss ? raw('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, boss.token) : raw('POST', `/api/admin/users/${user.id}`, { status: 'active', ...(PUBLIC.has(domain) ? {} : { orgAdmin: true }) }, P.root.token)).then(ok);
    const login = await do_('POST', '/api/login', { email: profile.email, password: PW });
    P[key] = { ...profile, id: user.id, token: login.token, boss: !boss && !!P.root && !PUBLIC.has(domain), first: login.user };
    return P[key];
  };
  const me = async (key) => (await raw('GET', '/api/me', undefined, P[key].token)).user;
  const patch = (key, body, headers) => raw('PATCH', '/api/me', body, P[key].token, headers);
  return { srv, db: srv.db, base, answers, send, raw, app, ok, do: do_, join: join_, P, me, patch };
}

// ---------- 새는 곳 훑기

const person = (key, domain) => ({ email: `qz${key}mail@${domain}`, name: `참이름${key}`, title: `참직함${key}` });
const secretsOf = (p) => [p.name, p.title, p.email.split('@')[0]];

/** 서버 소스에 적힌 GET 경로 모두(새 경로가 생기면 저절로 들어와요) */
function getRoutes() {
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.m?js$/.test(f.name) ? [join(dir, f.name)] : []));
  const found = files(SRC).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\bR\('GET', '([^']+)'/g)].map((m) => m[1].replaceAll('\\\\', '\\')));
  return [...new Set(found)].sort();
}

/**
 * 답·알림 속의 글을 그 글이 놓인 자리와 함께 훑어요. 줄의 spaceId·roomId(열쇠 줄은 kind·targetId)가 자리를 정하고, 없으면 바깥 줄의 자리를 이어받아요.
 * placeOf: 번호 → 'company'(회사 워크스페이스)·'outside'(회사 밖). 자리를 모르면 'free'(보는 사람과 회사로 이어진 사람만 진짜 값).
 */
function eachText(value, place, placeOf, visit) {
  if (typeof value === 'string') return visit(value, place);
  if (!value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) { for (const v of value) eachText(v, place, placeOf, visit); return undefined; }
  const at = (value.kind === 'dm' && 'free') || placeOf('room', value.roomId) || placeOf('space', value.spaceId) || (['space', 'room'].includes(value.kind) && placeOf(value.kind, value.targetId)) || place;
  // outName: 접속 알림이 이름 옆에 따로 싣는 회사 밖 이름(server.js presenceItem)이라 늘 회사 밖 자리예요
  for (const [key, v] of Object.entries(value)) eachText(v, key === 'outName' ? 'outside' : at, placeOf, visit);
  return undefined;
}

/** 답 속의 사람 줄(사진 번호가 실린 줄)마다. 본인 정보(realName 이 실림)는 빼요 */
function eachFace(value, visit) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value) && typeof value.name === 'string' && 'photoV' in value && !('realName' in value) && !('handle' in value)) visit(value);
  for (const v of Object.values(value)) eachFace(v, visit);
}

test('새는 곳 훑기: 회사 밖에서는 누구의 진짜 이름·직함·이메일·사진도, 회사 워크스페이스에서는 공개한 사람의 임시 이름과 비공개인 사람의 진짜 이름이 모든 GET 경로·소켓·푸시·메일에 한 번도 나오지 않아요', async (t) => {
  const pushed = [], mails = [];
  const sender = { platform: 'ios', send: async (m) => { pushed.push(m); return { status: 'ok' }; }, sendBadge: async () => ({ status: 'ok' }), close() {} };
  const f = await start(t, { push: { ios: sender }, pushDeferMs: 20, mailer: { send: async (m) => mails.push(m) }, signupCode: false, accountRecoveryEnabled: true });
  const { P } = f;
  await f.join('root', person('root', 'operator.example.com'));
  await f.join('boss', person('boss', 'alpha.example.com'));
  for (const k of ['kim', 'vin', 'mob']) await f.join(k, person(k, 'alpha.example.com'));
  await f.join('ext', person('ext', 'qzhidden.example.net'));
  for (const k of Object.keys(P)) f.ok(await f.patch(k, { photo: PHOTO }));
  await f.app.syncAll();
  const watch = async (key) => { const s = await openSocket(WebSocket, f.base, P[key].token); t.after(() => s.close()); return s; };
  const socks = { vin: await watch('vin'), ext: await watch('ext'), kim: await watch('kim') };
  const DEVICE = { mob: 'a'.repeat(64), vin: 'b'.repeat(64) };
  for (const [k, token] of Object.entries(DEVICE)) {
    const phone = (await f.do('POST', '/api/login', { email: P[k].email, password: PW, client: 'mobile', device: '폰' })).token;
    f.ok(await f.raw('POST', '/api/me/push', { platform: 'ios', token }, phone));
  }

  const ids = { rooms: new Set(), messages: new Set(), spaces: new Set(), bots: new Set(), tasks: new Set() };
  const say = async (room, key, body) => { const m = (await f.do('POST', `/api/rooms/${room}/messages`, { kind: 'chat', ...body }, P[key].token)).messages.at(-1); ids.messages.add(m.id); return m; };
  const def = f.db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  const makeSpace = async (name, more, keys) => {
    const team = (await f.do('POST', '/api/spaces', { name, ...more }, P.boss.token)).space;
    ids.spaces.add(team.id);
    for (const k of keys) f.ok(await f.app('POST', `/api/spaces/${team.id}/members`, { userId: P[k].id }, P.boss.token));
    await f.app.syncAll();
    return team;
  };
  // 자리: 사람이 속한 워크스페이스로 나눠요. 회사 자리는 회사 워크스페이스와 그 아래의 여러 회사 프로젝트예요
  const company = new Set(), spaceOfRoom = new Map();
  const placeOf = (kind, id) => {
    if (!Number.isSafeInteger(id)) return '';
    if (kind === 'room' && !spaceOfRoom.has(id)) { const r = f.db.prepare('SELECT kind, space_id FROM rooms WHERE id = ?').get(id); spaceOfRoom.set(id, r?.kind === 'dm' ? 'dm' : r?.space_id); }
    if (kind === 'room' && spaceOfRoom.get(id) === 'dm') return 'free'; // 1:1 대화는 놓인 곳이 아니라 두 사람의 사이로 정해요
    const space = kind === 'room' ? spaceOfRoom.get(id) : id;
    return !space ? '' : company.has(space) ? 'company' : 'outside';
  };
  // kim 과 ext 가 이름이 나갈 만한 일을 한 바퀴 해요. spaceId: 채널을 만들 워크스페이스, pubId: 공개 채널을 만들 워크스페이스
  const round = async (n, spaceId, pubId) => {
    const invite = ['vin', 'mob', 'ext', 'boss', 'root'].map((k) => ({ userId: P[k].id }));
    const room = (await f.do('POST', '/api/rooms', { title: `채널 ${n}`, spaceId, visibility: 'private', ai: 'claude', invite }, P.kim.token)).room.id;
    const pub = (await f.do('POST', '/api/rooms', { title: `공개 ${n}`, visibility: 'public', kind: 'discussion', spaceId: pubId }, P.kim.token)).room.id;
    const flow = (await f.do('POST', '/api/rooms', { title: `단계 ${n}`, spaceId, kind: 'feature', visibility: 'private', role: 'Lead', invite: invite.map((x) => ({ ...x, role: 'Lead' })), stages: [{ label: '확인', roles: ['Lead'], assignment: { ownerId: P.kim.id } }, { label: '만들기' }, { label: '내보내기' }] }, P.kim.token)).room;
    for (const id of [room, pub, flow.id]) ids.rooms.add(id);
    await f.app.syncAll();
    for (const k of ['vin', 'ext']) {
      const dm = (await f.do('POST', '/api/dm', { userId: P[k].id }, P.kim.token)).room.id;
      ids.rooms.add(dm);
      await f.app.syncAll();
      await say(dm, 'kim', { body: '둘만의 글' });
    }
    const R = `/api/rooms/${room}`;
    f.ok(await f.app('PUT', '/api/me/bot', { alias: `도우미${n}` }, P.kim.token));
    f.ok(await f.app('PATCH', '/api/me', { statusText: `자리 비움 ${n}` }, P.kim.token));
    const first = await say(room, 'kim', { body: '모두에게', mentions: [P.vin.id, P.mob.id], clientId: `client-${n}-0001` });
    const mine = await say(room, 'vin', { body: '내 글' });
    await say(room, 'kim', { body: '댓글', threadId: mine.id, mentions: [P.vin.id] });
    await say(room, 'vin', { body: '내 댓글', threadId: first.id });
    await say(room, 'ext', { body: '바깥 사람의 댓글', threadId: first.id });
    await say(room, 'kim', { body: '봇의 글', asAi: true });
    for (const m of [first, mine]) {
      f.ok(await f.app('POST', `${R}/messages/${m.id}/reactions`, { emoji: '✅' }, P.kim.token));
      f.ok(await f.app('POST', `${R}/messages/${m.id}/pin`, { on: true }, P.kim.token));
    }
    const poll = await say(room, 'kim', { body: '', poll: { question: '점심', options: ['국밥', '피자'] } });
    for (const k of ['kim', 'ext']) f.ok(await f.app('POST', `${R}/messages/${poll.id}/poll`, { choices: [0] }, P[k].token));
    const ask = await say(room, 'vin', { kind: 'question', body: '정해 주세요', targetUserIds: [P.kim.id, P.ext.id], meta: { needsDecision: true } });
    const asked = await say(room, 'kim', { kind: 'question', body: '승인해 주세요', targetUserId: P.vin.id, meta: { needsDecision: true } });
    await say(room, 'kim', { kind: 'question', body: '언제 되나요', targetUserId: P.vin.id });
    await say(room, 'vin', { body: '이렇게 했어요', threadId: asked.id }); // 판정을 기다리는 답
    const request = await say(room, 'kim', { body: '이렇게 할게요', threadId: ask.id });
    assert.equal(request.kind, 'decision_request');
    f.ok(await f.app('POST', `${R}/decisions`, { requestId: request.id, outcome: 'approve' }, P.kim.token));
    f.ok(await f.app('POST', `${R}/artifacts`, { kind: '문서', title: 'Plan.md', status: 'confirmed' }, P.kim.token));
    const game = await say(room, 'kim', { body: '', game: { type: 'omok', title: '한 판', config: {} } });
    f.ok(await f.app('POST', `${R}/games/${game.id}/join`, { salt: newSalt() }, P.ext.token));
    // 단계: 할 일, 담당 넘기기, 단계 넘기기
    const items = [{ stageId: flow.stages[0].id, title: '내 일', ownerId: P.kim.id }, { stageId: flow.stages[1].id, title: '다음 일' }];
    for (const task of (await f.do('POST', `/api/rooms/${flow.id}/tasks`, { items }, P.kim.token)).tasks) ids.tasks.add(task.id);
    const now = async () => (await f.do('GET', `/api/rooms/${flow.id}`, undefined, P.kim.token)).room;
    let at = await now();
    f.ok(await f.app('POST', `/api/rooms/${flow.id}/stage/assignment`, { action: 'nominate', targetId: P.ext.id, stageId: at.stage, stageSeq: at.stageSeq, revision: at.stages[0].assignment?.revision ?? 0 }, P.kim.token));
    at = await now();
    f.ok(await f.app('POST', `/api/rooms/${flow.id}/stage/assignment`, { action: 'fresh', stageId: at.stage, stageSeq: at.stageSeq, revision: at.stages[0].assignment.revision }, P.ext.token));
    f.ok(await f.app('POST', `/api/rooms/${flow.id}/stage/advance`, { from: flow.stages[0].id, force: true }, P.kim.token));
    // 서비스 봇: 만들어 채널에 넣었다 빼요(안내 줄에 주인 이름)
    const bot = (await f.do('POST', '/api/svc-bots', { name: `알림이${n}`, handle: `notice-${n}`, hostDevice: 'mac-kim' }, P.kim.token)).bot.id;
    ids.bots.add(bot);
    f.ok(await f.app('PUT', `${R}/svc-bots/mine`, { botId: bot }, P.kim.token));
    f.ok(await f.app('PUT', `/api/rooms/${flow.id}/svc-bots/mine`, { botId: bot }, P.kim.token));
    f.ok(await f.app('DELETE', `/api/rooms/${flow.id}/svc-bots/${bot}`, undefined, P.kim.token));
    // 보는 사람의 서비스 봇을 이름이 비공개인 사람이 불러요(주인만 보는 실행 기록에도 이름이 없어야 해요)
    const own = (await f.do('POST', '/api/svc-bots', { name: `내봇${n}`, handle: `mine-${n}`, hostDevice: 'mac-vin', whoCanAsk: 'room' }, P.vin.token)).bot.id;
    ids.bots.add(own);
    f.ok(await f.app('PUT', `${R}/svc-bots/mine`, { botId: own }, P.vin.token));
    for (const k of ['kim', 'ext']) await say(room, k, { body: '봇에게', meta: { svcMentions: [own] } });
    // 내보낸 사람에게 남는 안내 줄(member_removed by), 초대 링크, 입력 중
    f.ok(await f.app('DELETE', `/api/rooms/${flow.id}/members/${P.vin.id}`, undefined, P.kim.token));
    for (const k of ['mob', 'ext']) f.ok(await f.app('POST', `${R}/invite-links`, { email: P[k].email }, P.kim.token).then((r) => (r.error?.code === 'already_member' ? { status: 200 } : r)));
    f.ok(await f.app('POST', `/api/rooms/${pub}/invite-links`, { email: P.mob.email }, P.kim.token));
    for (const k of ['vin', 'ext']) socks[k].send(JSON.stringify({ type: 'view', roomId: room }));
    socks.kim.send(JSON.stringify({ type: 'presence', away: n % 2 === 0 }));
    await sleep(60);
    for (const more of [{ type: 'typing' }, { type: 'ai_status', status: 'online' }, { type: 'ai_progress', label: '읽는 중', active: true }]) socks.kim.send(JSON.stringify({ roomId: room, ...more }));
    f.ok(await f.app('PUT', '/api/me/ai-consents', { provider: 'claude', scope: 'game', roomId: room, version: 1, allowed: true }, P.kim.token));
    f.ok(await f.raw('POST', '/api/reports', { clientId: randomUUID(), kind: 'user', targetUserId: P.kim.id, reason: 'spam', note: '', consent: true, consentVersion: 1 }, P.vin.token));
    f.ok(await f.raw('POST', '/api/me/bookmarks', { items: [{ roomId: room, messageId: first.id, on: true, ago: 0 }] }, P.vin.token));
    await sleep(150);
    return { room, first };
  };

  // 보는 사람에게 그 자리에서 나오면 안 되는 글
  const outsideOf = (k) => secretsOf(P[k]).concat(k === 'ext' ? ['qzhidden'] : []);
  const domainOf = (k) => P[k].email.split('@')[1];
  const alias = {}, related = (a, b) => domainOf(a) === domainOf(b) || (company.size > 0 && [a, b].every((k) => k !== 'root'));
  const aliasesOf = (k) => f.db.prepare('SELECT alias FROM users WHERE id = ?').get(P[k].id).alias;
  const refresh = () => { for (const k of Object.keys(P)) alias[k] = aliasesOf(k); };
  const forbidden = (viewer, place) => Object.keys(P).flatMap((k) => {
    if (k === viewer) return place === 'company' && !closed.has(k) ? [alias[k]] : [];
    if (closed.has(k) || place === 'outside' || (place === 'free' && !related(viewer, k))) return outsideOf(k);
    return [alias[k]];
  });
  const closed = new Set(); // 프로필을 비공개로 둔 사람
  const found = { company: 0, outside: 0, free: 0, photo: 0 };
  const clean = (json, viewer, where, start_ = 'free') => {
    const lists = { company: forbidden(viewer, 'company'), outside: forbidden(viewer, 'outside'), free: forbidden(viewer, 'free') };
    const value = typeof json === 'string' ? JSON.parse(json) : json;
    eachFace(value, (row) => {
      const hidden = row.name === Object.values(alias).find((a) => a === row.name);
      if (hidden) assert.ok(!row.photoV && row.masked, `${viewer} 에게 ${where} 의 임시 이름 옆에 사진: ${JSON.stringify(row).slice(0, 200)}`);
      else if (row.photoV) found.photo += 1;
    });
    eachText(value, start_, placeOf, (text, place) => {
      if (place === 'company' && text === P.kim.name) found.company += 1;
      if (text === alias.kim) found[place] += 1;
      for (const w of lists[place]) assert.ok(!text.includes(w), `${viewer} 에게 ${where} 의 ${place} 자리에서 ${w}: ${text.slice(0, 200)}`);
    });
  };
  // 경로의 자리: 방·공간 번호가 적힌 경로와 spaceId 를 준 경로
  const placeOfPath = (path) => {
    const [, kind, id] = /^\/api\/(room|space)s\/(\d+)/.exec(path) || [], given = /[?&]spaceId=(\d+)/.exec(path);
    if (path.startsWith(`/api/spaces/${project.id}/candidates`)) return 'free'; // 여러 회사 프로젝트의 후보는 아직 그 자리에 없는 사람들
    if (/^\/api\/online(\?members=1)?$/.test(path)) return 'outside'; // 공간을 주지 않으면 시작 워크스페이스(전체 워크스페이스)
    return (given && placeOf('space', Number(given[1]))) || (kind && placeOf(kind, Number(id))) || 'free';
  };
  const live = () => {
    refresh();
    for (const k of ['vin', 'ext']) for (const e of socks[k].events) clean(e, k, `소켓 ${e.type}/${e.event || ''}`);
    for (const p of pushed) for (const [k, token] of Object.entries(DEVICE)) if (p.token === token) clean(p, k, '푸시', placeOf('room', Number(/"roomId":"?(\d+)/.exec(JSON.stringify(p))?.[1])) || placeOf('space', Number(/"spaceId":"?(\d+)/.exec(JSON.stringify(p))?.[1])) || 'free');
    // 알림에 맡길 때의 답: 만든 방·공간의 자리는 답 안의 번호로 알아요
    for (const a of f.answers) for (const k of ['vin', 'mob', 'ext']) if (a.token === P[k].token) clean(a.text, k, `${a.where} 의 답`, placeOfPath(a.where.split(' ')[1]));
  };
  const forget = () => { for (const s of Object.values(socks)) s.events.length = 0; pushed.length = 0; f.answers.length = 0; };
  let project = { id: 0 };
  const outTeam = await makeSpace('여러 회사 팀', { project: true, parentId: def }, ['kim', 'vin', 'mob', 'ext']);
  await round(1, def, outTeam.id);
  live();
  for (const event of ['typing', 'ai.progress', 'message.created']) assert.ok(socks.vin.events.some((e) => e.event === event), `${event} 알림도 훑었어요`);
  assert.ok(pushed.some((p) => p.token === DEVICE.mob), '폰 알림도 훑었어요');

  // 비공개로 바꿨다 다시 공개해도(옛 앱의 칸별 스위치로 모두 켜도) 회사 밖에서는 그대로 임시 이름이에요
  for (const k of ['kim', 'ext']) { f.ok(await f.patch(k, { open: false })); closed.add(k); }
  await sleep(150);
  forget();
  const { room, first } = await round(2, def, outTeam.id);
  live();
  for (const k of ['kim', 'ext']) { f.ok(await f.patch(k, { open: true })); closed.delete(k); f.ok(await f.patch(k, { shows: { name: true, title: true, email: true } })); }
  await sleep(150);
  forget();
  await round(3, def, outTeam.id);
  f.ok(await f.raw('POST', '/api/password/recovery/start', { email: P.vin.email }));
  await until(() => mails.length > 0, '메일');
  live();
  for (const m of mails) clean(JSON.stringify({ ...m, to: '' }), 'vin', '메일');

  // 같은 사람들이 회사 워크스페이스(그 아래의 여러 회사 프로젝트, ext 는 손님)에서 같은 일을 해요: 여기서는 공개한 사람의 진짜 이름
  forget();
  const home = await makeSpace('우리 회사', {}, ['kim', 'vin', 'mob']);
  project = f.ok(await f.app('POST', '/api/spaces', { name: '함께 하는 일', project: true, parentId: home.id }, P.boss.token)).space;
  for (const id of [home.id, project.id]) { company.add(id); ids.spaces.add(id); }
  for (const k of ['kim', 'vin', 'mob', 'ext']) f.ok(await f.app('POST', `/api/spaces/${project.id}/members`, { userId: P[k].id }, P.boss.token));
  await f.app.syncAll();
  f.ok(await f.patch('mob', { open: false })); // 회사 안에서도 비공개로 둔 사람
  closed.add('mob');
  forget();
  const inside = await round(4, project.id, project.id);
  live();
  assert.ok(pushed.some((p) => p.token === DEVICE.mob && JSON.stringify(p).includes(P.kim.name)), '회사 채널의 푸시에는 진짜 이름');
  assert.ok(socks.ext.events.some((e) => e.type === 'notify' && e.from === P.kim.name), '회사 채널의 알림에는 진짜 이름');

  // 모든 GET 경로를 보통 구성원 셋(같은 회사, 다른 회사, 방에서 내보내진 사람)과 관리자(관리 화면 밖)의 토큰으로
  const users = Object.values(P).map((p) => p.id);
  const all = (set) => [...set];
  const parts = Object.values(P).flatMap((p) => [p.name, p.title, p.email.split('@')[0], p.email.split('@')[1], p.email]);
  const QUERY = {
    '/api/users': (sp) => [...sp, ...parts.map((x) => `?q=${encodeURIComponent(x)}&limit=100`)],
    '/api/online': (sp) => [...sp, ...sp.map((s) => `${s || '?all=1'}&members=1`), ...users.map((id) => `?userId=${id}`)],
    '/api/spaces/(\\d+)/candidates': () => ['?q=', ...parts.map((x) => `?q=${encodeURIComponent(x)}`)],
    '/api/keys': () => ['', '?people=0', '?only=self'],
    '/api/keys/people': () => ['', '?since=0', '?limit=100'],
    '/api/keys/users': () => [`?ids=${users.join(',')}`],
    '/api/spaces/(\\d+)/keys/members': () => ['', '?evidence=1'],
    '/api/rooms/(\\d+)/keys/members': () => ['', '?evidence=1'],
    '/api/rooms/(\\d+)': () => ['', '?after=0', '?limit=50'],
    '/api/rooms/(\\d+)/replies': () => all(ids.messages).map((id) => `?roots=${id}`),
    '/api/rooms/(\\d+)/quote-originals': () => [`?ids=${all(ids.messages).slice(0, 20).join(',')}`],
    '/api/rooms/(\\d+)/question-activity': () => all(ids.messages).map((id) => `?ids=${id}`),
    '/api/rooms/(\\d+)/ai-consents': () => ['', '?provider=claude'],
  };
  const spaces = f.db.prepare('SELECT id FROM spaces').all().map((s) => s.id);
  refresh();
  const items = f.db.prepare('SELECT id FROM messages').all().map((m) => m.id);
  const NUMBERS = [[/^\/api\/rooms/, all(ids.rooms)], [/^\/api\/spaces/, spaces], [/^\/api\/users/, users], [/^\/api\/svc-bots/, all(ids.bots)], [/./, [1, 2, 3]]];
  const TEXTS = ['client-1-0001', 'client-3-0001'];
  const inner = (route) => (/tasks\/\(/.test(route) ? all(ids.tasks) : items.filter((id) => ids.messages.has(id)));
  // 글·할 일 번호는 그 방의 것만(방마다 모든 번호를 물으면 거의 모두 같은 404 예요)
  const roomOf = new Map(['messages', 'tasks'].map((table) => [table, new Map(f.db.prepare(`SELECT id, room_id FROM ${table}`).all().map((m) => [m.id, m.room_id]))]));
  const inRoom = (path, table, list) => { const id = Number(/^\/api\/rooms\/(\d+)/.exec(path)?.[1]); return id ? list.filter((x) => roomOf.get(table).get(x) === id) : list; };
  const fill = (route) => {
    const holes = route.match(/\((?:\\.|\[[^\]]*\]|[^)[\\])*\)/g) || [];
    let paths = [route];
    holes.forEach((hole, i) => {
      const values = !hole.includes('\\d') || hole.includes('[') ? TEXTS : i === 0 ? NUMBERS.find(([re]) => re.test(route))[1] : inner(route);
      paths = paths.flatMap((p) => (i === 1 && !TEXTS.includes(values[0]) ? inRoom(p, /tasks/.test(route) ? 'tasks' : 'messages', values) : values).map((v) => p.replace(hole, () => String(v))));
    });
    return paths;
  };
  const routes = getRoutes();
  const answered = new Set();
  let asked = 0;
  // 본인이 적은 값을 보는 관리 화면: 사용자 관리·회사 관리·감사 기록·신고 관리·의견
  const ADMIN = /^\/api\/(admin\/|org(\/|$)|feedback)/;
  const sweep = async (viewer) => {
    for (const route of routes) {
      if (['root', 'boss'].includes(viewer) && ADMIN.test(route)) continue;
      const mine = viewer === 'root' ? [def] : spaces;
      const queries = QUERY[route]?.(['', ...mine.map((id) => `?spaceId=${id}`)]) || [''];
      for (const path of fill(route)) for (const q of queries) {
        const asks = /^\?(roots|ids)=(\d+)$/.exec(q);
        if (asks && !inRoom(path, 'messages', [Number(asks[2])]).length) continue;
        const res = await f.send('GET', path + q, undefined, P[viewer].token, { 'accept-language': 'ko' });
        const text = await res.text();
        asked += 1;
        if (res.status === 200) answered.add(route);
        clean(text, viewer, `GET ${path}${q}`, placeOfPath(path + q));
      }
    }
  };
  for (const viewer of ['vin', 'mob', 'ext', 'boss', 'root']) await sweep(viewer);
  // 답을 받지 못한 경로는 까닭을 아는 것뿐이어야 해요(새 경로가 훑이지 않은 채 지나가지 않게)
  const silent = routes.filter((r) => !answered.has(r));
  t.diagnostic(`GET 경로 ${routes.length}개(200 으로 답한 것 ${answered.size}개), 요청 ${asked}번. 200 이 아니었던 경로: ${silent.join(' ')}`);
  const KNOWN_SILENT = [
    /^\/api\/admin\/|^\/api\/feedback$/, // 앱 관리자만(본인이 적은 값을 보는 화면)
    /^\/api\/me\/sealed\//, // 내가 잠가 둔 값 하나
    /\/games\/\(\\d\+\)\/job$|\/tasks\/\(\\d\+\)\/wait\//, // 심판의 기기, 할 일을 맡은 기기만
    /^\/api\/svc-connect\/|^\/api\/svc-bots\/\(\\d\+\)\/(github|gitlab|google|jira|slack|connectors)$/, // 바깥 서비스를 연결한 서버만
  ];
  assert.deepEqual(silent.filter((r) => !KNOWN_SILENT.some((re) => re.test(r))), []);
  assert.ok(asked > 1000);
  assert.ok(found.company > 500 && found.outside > 500, `두 자리의 이름을 모두 봤어요 ${JSON.stringify(found)}`);
  assert.ok(found.photo > 100, `회사 자리에서는 사진도 봤어요 ${found.photo}`);

  // 같은 방에서 이름을 보는 자리는 비어 있지 않고 임시 이름이에요(빈 답만 훑은 것이 아님)
  const kim = await f.me('kim');
  const seen = await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token);
  assert.equal(seen.messages.find((m) => m.id === first.id).authorName, kim.alias);
  const note = (await f.raw('GET', `/api/rooms/${room}?limit=50`, undefined, P.vin.token)).messages.find((m) => m.meta?.event === 'service_bot');
  assert.equal(note.meta.owner.name, kim.alias);
  // 회사 채널에서는 같은 사람이 진짜 이름이에요
  const at = await f.raw('GET', `/api/rooms/${inside.room}?limit=50`, undefined, P.ext.token);
  assert.equal(at.messages.find((m) => m.id === inside.first.id).authorName, P.kim.name);
  assert.equal(at.messages.find((m) => m.meta?.event === 'service_bot').meta.owner.name, P.kim.name);
});

// ---------- 공개와 비공개, 임시 이름

const seenBy = async (f, viewer, key) => (await f.raw('GET', `/api/users?q=&limit=100&spaceId=${f.space}`, undefined, f.P[viewer].token)).users.find((u) => u.id === f.P[key].id);
/** 공개 메일(gmail) 계정 pub 을 더한 duo: 공개하면 어디서나 보이는 사람 */
async function withPub(t) { const f = await duo(t); await f.join('pub', person('pub', 'gmail.com')); return f; }
async function duo(t, options) {
  const f = await start(t, options);
  await f.join('root', person('root', 'operator.example.com'));
  await f.join('boss', person('boss', 'alpha.example.com'));
  for (const k of ['kim', 'vin']) await f.join(k, person(k, 'alpha.example.com'));
  f.space = f.db.prepare('SELECT id FROM spaces WHERE is_default = 1').get().id;
  return f;
}

test('회사 계정은 회사 안에서만 공개로 시작하고, 스위치 하나로 이름·직함·이메일·사진이 함께 바뀌어요. 회사 밖에서는 켜도 늘 임시 이름이에요', async (t) => {
  const f = await places(t);
  const { P } = f;
  f.ok(await f.patch('kim', { photo: PHOTO }));
  const mine = await f.me('kim');
  assert.deepEqual([mine.open, mine.companyAccount, mine.realName, mine.realTitle, mine.email, mine.title, mine.name], [true, true, ...f.real('kim').slice(0, 2), P.kim.email, '', mine.alias]);
  assert.ok(mine.photoV > 0 && !mine.masked, '본인에게는 늘 내 사진');
  assert.equal(mine.outName, mine.alias);
  assert.match(mine.alias, /^\S+(?: \S+)+$/);
  assert.equal(mine.features.profileSwitch, true);
  const inside = await f.channel(f.project, ['vin', 'pub']), outside = await f.channel(f.outTeam, ['vin', 'pub']);
  const member = async (room, viewer) => (await f.raw('GET', `/api/rooms/${room}`, undefined, P[viewer].token)).members.find((m) => m.userId === P.kim.id);
  const photo = async (viewer) => (await f.raw('GET', `/api/users/${P.kim.id}/photo`, undefined, P[viewer].token)).photo;
  await f.join('far', person('far', 'gamma.example.com'));
  const socket = await f.watch('vin');
  const hidden = [mine.alias, '', '', 0, true, undefined];
  const shape = (m) => [m.name, m.title, m.email, m.photoV && 1, m.masked, m.outName];
  for (const open of [true, false, true]) {
    socket.events.length = 0;
    const before = (await f.me('kim')).faceV, was = (await f.me('kim')).open;
    const out = f.ok(await f.patch('kim', { open })).user;
    assert.deepEqual([out.open, out.realName, out.realTitle, out.alias, out.photoV], [open, P.kim.name, P.kim.title, mine.alias, mine.photoV], '적은 값·임시 이름·사진은 그대로');
    assert.deepEqual(shape(await member(inside, 'vin')), open ? [...f.real('kim'), 1, undefined, mine.alias] : hidden, `회사 안 ${open}`);
    assert.deepEqual(shape(await member(inside, 'pub')), open ? [...f.real('kim'), 1, undefined, mine.alias] : hidden, `회사 안 손님 ${open}`);
    for (const viewer of ['vin', 'pub']) assert.deepEqual(shape(await member(outside, viewer)), hidden, `회사 밖 ${viewer} ${open}`);
    assert.deepEqual([await photo('kim'), await photo('vin'), await photo('far')], [PHOTO, open ? PHOTO : '', ''], `사진 ${open}`);
    if (open === was) continue;
    assert.ok(out.faceV > before, '얼굴 번호가 올라 기억해 둔 사진을 바꿔요');
    const told = await until(() => socket.events.find((e) => e.roomId === inside && e.event === 'member.changed'), `알림 ${open}`);
    assert.equal(told.data.member.name, open ? P.kim.name : mine.alias);
  }
  for (const open of ['yes', 1, null, {}]) assert.equal((await f.patch('kim', { open })).error?.code, 'bad_setting', JSON.stringify(open));
  assert.equal((await f.patch('kim', { newAlias: 'x' })).error.code, 'bad_setting');
});

test('공개 메일의 계정은 비공개로 시작하고, 공개하면 어디서나 이름·직함·사진이 보여요. 이메일은 회사 워크스페이스 안에서만 보여요', async (t) => {
  const f = await places(t);
  const { P } = f;
  f.ok(await f.patch('pub', { photo: PHOTO }));
  const mine = await f.me('pub');
  assert.deepEqual([mine.open, mine.companyAccount, mine.name], [false, false, mine.alias]);
  const seen = async (spaceId, viewer) => { const u = (await f.raw('GET', `/api/users?q=&limit=100&spaceId=${spaceId}`, undefined, P[viewer].token)).users.find((x) => x.id === P.pub.id); return [u.name, u.title, u.email, u.photoV && 1]; };
  const hidden = [mine.alias, '', '', 0];
  assert.deepEqual([await seen(f.project, 'kim'), await seen(f.outTeam, 'kim'), await seen(f.space, 'root')], [hidden, hidden, hidden], '회사 워크스페이스의 손님이어도');
  const out = f.ok(await f.patch('pub', { open: true })).user;
  assert.deepEqual([out.name, out.title, out.outName], [P.pub.name, P.pub.title, undefined]);
  const open = [P.pub.name, P.pub.title, '', 1];
  assert.deepEqual([await seen(f.project, 'kim'), await seen(f.outTeam, 'kim'), await seen(f.space, 'root')], [[P.pub.name, P.pub.title, P.pub.email, 1], open, open]);
});

test('옛 앱의 칸별 스위치: 공개 메일의 계정은 이름 스위치만 프로필 스위치로 받고, 회사 계정은 받지 않아요', async (t) => {
  const f = await places(t);
  const state = async (k) => { const u = await f.me(k); return [u.open, u.shows]; };
  const shows = (on) => ({ name: on, title: on, email: false });
  assert.deepEqual(f.ok(await f.patch('pub', { shows: { title: true, email: true } })).user.open, false, '이메일·직함만 켰을 때 이름까지 공개되지 않아요');
  f.ok(await f.patch('pub', { shows: { name: true } }));
  assert.deepEqual(await state('pub'), [true, shows(true)]);
  f.ok(await f.patch('pub', { shows: { name: false } }));
  assert.deepEqual(await state('pub'), [false, shows(false)]);
  for (const on of [true, false]) { f.ok(await f.patch('kim', { shows: { name: on, title: on, email: on } })); assert.deepEqual(await state('kim'), [true, shows(false)]); }
  for (const bad of [{ phone: true }, { name: 'yes' }, [], null, 'all']) assert.equal((await f.patch('kim', { shows: bad })).error?.code, 'bad_setting', JSON.stringify(bad));
});

test('임시 이름 다시 뽑기: 새 이름이 바로 보이고, 이름을 공개한 동안에는 보이는 이름이 그대로예요. 언어는 그 요청의 언어예요', async (t) => {
  const f = await withPub(t);
  const before = await f.me('pub');
  const one = f.ok(await f.patch('pub', { newAlias: true })).user;
  assert.notEqual(one.alias, before.alias);
  assert.equal(one.name, one.alias);
  assert.equal((await seenBy(f, 'vin', 'pub')).name, one.alias);
  assert.equal(one.realName, f.P.pub.name);
  f.ok(await f.patch('pub', { open: true }));
  const two = f.ok(await f.patch('pub', { newAlias: true }, { 'accept-language': 'en', 'content-language': 'en' })).user;
  assert.equal(two.name, f.P.pub.name);
  assert.notEqual(two.alias, one.alias);
});

test('앱의 언어로 뽑아요: 한국어와 영어, 없는 언어는 영어', () => {
  const none = () => false;
  assert.match(newAlias('ko', none), /^[가-힣]+(?: [가-힣]+)+$/);
  assert.match(newAlias('en', none), /^[A-Z][a-z]+(?: [A-Z][a-z]+)+$/);
  assert.match(newAlias('fr', none), /^[A-Z][a-z]+(?: [A-Z][a-z]+)+$/);
  for (const [lang, { traits, animals }] of Object.entries(ALIAS_WORDS)) {
    assert.ok(traits.length >= 35 && animals.length >= 55, lang);
    for (const list of [traits, animals]) assert.equal(new Set(list.map(nameKey)).size, list.length, `${lang} 에 겹친 낱말이 없음`);
  }
});

test('겹침: 이미 쓰는 이름·임시 이름·봇 별칭은 다시 뽑고, 남은 것이 없으면 끝에 숫자를 붙여요', async (t) => {
  const f = await duo(t);
  const taken = aliasTaken(f.db);
  const kim = await f.me('kim');
  f.ok(await f.app('PUT', '/api/me/bot', { alias: '졸린 도우미' }, f.P.kim.token));
  f.ok(await f.patch('vin', { name: '졸린 수달' }));
  assert.deepEqual([kim.alias, '졸린 도우미', '졸린수달', '없는 이름'].map((n) => !!taken(nameKey(n))), [true, true, true, false], '비공개인 사람이 적은 이름도 피함');
  const first = () => 0;
  const { traits: [a], animals: [b] } = ALIAS_WORDS.ko;
  assert.equal(newAlias('ko', () => false, first), `${a} ${b}`);
  const used = new Set([nameKey(`${a} ${b}`), nameKey(`${a} ${b} 2`)]);
  assert.equal(newAlias('ko', (k) => used.has(k), first), `${a} ${b} 3`);
});

test('겹침: 이름을 공개한 사이 다른 사람이나 봇이 내 임시 이름을 쓰기 시작했으면, 다시 비공개로 할 때 새로 뽑아요', async (t) => {
  const f = await withPub(t);
  const { alias } = await f.me('pub');
  f.ok(await f.patch('pub', { open: true }));
  assert.equal(f.ok(await f.patch('pub', { open: false })).user.name, alias, '겹치지 않으면 그대로');
  f.ok(await f.patch('pub', { open: true }));
  f.ok(await f.patch('vin', { name: alias, open: true }));
  const { user } = f.ok(await f.patch('pub', { open: false }));
  assert.notEqual(user.name, alias);
  assert.equal(user.name, user.alias);
});

test('찾기: 공개한 사람이어도 회사 밖에서는 이메일의 일부로 나오지 않고, 주소 전체로 찾아도 이메일은 비어 있어요', async (t) => {
  const f = await withPub(t);
  const { P } = f;
  f.ok(await f.patch('pub', { open: true }));
  const find = async (q) => (await f.raw('GET', `/api/users?q=${encodeURIComponent(q)}&limit=100&spaceId=${f.space}`, undefined, P.vin.token)).users.filter((u) => u.id === P.pub.id);
  assert.deepEqual([await find(P.pub.email.slice(1)), await find('gmail')], [[], []]);
  for (const q of [P.pub.name, P.pub.email]) assert.deepEqual([(await find(q))[0].name, (await find(q))[0].email], [P.pub.name, ''], q);
});

test('찾기: 회사 밖(전체 워크스페이스)에서는 비공개 이메일의 일부로 나오지 않고, 주소 전체를 정확히 쳤을 때만 이메일 없이 나와요. 회사 워크스페이스와 같은 회사 사람 찾기에서는 진짜 값으로 찾아요', async (t) => {
  const f = await duo(t);
  const { P } = f;
  const find = async (q, more = '') => (await f.raw('GET', `/api/users?q=${encodeURIComponent(q)}&limit=100${more}`, undefined, P.vin.token)).users;
  const alias = (await f.me('kim')).alias;
  const out = `&spaceId=${f.space}`, real = [P.kim.name, P.kim.email, P.kim.title];
  for (const q of [P.kim.email.slice(0, -1), P.kim.email.split('@')[0], P.kim.name, P.kim.title]) assert.ok(!(await find(q, out)).some((u) => u.id === P.kim.id), q);
  const hit = (await find(P.kim.email.toUpperCase(), out)).find((u) => u.id === P.kim.id);
  assert.deepEqual([hit?.name, hit?.email, hit?.title], [alias, '', '']);
  assert.ok((await find(alias, out)).some((u) => u.id === P.kim.id), '보이는 이름으로는 찾음');
  // 워크스페이스를 주지 않으면 같은 회사 사람: 진짜 값으로 찾고, 임시 이름으로는 찾지 않아요
  const row = (u) => u && [u.name, u.email, u.title];
  for (const q of [P.kim.name, P.kim.title, 'qzkim', P.kim.email]) assert.deepEqual(row((await find(q)).find((u) => u.id === P.kim.id)), real, q);
  assert.deepEqual(await find(alias), []);
  // 회사 워크스페이스에 넣을 사람(모두 그 회사 사람)과 그 구성원 찾기도 진짜 값
  const team = (await f.do('POST', '/api/spaces', { name: '팀' }, P.boss.token)).space.id;
  const candidates = async (q) => (await f.raw('GET', `/api/spaces/${team}/candidates?q=${encodeURIComponent(q)}`, undefined, P.boss.token)).users;
  for (const q of ['qzkim', P.kim.name, P.kim.email]) assert.deepEqual(row((await candidates(q)).find((u) => u.id === P.kim.id)), real, q);
  assert.deepEqual(await candidates(alias), []);
  for (const k of ['kim', 'vin']) f.ok(await f.app('POST', `/api/spaces/${team}/members`, { userId: P[k].id }, P.boss.token));
  for (const q of ['qzkim', P.kim.name, P.kim.title]) assert.deepEqual(row((await find(q, `&spaceId=${team}`))[0]), real, q);
  // 비공개로 바꾸면 회사 안에서도 적은 값으로는 찾지 못하고 임시 이름으로 찾아요
  f.ok(await f.patch('kim', { open: false }));
  for (const more of ['', `&spaceId=${team}`]) {
    for (const q of ['qzkim', P.kim.name, P.kim.title]) assert.deepEqual(await find(q, more), [], `${q}${more}`);
    assert.deepEqual(row((await find(alias, more))[0]), [alias, '', ''], more);
  }
  // 회사 것이 아닌 팀에 넣을 사람: 나와 회사로 이어지지 않은 사람은 진짜 이름으로 찾지 못하고 임시 이름으로 나와요
  await f.join('far', person('far', 'beta.example.com'));
  const open = (await f.do('POST', '/api/spaces', { name: '여러 회사 팀', project: true, parentId: f.space }, P.boss.token)).space.id;
  const others = async (q) => (await f.raw('GET', `/api/spaces/${open}/candidates?q=${encodeURIComponent(q)}`, undefined, P.boss.token)).users;
  for (const q of ['qzfar', P.far.name, P.far.title]) assert.deepEqual(await others(q), [], q);
  const farAlias = (await f.me('far')).alias;
  assert.deepEqual(row((await others(farAlias))[0]), [farAlias, '', '']);
});

test('본인이 적은 값을 보는 곳: 앱 관리자의 사용자 관리, 회사 관리자의 자기 회사 사용자 관리와 가입 승인, 감사 기록, 신고 관리, 의견. 회사 밖의 화면은 관리자에게도 임시 이름이에요', async (t) => {
  const f = await duo(t);
  const { P } = f;
  const { alias } = await f.me('kim');
  const all = (await f.raw('GET', '/api/admin/users', undefined, P.root.token)).users.find((u) => u.id === P.kim.id);
  assert.deepEqual([all.name, all.title, all.email], [P.kim.name, P.kim.title, P.kim.email]);
  const org = await f.raw('GET', '/api/org', undefined, P.boss.token);
  const row = org.members.find((u) => u.id === P.kim.id);
  assert.deepEqual([row.name, row.title, row.email], [P.kim.name, P.kim.title, P.kim.email]);
  // 비공개로 둬도 관리 화면에서는 적은 값과 사진이 보이고, 회사 사람이 보는 회사 관리자 이름은 그 관리자가 정한 값이에요
  f.ok(await f.patch('kim', { open: false, photo: PHOTO }));
  const shut = [(await f.raw('GET', '/api/admin/users', undefined, P.root.token)).users, (await f.raw('GET', '/api/org', undefined, P.boss.token)).members].map((list) => list.find((u) => u.id === P.kim.id));
  for (const u of shut) assert.deepEqual([u.name, u.title, u.email, u.photoV > 0, 'open' in u, 'outName' in u && !u.masked], [P.kim.name, P.kim.title, P.kim.email, true, false, u === shut[1]]);
  assert.equal((await f.raw('GET', `/api/users/${P.kim.id}/photo`, undefined, P.boss.token)).photo, PHOTO);
  f.ok(await f.patch('kim', { open: true }));
  assert.equal((await f.raw('GET', '/api/org', undefined, P.kim.token)).admin.name, P.boss.name);
  const bossAlias = f.ok(await f.patch('boss', { open: false })).user.alias, org2 = await f.raw('GET', '/api/org', undefined, P.kim.token);
  assert.deepEqual([org2.admin.name, org2.admins[0].name, org2.admins[0].email], [bossAlias, bossAlias, '']);
  f.ok(await f.patch('boss', { open: true }));
  // 가입을 기다리는 사람
  await f.do('POST', '/api/signup', { ...person('new', 'alpha.example.com'), password: PW });
  const [wait] = (await f.raw('GET', '/api/org/pending', undefined, P.boss.token)).users;
  assert.deepEqual([wait.name, wait.title, wait.email], ['참이름new', '참직함new', 'qznewmail@alpha.example.com']);
  // 감사 기록
  f.ok(await f.raw('PATCH', `/api/org/users/${wait.id}`, { status: 'active' }, P.boss.token));
  const audit = JSON.stringify(await f.raw('GET', '/api/org/audit', undefined, P.boss.token));
  assert.ok(audit.includes('참이름new') && audit.includes(P.boss.name), audit);
  assert.ok(JSON.stringify(await f.raw('GET', '/api/admin/audit', undefined, P.root.token)).includes(P.boss.name));
  // 신고 관리는 적은 이름, 신고한 사람에게는 같은 회사 사람이면 진짜 이름, 아니면 임시 이름
  f.ok(await f.raw('POST', '/api/reports', { clientId: randomUUID(), kind: 'user', targetUserId: P.kim.id, reason: 'spam', note: '', consent: true, consentVersion: 1 }, P.vin.token));
  const [report] = Object.values(await f.raw('GET', '/api/admin/reports', undefined, P.root.token)).find(Array.isArray);
  assert.deepEqual([report.targetName, report.reporterName], [P.kim.name, P.vin.name]);
  const [own] = Object.values(await f.raw('GET', '/api/reports', undefined, P.vin.token)).find(Array.isArray);
  assert.equal(own.targetName, P.kim.name);
  await f.join('far', person('far', 'beta.example.com'));
  f.ok(await f.raw('POST', '/api/reports', { clientId: randomUUID(), kind: 'user', targetUserId: P.kim.id, reason: 'spam', note: '', consent: true, consentVersion: 1 }, P.far.token));
  assert.equal(Object.values(await f.raw('GET', '/api/reports', undefined, P.far.token)).find(Array.isArray)[0].targetName, alias);
  // 관리 화면 밖
  for (const admin of ['root', 'boss']) {
    const u = await seenBy(f, admin, 'kim');
    assert.deepEqual([u.name, u.title, u.email], [alias, '', ''], admin);
  }
  // 다른 회사의 관리자에게 자기 회사가 아닌 사람은 관리 화면에도 없어요
  assert.ok(!JSON.stringify(await f.raw('GET', '/api/org', undefined, P.far.token)).includes('qzkim'));
});

test('회사 기본 워크스페이스: 관리하는 사람에게만 내보낼 수 없는 회사 사람 표시(homeMate)를 줘요', async (t) => {
  const f = await duo(t);
  const { P } = f;
  const { id } = (await f.do('PUT', '/api/org/home', { name: 'Alpha' }, P.boss.token)).homeSpace;
  const row = async (who) => f.ok(await f.raw('GET', `/api/spaces/${id}/members`, undefined, P[who].token)).members.find((m) => m.id === P.kim.id);
  const seen = await row('boss');
  assert.deepEqual([seen.homeMate, seen.name, seen.email, seen.title], [true, P.kim.name, P.kim.email, P.kim.title]);
  const { members } = f.ok(await f.raw('GET', `/api/spaces/${id}/members`, undefined, P.kim.token));
  assert.ok(members.length > 1 && !members.some((m) => 'homeMate' in m), '관리하지 않는 사람에게는 표시가 없어요');
});

test('옛 앱의 저장: 보이는 값(임시 이름, 빈 직함)을 그대로 돌려보내도 적은 값을 덮지 않고, 고쳐 보내면 적은 값이 바뀌어요', async (t) => {
  const f = await withPub(t);
  const { P } = f;
  const { alias } = await f.me('pub');
  let out = f.ok(await f.patch('pub', { name: alias, title: '', statusText: '회의 중' })).user;
  assert.deepEqual([out.realName, out.realTitle, out.name, out.title, out.statusText], [P.pub.name, P.pub.title, alias, '', '회의 중']);
  out = f.ok(await f.patch('pub', { name: '고친 이름', title: '고친 직함' })).user;
  assert.deepEqual([out.realName, out.realTitle, out.name, out.title, out.alias], ['고친 이름', '고친 직함', alias, '', alias], '고친 값은 적어 두되 여전히 비공개');
  // 공개한 칸은 예전처럼 그대로 저장
  f.ok(await f.patch('pub', { open: true }));
  out = f.ok(await f.patch('pub', { name: '다른 이름', title: '' })).user;
  assert.deepEqual([out.name, out.title, out.realTitle], ['다른 이름', '', '']);
  // 공개하기 전의 화면을 그대로 둔 옛 기기가 임시 이름을 돌려보내도 덮지 않아요
  assert.equal(f.ok(await f.patch('pub', { name: alias })).user.realName, '다른 이름');
  // 새 앱(shows 를 함께 보냄, 빈 값이면 지금 그대로)은 비공개여도 직함을 비울 수 있어요
  f.ok(await f.patch('pub', { title: '새 직함', open: false }));
  out = f.ok(await f.patch('pub', { title: '', shows: {} })).user;
  assert.deepEqual([out.realTitle, out.open], ['', false]);
  assert.equal((await f.patch('pub', { name: ' ', shows: {} })).error.code, 'bad_name');
});

test('삭제한 계정에는 적은 값도 임시 이름도 남지 않고, 이름은 삭제된 계정 그대로예요', async (t) => {
  const f = await duo(t);
  const { alias } = await f.me('kim');
  f.srv.eraseAccount(f.P.kim.id, new Date().toISOString());
  const row = f.db.prepare('SELECT * FROM users WHERE id = ?').get(f.P.kim.id);
  assert.deepEqual([row.real_name, row.real_title, row.alias, row.show_name, row.show_title, row.show_email, row.profile_open], ['', '', '', 0, 0, 0, null]);
  for (const word of [alias, ...secretsOf(f.P.kim)]) assert.ok(!JSON.stringify(row).includes(word), word);
});

// ---------- 회사 자리와 회사 밖

/** duo 에 회사 워크스페이스 home 과 그 아래 여러 회사 프로젝트 project 를 더해요. ext 는 다른 회사, pub 은 공개 메일을 쓰는 손님 */
async function places(t, options) {
  const f = await duo(t, options);
  const { P } = f;
  await f.join('ext', person('ext', 'beta.example.com'));
  await f.join('pub', person('pub', 'gmail.com'));
  const space = async (body, keys) => {
    const { id } = (await f.do('POST', '/api/spaces', body, P.boss.token)).space;
    for (const k of keys) f.ok(await f.app('POST', `/api/spaces/${id}/members`, { userId: P[k].id }, P.boss.token));
    return id;
  };
  f.home = await space({ name: '우리 회사' }, ['kim', 'vin']);
  f.project = await space({ name: '함께 하는 일', project: true, parentId: f.home }, ['kim', 'vin', 'ext', 'pub']);
  f.outTeam = await space({ name: '여러 회사 팀', project: true, parentId: f.space }, ['kim', 'vin', 'ext', 'pub']);
  await f.app.syncAll();
  f.channel = async (spaceId, keys, owner = 'kim') => (await f.do('POST', '/api/rooms', { title: '채널', spaceId, visibility: 'private', invite: keys.map((k) => ({ userId: P[k].id })) }, P[owner].token)).room.id;
  f.real = (k) => [P[k].name, P[k].title, P[k].email];
  f.hidden = async (k) => [(await f.me(k)).alias, '', ''];
  f.watch = async (key) => { const s = await openSocket(WebSocket, f.base, P[key].token); t.after(() => s.close()); return s; };
  return f;
}
const triple = (u) => u && [u.name, u.title, u.email];

test('자리: 회사 워크스페이스와 그 아래에서는 손님에게도 모두의 진짜 이름·직함·이메일이, 그 밖에서는 같은 회사 사람에게도 정한 값이 보여요', async (t) => {
  const f = await places(t);
  const { P } = f;
  const hidden = await f.hidden('kim');
  const flags = (await f.raw('GET', '/api/spaces', undefined, P.vin.token)).spaces.map((s) => [s.id, s.companyPlace]);
  assert.deepEqual(new Map(flags), new Map([[f.space, undefined], [f.home, true], [f.project, true], [f.outTeam, undefined]]));
  for (const [spaceId, viewer, want] of [[f.home, 'vin', f.real('kim')], [f.project, 'vin', f.real('kim')], [f.project, 'ext', f.real('kim')], [f.project, 'pub', f.real('kim')], [f.space, 'vin', hidden], [f.space, 'ext', hidden], [f.outTeam, 'vin', hidden], [f.outTeam, 'pub', hidden]]) {
    const say = `${spaceId} ${viewer}`, get = (path) => f.raw('GET', path, undefined, P[viewer].token).then(f.ok);
    const room = await f.channel(spaceId, [viewer]);
    const { messages: [sent] } = await f.do('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '안녕하세요', mentions: [P[viewer].id] }, P.kim.token);
    const snap = await get(`/api/rooms/${room}`);
    assert.deepEqual(triple(snap.members.find((m) => m.userId === P.kim.id)), want, `채널 구성원 ${say}`);
    assert.equal(snap.messages.find((m) => m.id === sent.id).authorName, want[0], `메시지 ${say}`);
    assert.equal((await get(`/api/rooms/${room}/members?fields=mention`)).members.find((m) => m.userId === P.kim.id).name, want[0], `멘션 후보 ${say}`);
    assert.equal((await get('/api/rooms?limit=100')).rooms.find((r) => r.id === room).last.authorName, want[0], `채널 목록의 마지막 글 ${say}`);
    for (const path of [`/api/spaces/${spaceId}/members`, `/api/users?q=&limit=100&spaceId=${spaceId}`, `/api/online?members=1&spaceId=${spaceId}`, `/api/online?members=1&limit=100&spaceId=${spaceId}`]) {
      const out = await get(path);
      assert.deepEqual(triple((out.members?.length ? out.members : out.users).find((u) => u.id === P.kim.id)), want, `${path} ${viewer}`);
    }
  }
  // 회사 워크스페이스의 구성원은 진짜 이름순이에요(임시 이름순이면 순서로 두 이름이 이어져요)
  const names = (await f.raw('GET', `/api/spaces/${f.project}/members`, undefined, P.kim.token)).members.filter((m) => !m.spaceAdmin).map((m) => m.name);
  assert.deepEqual(names, [...names].sort());
});

test('자리를 모르는 길: 회사 워크스페이스를 함께 쓰거나 같은 회사일 때만 진짜 값이에요', async (t) => {
  const f = await places(t);
  const { P } = f;
  await f.join('far', person('far', 'gamma.example.com'));
  const hidden = await f.hidden('kim');
  const all = async (viewer, more = '') => (await f.raw('GET', `/api/online?all=1&members=1${more}`, undefined, P[viewer].token)).users;
  const kimOf = (users) => triple(users.find((u) => u.id === P.kim.id));
  for (const [viewer, want] of [['vin', f.real('kim')], ['ext', f.real('kim')], ['pub', f.real('kim')], ['far', hidden], ['root', hidden]]) {
    assert.deepEqual(kimOf(await all(viewer)), want, viewer);
    assert.deepEqual(kimOf(await all(viewer, '&limit=100')), want, `${viewer} 쪽`);
    f.ok(await f.raw('PUT', `/api/me/blocks/${P.kim.id}`, undefined, P[viewer].token));
    assert.deepEqual((await f.raw('GET', '/api/me/blocks', undefined, P[viewer].token)).items.map((b) => [b.userId, b.name, Object.keys(b).length]), [[P.kim.id, want[0], 3]], viewer);
  }
  // 진짜 이름과 임시 이름이 섞인 명단도 쪽을 이으면 한 줄로 이름순이고 빠진 사람이 없어요
  const seen = [];
  for (let cursor = ''; ;) {
    const page = f.ok(await f.raw('GET', `/api/online?all=1&members=1&limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, undefined, P.vin.token));
    seen.push(...page.users.map((u) => u.name));
    if (!page.hasMore) break;
    cursor = page.next;
  }
  assert.equal(seen.length, Object.keys(P).length);
  assert.deepEqual(seen.slice(1), [...seen.slice(1)].sort(new Intl.Collator('ko').compare), '나 다음은 이름순');
  // 사람마다 다른 접속 알림
  const [vin, far] = [await f.watch('vin'), await f.watch('far')];
  await f.watch('kim');
  const told = (s) => s.events.flatMap((e) => (e.type === 'presence' ? [e] : e.type === 'presence.batch' ? e.items : [])).find((e) => e.userId === P.kim.id && e.online);
  await until(() => told(vin) && told(far), '접속 알림');
  assert.deepEqual([told(vin), told(far)].map((e) => [e.name, e.outName]), [[P.kim.name, hidden[0]], [hidden[0], undefined]], '진짜 이름을 받는 사람에게는 회사 밖 이름도 함께');
});

test('이미 보낸 글: 비공개로 바꾸면 @이름·인용·질문·판정·공지·목록까지 모두 임시 이름이 되고, 공개하면 돌아와요(글에는 사람 번호만 잠겨 있음)', async (t) => {
  const f = await places(t);
  const { P } = f, kim = P.kim, { alias } = await f.me('kim');
  const room = await f.channel(f.project, ['vin', 'ext'], 'kim');
  await f.app.syncAll();
  const at = `/api/rooms/${room}`;
  const say = async (body, who = 'vin') => (await f.do('POST', `${at}/messages`, { kind: 'chat', ...body }, P[who].token)).messages[0];
  const mine = await say({ body: '제가 할게요' }, 'kim');
  const said = await say({ body: `@${kim.name}님 확인했어요`, mentions: [kim.id] });
  const calledBot = await say({ body: `@${kim.name}님의 봇 정리해 줘` });
  const question = (await f.do('POST', `${at}/messages`, { kind: 'question', body: `@${kim.name} 일정은요?`, targetUserId: P.ext.id, quotes: [quoteOf(mine)], meta: { needsDecision: true } }, P.vin.token)).messages[0];
  const reply = await f.do('POST', `${at}/questions/${question.id}/decision-reply`, { body: `@${kim.name}에게 맡겨요`, questionBasis: question.body, expectedQuestionRev: 0, clientId: randomUUID(), outcome: 'approve' }, P.ext.token);
  await f.do('POST', `${at}/messages/${said.id}/pin`, { on: true }, P.vin.token);
  const view = async (viewer = 'vin') => {
    const snap = await f.do('GET', at, undefined, P[viewer].token);
    const by = (id) => snap.messages.find((m) => m.id === id);
    const thread = await f.do('GET', `${at}/threads/${question.id}`, undefined, P[viewer].token);
    const mineToo = await f.do('GET', '/api/my-threads', undefined, P[viewer].token);
    return { said: by(said.id).body, quoted: by(question.id).meta.quotes[0].author, bot: by(calledBot.id).body, question: by(question.id).body, decision: snap.decisions[0]?.title, note: snap.decisions[0]?.note, pin: snap.pins[0]?.body,
      all: JSON.stringify([snap, thread, mineToo, (await f.do('GET', '/api/rooms?limit=100', undefined, P[viewer].token)).rooms]) };
  };
  const shown = (name) => ({ said: `@${name}님 확인했어요`, quoted: name, bot: `@${name}님의 봇 정리해 줘`, question: `@${name} 일정은요?`, decision: `@${name} 일정은요?`, note: `@${name}에게 맡겨요`, pin: `@${name}님 확인했어요` });
  const check = async (name, other, why) => {
    for (const viewer of ['vin', 'ext', 'kim']) {
      const { all, ...got } = await view(viewer);
      assert.deepEqual(got, shown(name), `${why} ${viewer}`);
      if (other) assert.ok(!all.includes(other), `${why} ${viewer}: 다른 이름이 남지 않아요`);
    }
  };
  assert.equal(reply.decision.outcome, 'approve');
  await check(kim.name, null, '공개');
  f.ok(await f.patch('kim', { open: false }));
  await check(alias, kim.name, '비공개');
  // 비공개인 동안 고친 글도 번호로 잠겨, 다시 공개하면 함께 돌아와요
  f.ok(await f.app('PATCH', `${at}/messages/${calledBot.id}`, { body: `@${alias}님의 봇 정리해 줘` }, P.vin.token));
  await check(alias, kim.name, '비공개에서 고침');
  f.ok(await f.patch('kim', { open: true }));
  await check(kim.name, null, '다시 공개');
  // 이름을 고친 때도 같아요
  f.ok(await f.patch('kim', { name: '새이름' }));
  await check('새이름', kim.name, '이름 고침');
  // 서버는 글 속의 사람을 이름으로만 내보내고 번호 목록(meta.people)은 싣지 않아요
  const wire = (await f.raw('GET', at, undefined, P.vin.token)).messages.find((m) => m.id === said.id);
  assert.deepEqual([wire.names, wire.meta.people], [{ [kim.id]: '새이름' }, undefined]);
  // 채널에서 나간 사람, 삭제한 계정
  f.ok(await f.raw('POST', `${at}/leave`, {}, kim.token));
  assert.equal((await view()).said, '@새이름님 확인했어요');
  f.srv.eraseAccount(kim.id, new Date().toISOString());
  assert.equal((await view()).said, '@삭제된 계정님 확인했어요');
});

test('글 속의 사람 번호: 그 채널의 사람이 아니면 받지 않고, 이름 맞추기도 내가 있는 채널의 사람만 알려 줘요', async (t) => {
  const f = await places(t);
  const { P } = f;
  const room = await f.channel(f.project, ['vin'], 'kim'), other = await f.channel(f.project, ['ext'], 'kim');
  await f.app.syncAll();
  // 앱을 거치지 않고 번호를 적어 넣어도 모르는 사람의 이름을 알아낼 수 없어요
  const sealed = (await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token)).messages.at(-1) || (await f.do('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '안녕' }, P.vin.token)) && (await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token)).messages.at(-1);
  const sent = f.ok(await f.raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: sealed.body, keyVersion: sealed.keyVersion, mentions: [], people: [P.ext.id, P.pub.id, P.kim.id, 99999, -1, 'x', 1.5] }, P.vin.token)).messages[0];
  assert.deepEqual(sent.names, { [P.kim.id]: P.kim.name });
  const ask = (rooms, who) => f.raw('POST', '/api/names', { rooms }, P[who].token);
  assert.deepEqual(f.ok(await ask([{ roomId: room, ids: [P.kim.id, P.ext.id] }, { roomId: other, ids: [P.kim.id] }], 'vin')).rooms, [{ roomId: room, names: { [P.kim.id]: P.kim.name } }]);
  for (const bad of [undefined, 'x', [null, 1, { roomId: 'x' }]]) assert.deepEqual(f.ok(await ask(bad, 'vin')).rooms, []);
  f.ok(await f.patch('kim', { open: false }));
  assert.deepEqual((await ask([{ roomId: room, ids: [P.kim.id] }], 'vin')).rooms[0].names, { [P.kim.id]: (await f.me('kim')).alias });
});

test('이름을 바꾸기 전에 쓴 글을 나중에 보내거나, 나간 사람이 나오는 글을 인용해도 진짜 이름이 글자로 남지 않아요', async (t) => {
  const f = await places(t);
  const { P } = f, kim = P.kim, { alias } = await f.me('kim');
  const room = await f.channel(f.project, ['kim', 'ext'], 'vin');
  await f.app.syncAll();
  const at = `/api/rooms/${room}`, c = f.app.content(P.vin.token);
  const locked = async (id) => { const m = (await f.raw('GET', `${at}/messages/${id}`, undefined, P.vin.token)).message; return c.vault.decryptForRoom(room, `msg.${m.kind}`, m.keyVersion, m.body); };
  const say = async (body) => (await f.do('POST', `${at}/messages`, { kind: 'chat', ...body }, P.vin.token)).messages[0];
  const first = await say({ body: `@${P.ext.name} 확인 부탁` });
  await f.do('GET', at, undefined, P.vin.token);
  f.ok(await f.patch('kim', { open: false }));
  // 이 기기가 본 적 있는 이름은 기억으로, 앱을 다시 켠 뒤에는 글과 함께 남긴 이름으로 알아봐요
  for (const [why, names] of [['기억', undefined], ['함께 남긴 이름', { [kim.id]: kim.name }]]) {
    if (names) c.seenNames.clear();
    const late = await say({ body: `@${kim.name} 내일 회의`, mentions: [kim.id], ...(names ? { names } : {}) });
    assert.deepEqual([late.body, late.meta.mentions], [`@${alias} 내일 회의`, [kim.id]], why);
    assert.ok(!(await locked(late.id)).includes(kim.name), why);
  }
  // 지금 그 이름을 쓰는 사람이 있으면 그 사람이 먼저예요
  c.rememberNames(room, { [kim.id]: P.ext.name });
  assert.deepEqual((await say({ body: `@${P.ext.name} 봐요` })).meta.mentions, [P.ext.id]);
  // 나간 사람이 나오는 글을 인용하고, 그 질문에 답해요
  f.ok(await f.raw('POST', `${at}/leave`, {}, P.ext.token));
  const question = (await f.do('POST', `${at}/messages`, { kind: 'question', body: '이 글 봐 주세요', targetUserId: kim.id, quotes: [quoteOf(first)], meta: { needsDecision: true } }, P.vin.token)).messages[0];
  assert.ok(!(await locked(question.id)).includes(P.ext.name));
  const socket = await f.watch('vin');
  f.ok(await f.patch('ext', { open: false }));
  const hidden = (await f.me('ext')).alias;
  // 나간 뒤에 이름을 바꿔도 남은 글이 있는 채널에 바로 알려요(구성원이 아니라 이름만)
  const told = await until(() => socket.events.find((e) => e.roomId === room && e.event === 'member.changed' && e.data.renamed), '나간 사람의 새 이름');
  assert.deepEqual(told.data, { renamed: { userId: P.ext.id, name: hidden } });
  const snap = await f.do('GET', at, undefined, P.vin.token);
  assert.equal(snap.messages.find((m) => m.id === question.id).meta.quotes[0].text, `@${hidden} 확인 부탁`);
  assert.ok(!JSON.stringify(snap.messages).includes(P.ext.name));
});

test('이름 맞추기: 나중에 들어와 볼 수 없는 글을 쓴 사람은 알려 주지 않고, 지운 계정은 삭제된 계정으로 답해요', async (t) => {
  const f = await places(t);
  const { P } = f;
  const room = await f.channel(f.project, ['ext', 'pub'], 'kim'), at = `/api/rooms/${room}`;
  f.ok(await f.app('PATCH', at, { historyVisible: false }, P.kim.token));
  await f.app.syncAll();
  await f.do('POST', `${at}/messages`, { kind: 'chat', body: '안녕' }, P.ext.token);
  const hidden = (await f.do('POST', `${at}/messages`, { kind: 'question', body: `@${P.ext.name}에게 맡길까요?`, targetUserId: P.pub.id, meta: { needsDecision: true } }, P.kim.token)).messages[0];
  f.ok(await f.raw('POST', `${at}/leave`, {}, P.ext.token));
  const names = async (who, ids) => (await f.raw('POST', '/api/names', { rooms: [{ roomId: room, ids }] }, P[who].token)).rooms[0].names;
  f.ok(await f.app('POST', `${at}/members`, { userId: P.vin.id }, P.kim.token));
  await f.app.syncAll();
  const ids = [P.kim.id, P.ext.id];
  assert.deepEqual([await names('kim', ids), await names('vin', ids)], [{ [P.kim.id]: P.kim.name, [P.ext.id]: P.ext.name }, { [P.kim.id]: P.kim.name }]);
  const mine = (await f.do('POST', `${at}/messages`, { kind: 'chat', body: '안녕하세요' }, P.vin.token)).messages[0];
  const wire = (await f.raw('GET', `${at}/messages/${mine.id}`, undefined, P.vin.token)).message;
  const sent = f.ok(await f.raw('POST', `${at}/messages`, { kind: 'chat', body: wire.body, keyVersion: wire.keyVersion, mentions: [], people: ids }, P.vin.token)).messages[0];
  assert.deepEqual(sent.names, { [P.kim.id]: P.kim.name }, '번호를 적어 넣어도');
  // 볼 수 없는 질문에 나중에 달린 판정도 볼 수 없으니, 거기 나온 사람도 알려 주지 않아요
  await f.do('GET', at, undefined, P.pub.token);
  await f.do('POST', `${at}/questions/${hidden.id}/decision-reply`, { body: '네', questionBasis: hidden.body, expectedQuestionRev: 0, clientId: randomUUID(), outcome: 'approve' }, P.pub.token);
  assert.ok(f.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind IN ('decision_request', 'decision') AND meta LIKE '%\"people\"%'").get(room).n > 0);
  assert.deepEqual(await names('vin', ids), { [P.kim.id]: P.kim.name }, '가려진 질문의 판정');
  const sockets = { kim: await f.watch('kim'), vin: await f.watch('vin') };
  f.ok(await f.patch('ext', { open: false }));
  await until(() => sockets.kim.events.some((e) => e.data?.renamed), '볼 수 있는 사람에게는 알림');
  await sleep(50);
  assert.ok(!sockets.vin.events.some((e) => e.data?.renamed), '볼 수 없는 사람에게는 알리지 않아요');
  f.srv.eraseAccount(P.ext.id, new Date().toISOString());
  assert.deepEqual(await names('vin', [P.ext.id]), { [P.ext.id]: '삭제된 계정' });
});

test('글에 불리기만 한 나간 사람: 그 글을 볼 수 있으면 늦게 온 사람이 답하고 인용해도 이름이 이어지고, 이름을 바꾸거나 계정을 지우면 바로 알려요', async (t) => {
  const f = await places(t);
  const { P } = f;
  const room = await f.channel(f.project, ['ext'], 'kim'), at = `/api/rooms/${room}`;
  f.ok(await f.app('PATCH', at, { historyVisible: false }, P.kim.token));
  await f.app.syncAll();
  await f.do('GET', at, undefined, P.kim.token);
  f.ok(await f.raw('POST', `${at}/leave`, {}, P.ext.token));
  f.ok(await f.app('POST', `${at}/members`, { userId: P.vin.id }, P.kim.token));
  await f.app.syncAll();
  const said = (await f.do('POST', `${at}/messages`, { kind: 'question', body: `@${P.ext.name}에게 물어볼까요?`, names: { [P.ext.id]: P.ext.name }, targetUserId: P.vin.id, meta: { needsDecision: true } }, P.kim.token)).messages[0];
  const shown = (await f.do('GET', at, undefined, P.vin.token)).messages.find((m) => m.id === said.id);
  assert.equal(shown.body, `@${P.ext.name}에게 물어볼까요?`);
  const quoted = (await f.do('POST', `${at}/messages`, { kind: 'question', body: '이 글이요', targetUserId: P.kim.id, quotes: [quoteOf(shown)], meta: { needsDecision: false } }, P.vin.token)).messages[0];
  await f.do('POST', `${at}/questions/${said.id}/decision-reply`, { body: '네', questionBasis: shown.body, expectedQuestionRev: 0, clientId: randomUUID(), outcome: 'approve' }, P.vin.token);
  const check = async (name) => { for (const k of ['kim', 'vin']) {
    const snap = await f.do('GET', at, undefined, P[k].token);
    assert.deepEqual([snap.messages.find((m) => m.id === quoted.id).meta.quotes[0].text, snap.decisions[0].title], Array(2).fill(`@${name}에게 물어볼까요?`), k);
  } };
  await check(P.ext.name);
  const socket = await f.watch('vin');
  const told = (name) => until(() => socket.events.some((e) => e.roomId === room && e.data?.renamed?.name === name), name);
  f.ok(await f.patch('ext', { open: false }));
  const { alias } = await f.me('ext');
  await told(alias);
  await check(alias);
  f.srv.eraseAccount(P.ext.id, new Date().toISOString());
  await told('삭제된 계정');
  await check('삭제된 계정');
  // 방을 지우면 적어 둔 줄도 함께
  const left = () => f.db.prepare('SELECT COUNT(*) AS n FROM message_people WHERE room_id = ?').get(room).n;
  assert.ok(left() > 0);
  f.ok(await f.raw('POST', `${at}/leave`, {}, P.vin.token));
  f.ok(await f.raw('DELETE', at, undefined, P.kim.token));
  assert.equal(left(), 0);
});

test('알림: 회사 채널에서는 진짜 이름으로, 회사 밖에서는 정한 이름으로 가요(멘션·답장·초대·푸시·입력 중)', async (t) => {
  const pushed = [];
  const sender = { platform: 'ios', send: async (m) => { pushed.push(m); return { status: 'ok' }; }, sendBadge: async () => ({ status: 'ok' }), close() {} };
  const f = await places(t, { push: { ios: sender }, pushDeferMs: 20 });
  const { P } = f, { alias } = await f.me('kim'), called = await f.me('ext');
  const phone = (await f.do('POST', '/api/login', { email: P.ext.email, password: PW, client: 'mobile', device: '폰' })).token;
  f.ok(await f.raw('POST', '/api/me/push', { platform: 'ios', token: 'c'.repeat(64) }, phone));
  const [mac, kim] = [await f.watch('ext'), await f.watch('kim')];
  for (const [spaceId, name, other, at, notAt] of [[f.project, P.kim.name, alias, P.ext.name, called.alias], [f.outTeam, alias, P.kim.name, called.alias, P.ext.name]]) {
    mac.events.length = 0; pushed.length = 0;
    const room = await f.channel(spaceId, ['ext']);
    await f.app.syncAll();
    // 그 자리에 보이는 이름으로 불러야 멘션이에요(앱이 본문의 @이름과 고른 사람을 맞춰 봐요)
    const say = async (who) => (await f.do('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: `@${who} 봐 주세요`, mentions: [P.ext.id] }, P.kim.token)).messages[0].meta.mentions;
    assert.deepEqual([await say(at), await say(notAt)], [[P.ext.id], undefined]);
    mac.send(JSON.stringify({ type: 'view', roomId: room }));
    await sleep(50);
    kim.send(JSON.stringify({ type: 'typing', roomId: room }));
    await until(() => pushed.some((p) => JSON.stringify(p).includes(String(room))) && mac.events.some((e) => e.event === 'typing'), '푸시와 입력 중');
    for (const kind of ['invited', 'mention']) assert.equal(mac.events.find((e) => e.type === 'notify' && e.kind === kind)?.from, name, kind);
    assert.equal(mac.events.find((e) => e.event === 'typing').data.name, name);
    assert.ok(JSON.stringify(pushed).includes(name));
    assert.ok(!JSON.stringify([pushed, mac.events.filter((e) => e.roomId === room)]).includes(other), '다른 자리의 이름은 섞이지 않아요');
  }
});

test('1:1 대화는 놓인 곳이 아니라 두 사람의 사이로 정해요: 회사 동료와, 회사 워크스페이스를 함께 쓰는 동안의 손님과는 진짜 이름', async (t) => {
  const f = await places(t);
  const { P } = f, { alias } = await f.me('kim');
  const open = async (k) => (await f.do('POST', '/api/dm', { userId: P.kim.id }, P[k].token)).room;
  const mate = await open('vin'), guest = await open('pub');
  assert.deepEqual([mate.spaceId, guest.spaceId], [f.space, f.space], '둘 다 전체 워크스페이스에 놓였어요');
  const seen = async (k, id) => { const r = (await f.raw('GET', '/api/rooms?limit=100', undefined, P[k].token)).rooms.find((x) => x.id === id); return [!!r.companyPlace, r.dm.name, r.title]; };
  const real = [true, P.kim.name, P.kim.name], hidden = [false, alias, alias];
  assert.deepEqual([await seen('vin', mate.id), await seen('pub', guest.id)], [real, real]);
  // 손님이 회사 워크스페이스에서 빠지면 그 대화도 바로 임시 이름으로, 다시 들어오면 진짜 이름으로(열어 둔 화면에도 알려요)
  const socket = await f.watch('pub');
  const told = () => socket.events.filter((e) => e.roomId === guest.id && e.event === 'member.changed' && e.data.member?.userId === P.kim.id).at(-1)?.data.member.name;
  f.ok(await f.raw('DELETE', `/api/spaces/${f.project}/members/${P.pub.id}`, undefined, P.boss.token));
  assert.equal(await until(told, '구성원 줄'), alias);
  assert.deepEqual([await seen('pub', guest.id), await seen('vin', mate.id)], [hidden, real]);
  socket.events.length = 0;
  f.ok(await f.app('POST', `/api/spaces/${f.project}/members`, { userId: P.pub.id }, P.boss.token));
  assert.equal(await until(told, '구성원 줄'), P.kim.name);
  assert.deepEqual(await seen('pub', guest.id), real);
});

test('소속이 바뀌면: 공개 메일을 쓰는 손님은 회사 워크스페이스에 들어 있는 동안만 회사 구분(companyPlace)이 켜지고, 빠지면 바로 회사 밖 이름만 봐요', async (t) => {
  const f = await places(t);
  const { P } = f, hidden = await f.hidden('kim');
  assert.deepEqual([(await f.me('kim')).companyPlace, (await f.me('pub')).companyPlace], [true, true]);
  const login = await f.do('POST', '/api/login', { email: P.kim.email, password: PW });
  assert.equal(login.user.companyPlace, true, '로그인 답에도');
  await f.join('new', person('new', 'gmail.com'));
  assert.deepEqual([P.new.first.companyPlace, P.ext.first.companyPlace], [false, true], '회사 메일이면 워크스페이스에 들어가기 전에도 회사 사람');
  const socket = await f.watch('pub');
  const unplaced = async () => triple((await f.raw('GET', '/api/online?all=1&members=1', undefined, P.pub.token)).users.find((u) => u.id === P.kim.id));
  assert.deepEqual(await unplaced(), f.real('kim'));
  f.ok(await f.raw('DELETE', `/api/spaces/${f.project}/members/${P.pub.id}`, undefined, P.boss.token));
  await until(() => socket.events.some((e) => e.type === 'org_changed'), '본인 정보를 다시 읽으라는 알림');
  assert.deepEqual([(await f.me('pub')).companyPlace, await unplaced()], [false, hidden]);
  socket.events.length = 0;
  f.ok(await f.app('POST', `/api/spaces/${f.project}/members`, { userId: P.pub.id }, P.boss.token));
  await until(() => socket.events.some((e) => e.type === 'org_changed'), '다시 들어왔을 때도');
  assert.deepEqual([(await f.me('pub')).companyPlace, await unplaced()], [true, f.real('kim')]);
});

test('회사 자리의 이름은 바로 따라와요: 비공개인 채로 이름을 고쳐도, 되돌린 저장·삭제한 계정에서도 낡은 이름이 남지 않아요', async (t) => {
  const f = await places(t);
  const { P } = f;
  const room = await f.channel(f.project, ['vin']);
  const name = async () => (await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token)).members.find((m) => m.userId === P.kim.id)?.name;
  assert.equal(await name(), P.kim.name);
  const socket = await f.watch('vin');
  f.ok(await f.patch('kim', { name: '고친 이름', shows: {} }));
  assert.equal(await name(), '고친 이름');
  assert.equal((await until(() => socket.events.find((e) => e.roomId === room && e.event === 'member.changed'), '구성원 알림')).data.member.name, '고친 이름');
  f.srv.eraseAccount(P.kim.id, new Date().toISOString());
  assert.ok(!JSON.stringify(await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token)).includes('고친 이름'));
});

test('겹침: 회사 채널에서는 진짜 이름과 임시 이름 모두 봇 이름으로 쓸 수 없고, 회사 밖에서는 남의 진짜 이름과 겹치는지 알려 주지 않아요', async (t) => {
  const f = await places(t);
  const { P } = f, { alias } = await f.me('kim');
  await f.channel(f.project, ['vin']);
  await f.join('far', person('far', 'gamma.example.com'));
  await f.channel(f.space, ['far']);
  const take = async (k, name) => (await f.app('PUT', '/api/me/bot', { alias: name }, P[k].token)).error?.code;
  assert.deepEqual([await take('vin', P.kim.name), await take('vin', alias)], ['bot_alias_taken', 'bot_alias_taken']);
  assert.deepEqual([await take('far', alias), await take('far', P.kim.name)], ['bot_alias_taken', undefined]);
  const bot = async (name, spaceId) => {
    const { id } = (await f.do('POST', '/api/svc-bots', { name, handle: `bot-${randomUUID().slice(0, 8)}`, hostDevice: 'mac-vin' }, P.vin.token)).bot;
    return (await f.app('PUT', `/api/rooms/${await f.channel(spaceId, ['kim'], 'vin')}/svc-bots/mine`, { botId: id }, P.vin.token)).error?.code;
  };
  assert.deepEqual([await bot(P.kim.title, f.project), await bot(`${P.kim.name}님의 봇`, f.project)], [undefined, 'svc_bot_name_taken']);
});

test('속도: 구성원이 늘어도 회사 자리라고 해서 질의가 늘지 않아요(회사 여부는 자리마다, 진짜 이름은 한 번에)', async (t) => {
  const f = await places(t);
  const { P } = f;
  const { StatementSync } = await import('node:sqlite');
  let n = 0;
  const { get, all } = StatementSync.prototype;
  t.after(() => Object.assign(StatementSync.prototype, { get, all }));
  Object.assign(StatementSync.prototype, { get(...a) { n += 1; return get.apply(this, a); }, all(...a) { n += 1; return all.apply(this, a); } });
  const add = f.db.prepare('INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at, real_name, real_title, alias, profile_open) SELECT ?, ?, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, 0, created_at, ?, ?, ?, 1 FROM users WHERE id = ?');
  const rooms = { inside: await f.channel(f.project, ['vin']), outside: await f.channel(f.outTeam, ['vin']) };
  const count = async (room) => {
    await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token); // 처음 읽을 때의 기억 채우기는 빼고
    const from = n;
    const out = f.ok(await f.raw('GET', `/api/rooms/${room}`, undefined, P.vin.token));
    return [n - from, out.members.length];
  };
  for (let i = 0; i < 40; i += 1) {
    const id = Number(add.run(`many${i}@alpha.example.com`, `임시 ${i}`, `사람 ${i}`, '', `임시 ${i}`, P.kim.id).lastInsertRowid);
    for (const space of [f.project, f.outTeam]) f.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 0, ?)').run(space, id, new Date().toISOString());
    for (const room of Object.values(rooms)) f.db.prepare("INSERT INTO members (room_id, user_id, role, ai, ai_status, last_read_id, joined_at) VALUES (?, ?, '', 'none', 'offline', 0, ?)").run(room, id, new Date().toISOString());
  }
  const [inside, outside] = [await count(rooms.inside), await count(rooms.outside)];
  assert.ok(inside[1] >= 42, `구성원 ${inside[1]}`);
  assert.equal(inside[1], outside[1]);
  assert.ok(inside[0] <= outside[0] + 1, `회사 ${inside[0]}번, 회사 밖 ${outside[0]}번`);
});

// ---------- 옮기기

const NEW_COLUMNS = ['real_name', 'real_title', 'alias', 'show_name', 'show_title', 'show_email', 'profile_open'];
test('옮기기: 이미 있는 계정은 비공개가 되고 적은 값은 그대로 남아요. 두 번 돌아도, 옛 서버로 되돌렸다 와도 잃거나 새지 않아요', async (t) => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'privacy-')), 'rooms.db');
  {
    const f = await start(t, { dbPath, privateProfiles: false });
    await f.join('root', person('root', 'operator.example.com'));
    for (const k of ['ko', 'en', 'gone']) await f.join(k, person(k, `${k}.example.com`));
    f.db.prepare("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, 'language', ?, ?)").run(f.P.en.id, JSON.stringify('en'), new Date().toISOString());
    f.srv.eraseAccount(f.P.gone.id, new Date().toISOString());
    await f.srv.close();
  }
  // 이 판 전의 DB 로: 새 칸이 없어요
  const old = new DatabaseSync(dbPath);
  for (const c of NEW_COLUMNS) old.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  old.close();
  const read = () => { const db = new DatabaseSync(dbPath); const rows = db.prepare('SELECT * FROM users ORDER BY id').all().map((r) => ({ ...r })); db.close(); return rows; };
  const reopen = () => openDb(dbPath, { privateProfiles: true }).close();
  reopen();
  const [root, ko, en, gone] = read();
  for (const [row, key] of [[root, 'root'], [ko, 'ko'], [en, 'en']]) {
    assert.deepEqual([row.real_name, row.real_title, row.name, row.title, row.show_name, row.show_title, row.show_email], [`참이름${key}`, `참직함${key}`, row.alias, '', 0, 0, 0]);
  }
  assert.match(ko.alias, /[가-힣]/);
  assert.match(en.alias, /^[A-Za-z ]+$/, '본인이 고른 언어로');
  assert.equal(new Set([root, ko, en].map((r) => r.alias)).size, 3);
  assert.deepEqual([gone.alias, gone.real_name, gone.status], ['', '', 'deleted'], '삭제된 계정은 그대로');
  reopen();
  assert.deepEqual(read(), [root, ko, en, gone], '두 번째에는 아무것도 바뀌지 않음');
  // 옛 서버로 되돌린 사이에 이름을 고쳤어요(옛 서버는 name 만 앎): 다시 올리면 적은 값으로 옮기고 여전히 비공개
  const back = new DatabaseSync(dbPath);
  back.prepare("UPDATE users SET name = '되돌린 사이 이름', title = '되돌린 사이 직함' WHERE id = ?").run(ko.id);
  back.close();
  reopen();
  const again = read()[1];
  assert.deepEqual([again.real_name, again.real_title, again.name, again.title, again.alias], ['되돌린 사이 이름', '되돌린 사이 직함', ko.alias, '', ko.alias]);
});

test('스위치 정하기(서버가 켜질 때): 회사 계정은 회사 안에서만 공개, 공개 메일 계정은 이름과 직함을 모두 공개해 두었을 때만 공개. 이메일은 모두 가리고, 정한 뒤에는 그대로예요', async (t) => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'switch-')), 'rooms.db');
  const people = { work: 'alpha.example.com', shown: 'gmail.com', part: 'naver.com', shut: 'daum.net', plain: 'kakao.com' };
  {
    const f = await start(t, { dbPath });
    await f.join('root', person('root', 'operator.example.com'));
    for (const [k, domain] of Object.entries(people)) await f.join(k, person(k, domain));
    await f.srv.close();
  }
  // 1.0.3 의 DB: 칸마다 공개하던 값이 있고 스위치 칸은 없어요
  const old = new DatabaseSync(dbPath);
  old.exec('ALTER TABLE users DROP COLUMN profile_open');
  const show = (k, name, title, email) => old.prepare(`UPDATE users SET show_name = ?1, show_title = ?2, show_email = ?3, name = CASE WHEN ?1 THEN real_name ELSE alias END, title = CASE WHEN ?2 THEN real_title ELSE '' END WHERE email = ?4`).run(name, title, email, person(k, people[k]).email);
  show('work', 1, 1, 1); show('shown', 1, 1, 1); show('part', 1, 0, 1); show('shut', 0, 0, 0); show('plain', 1, 0, 0);
  old.prepare("UPDATE users SET real_title = '' WHERE email = ?").run(person('plain', people.plain).email);
  old.close();
  const read = () => { const db = new DatabaseSync(dbPath); const row = (k) => { const u = db.prepare('SELECT * FROM users WHERE email = ?').get(person(k, people[k]).email); return [u.profile_open, u.name === u.real_name, u.name === u.alias, u.title, u.show_name, u.show_title, u.show_email]; }; const out = Object.fromEntries(Object.keys(people).map((k) => [k, row(k)])); db.close(); return out; };
  const want = { work: [1, false, true, '', 0, 0, 0], shown: [1, true, false, '참직함shown', 1, 1, 0], part: [0, false, true, '', 0, 0, 0], shut: [0, false, true, '', 0, 0, 0], plain: [1, true, false, '', 1, 1, 0] };
  const again = async () => { const f = await start(t, { dbPath }); await f.srv.close(); return read(); };
  assert.deepEqual(await again(), want);
  // 옛 서버로 되돌린 사이 회사 계정이 이름과 이메일을 공개해도, 다시 올리면 회사 밖에서는 가려요
  const back = new DatabaseSync(dbPath);
  back.prepare('UPDATE users SET show_name = 1, show_email = 1, name = real_name WHERE email = ?').run(person('work', people.work).email);
  back.close();
  assert.deepEqual(await again(), want);
  // 옛 서버에서 공개 메일 계정이 이름이나 직함을 가렸으면, 다시 올려도 묻지 않고 공개하지 않아요
  const hid = new DatabaseSync(dbPath);
  hid.prepare('UPDATE users SET show_name = 0, show_title = 0, name = alias, title = \'\' WHERE email = ?').run(person('plain', people.plain).email);
  hid.prepare('UPDATE users SET show_title = 0, title = \'\' WHERE email = ?').run(person('shown', people.shown).email);
  hid.close();
  const shut = [0, false, true, '', 0, 0, 0];
  assert.deepEqual(await again(), { ...want, plain: shut, shown: shut });
  // 회사 메일이던 도메인이 공개 메일이 되면 회사 밖에서 늘 임시 이름이던 계정이라, 비공개로 시작해요
  const moved = await start(t, { dbPath, publicEmailDomains: [...PUBLIC, people.work] });
  await moved.srv.close();
  assert.deepEqual(read().work, shut);
});

test('운영 설정(configFromEnv)은 시험용 환경 값을 보지 않고 늘 비공개로 시작해요', async () => {
  const { configFromEnv } = await import('../src/server.js');
  assert.equal(process.env.OHABOUT_TEST_PUBLIC_PROFILES, '1');
  assert.equal(configFromEnv({ OHABOUT_TEST_PUBLIC_PROFILES: '1', PUBLIC_MODE: '0' }).options.privateProfiles, true);
  // 운영 DB 를 여는 곳은 모두 값을 적어 넘겨요
  for (const file of readdirSync(SRC).filter((x) => /\.m?js$/.test(x))) for (const [call] of readFileSync(join(SRC, file), 'utf8').matchAll(/(?<!function )\bopenDb\([^)]*\)/g)) assert.match(call, /privateProfiles/, `${file} ${call}`);
});

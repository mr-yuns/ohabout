// 비밀번호·새 기기 시험이 함께 쓰는 작은 세상: 실제 방 서버(메모리 DB)에 앱의 계층을 붙이고, 주인의 자료를 모두 만들어 둬요.
// 동료는 접속하지 않은 채로 봐요(동료가 다시 건네주지 못하는 상황).
import assert from 'node:assert/strict';
import { createRoomServer } from '../../../server/src/server.js';
import * as e2ee from '../../core/e2ee.mjs';
import * as account from '../../core/account.mjs';
import { KeyVault } from '../../core/keys.mjs';
import { Content } from '../../core/content.mjs';
import { DeviceApproval } from '../../core/deviceApproval.mjs';
import { loadSealed, openAtRest, openOwned, saveSealed, sealAtRest, sealOwned } from '../../core/sealed.mjs';
import { openInbox, sealInbox } from '../../core/serviceBotInbox.mjs';
import { openMemo, sealMemo } from '../../core/memos.mjs';

export const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
export const OLD = 'old-password-123', NEXT = 'next-password-456';
export const id22 = () => e2ee.toBase64url(e2ee.randomBytes(16));

/** 기기에 남는 열쇠 기억(Mac 의 trustStore, 폰의 trustLocal). 다시 정하기 전에 쓰던 기기인지 볼 때 device(local)·ask(…, local)에 넘겨요 */
export const memory = (data = null) => ({ data, load: async () => (data ? JSON.parse(JSON.stringify(data)) : null), save(next) { data = JSON.parse(JSON.stringify(next)); this.data = data; return true; } });

export async function world(t, options = {}) {
  const mails = [];
  let skew = 0;
  const srv = createRoomServer({ rateLimit: false, accountRecoveryEnabled: true, publicEmailDomains: ['example.com'], clock: () => Date.now() + skew,
    mailer: { send: async (mail) => mails.push(mail) }, ...options });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const open = new Set();
  t.after(async () => { for (const c of open) c.vault.lock(); await srv.close(); });
  const device = (local = null) => {
    const c = { token: '', hooks: {}, local };
    c.api = async (method, path, body) => {
      await c.hooks.before?.(method, path, body);
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw Object.assign(new Error(json.error?.message || 'error'), { status: res.status, code: json.error?.code });
      return await c.hooks.after?.(method, path, json) ?? json;
    };
    c.vault = new KeyVault({ api: c.api, delayMs: 1e6, jitterMs: 0, lookMs: 0 });
    c.problems = [];
    c.vault.on('problem', (e) => c.problems.push(e));
    c.asks = [];
    c.vault.on('ask', (a) => c.asks.push(a));
    c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0, liveNames: () => true });
    c.req = (method, path, body) => c.content.request(method, path, body);
    c.start = async (r) => {
      open.add(c);
      c.token = r.token;
      c.user = r.user;
      const serverId = (await c.api('GET', '/api/health')).serverId;
      c.vault.open({ userId: r.user.id, serverId, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey, carried: r.carried, ...(c.local ? { local: c.local } : {}) });
      c.approval = new DeviceApproval({ api: c.api, vault: c.vault, serverId: () => serverId, kdf: N });
      await c.vault.sync();
      return c;
    };
    c.off = () => { c.vault.lock(); open.delete(c); };
    return c;
  };
  const signup = async (key) => {
    const c = device(memory()), email = `${key}@example.com`;
    const r = await account.signup(c.api, { email, name: key, title: '', password: OLD }, N);
    if (r.user.status === 'pending') srv.db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(r.user.id);
    c.email = email;
    return c.start(await account.login(c.api, { email, password: OLD }, N));
  };
  const code = (email) => mails.filter((m) => m.to === email).at(-1).subject.match(/[0-9]{8}$/)[0];
  /** 새 기기가 번호를 받아 요청을 보냄 */
  const ask = async (email, extra = {}, make = (c) => c.api, local = null) => {
    const c = device(local);
    await c.api('POST', '/api/password/recovery/start', { email });
    c.recovery = await account.createDeviceRecovery(make(c), { email, code: code(email), newPassword: NEXT, device: 'New Mac', ...extra }, { ...N, carryWaitMs: 5, carryTries: 6, ...(local ? { remembered: () => local.load() } : {}) });
    return c;
  };
  return { srv, base, device, signup, ask, code, mails, db: srv.db, later: (ms) => { skew += ms; } };
}

// 주인의 자료를 모두 만들어 둬요: 메모, 봇 기억, 내 방식, 봇 설정·지시문·실행 요약·대기열, 혼자 있는 채널, 동료와의 채널과 DM
export async function fill(w, me, mate) {
  const { api, vault } = me;
  const m = vault.me, uid = m.userId;
  const memo = id22();
  await api('POST', '/api/me/memos', { id: memo, sealed: sealMemo(m, memo, 1, '메모 하나') });
  const solo = (await me.req('POST', '/api/rooms', { title: '혼자 채널' })).room.id;
  await vault.sync();
  await me.req('POST', `/api/rooms/${solo}/messages`, { body: '혼자 쓴 글' });
  const shared = (await me.req('POST', '/api/rooms', { title: '같이 채널', invite: [{ userId: mate.user.id }] })).room.id;
  await vault.afterApi('POST', '/api/rooms', { invite: [{ userId: mate.user.id }] }, { room: { id: shared } });
  await me.req('POST', `/api/rooms/${shared}/messages`, { body: '같이 쓴 글' });
  const dm = (await me.req('POST', '/api/dm', { userId: mate.user.id })).room.id;
  await vault.afterApi('POST', '/api/dm', { userId: mate.user.id }, { room: { id: dm } });
  await me.req('POST', `/api/rooms/${dm}/messages`, { body: '둘이 쓴 글' });
  await saveSealed({ api, me: m, key: `botmem:${solo}`, value: { lines: ['기억'] } });
  await saveSealed({ api, me: m, key: 'style:mine', value: { habits: ['짧게'] } });
  const at = Date.now();
  const bot = Number(w.db.prepare("INSERT INTO svc_bots (owner_id, name, name_key, handle, host_device, created_at, updated_at) VALUES (?, '봇', '봇', 'botone', 'mac', ?, ?)").run(uid, at, at).lastInsertRowid);
  w.db.prepare('UPDATE svc_bots SET sealed = ?, rev = 3 WHERE id = ?').run(sealOwned({ purpose: '정리' }, m, { key: `svcbot:${bot}`, rev: 3 }), bot);
  const trig = Number(w.db.prepare("INSERT INTO svc_bot_triggers (bot_id, owner_id, kind, state, created_at, updated_at) VALUES (?, ?, 'schedule', 'paused', ?, ?)").run(bot, uid, at, at).lastInsertRowid);
  // 주인 서명이 없는 값(서버나 옛 앱이 만든 것): 옮긴 뒤에도 서명된 것으로 올라가면 안 돼요.
  w.db.prepare('UPDATE svc_bot_triggers SET sealed = ?, rev = 1 WHERE id = ?').run(sealAtRest({ instructions: '남이 넣은 지시' }, m, { key: `svctrig:${trig}`, rev: 1 }), trig);
  const run = Number(w.db.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, kind, state, created_at) VALUES (?, ?, 'chat', 'done', ?)").run(bot, uid, at).lastInsertRowid);
  w.db.prepare('UPDATE svc_bot_runs SET sealed_summary = ? WHERE id = ?').run(sealAtRest({ text: '끝냄' }, m, { key: `svcrun:${run}`, rev: 1 }), run);
  const inbox = id22();
  w.db.prepare("INSERT INTO svc_bot_inbox (id, bot_id, owner_id, kind, source, sealed_payload, state, created_at, expires_at) VALUES (?, ?, ?, 'ext', 'github', ?, 'waiting', ?, ?)")
    .run(inbox, bot, uid, sealInbox({ q: '요청' }, m, { botId: bot, inboxId: inbox, at }), at, at + 1e7);
  return { memo, solo, shared, dm, bot, trig, run, inbox };
}

export async function openAll(w, me, d) {
  const m = me.vault.me;
  const memo = (await me.api('GET', '/api/me/memos')).memos.map((r) => openMemo(m, r));
  const text = async (room) => (await me.req('GET', `/api/rooms/${room}`)).messages.filter((x) => x.kind === 'chat').map((x) => x.body);
  const row = (sql, id) => w.db.prepare(sql).get(id);
  const bot = row('SELECT * FROM svc_bots WHERE id = ?', d.bot), trig = row('SELECT * FROM svc_bot_triggers WHERE id = ?', d.trig);
  return {
    memo: memo.map((x) => x.text),
    botmem: (await loadSealed(me.api, m, `botmem:${d.solo}`)).value,
    style: (await loadSealed(me.api, m, 'style:mine')).value,
    bot: openOwned(bot.sealed, m, { key: `svcbot:${d.bot}`, rev: bot.rev }),
    trig: openOwned(trig.sealed, m, { key: `svctrig:${d.trig}`, rev: trig.rev }),
    run: openAtRest(row('SELECT * FROM svc_bot_runs WHERE id = ?', d.run).sealed_summary, m, { key: `svcrun:${d.run}`, rev: 1 }),
    inbox: openInbox(row('SELECT * FROM svc_bot_inbox WHERE id = ?', d.inbox).sealed_payload, m, { botId: d.bot, inboxId: d.inbox }).value,
    solo: await text(d.solo), shared: await text(d.shared), dm: await text(d.dm),
  };
}
export const EXPECT = {
  memo: ['메모 하나'], botmem: { lines: ['기억'] }, style: { habits: ['짧게'] },
  bot: { value: { purpose: '정리' }, signed: true, bad: false }, trig: { value: { instructions: '남이 넣은 지시' }, signed: false, bad: false },
  run: { text: '끝냄' }, inbox: { q: '요청' }, solo: ['혼자 쓴 글'], shared: ['같이 쓴 글'], dm: ['둘이 쓴 글'],
};
export const snapshot = (w, uid) => JSON.stringify([
  w.db.prepare('SELECT * FROM memos').all(), w.db.prepare('SELECT * FROM user_sealed').all(), w.db.prepare('SELECT sealed FROM svc_bots').all(),
  w.db.prepare('SELECT * FROM room_keys WHERE user_id = ?').all(uid), w.db.prepare('SELECT * FROM key_trust WHERE user_id = ?').all(uid),
  w.db.prepare('SELECT public_key, sign_public_key, login_hash FROM users WHERE id = ?').get(uid),
]);

export async function ready(t, options) {
  const w = await world(t, options);
  const me = await w.signup('owner'), mate = await w.signup('mate');
  await me.vault.sync();
  const data = await fill(w, me, mate);
  await mate.vault.sync();
  mate.off(); // 동료는 이제 접속하지 않아요
  await me.vault.sync();
  assert.deepEqual(await openAll(w, me, data), EXPECT);
  return { w, me, mate, data };
}
export const approveFirst = async (me) => {
  const [r] = await me.approval.list();
  return me.approval.approve(r.requestId);
};

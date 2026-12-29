// Gmail·Calendar 1분 확인(서비스 봇 설계안 4.3 Google "Mac이 1분마다 확인", 결정 18, 9절 PR 12).
// 앱이 켜져 있고 로그인해 있는 동안만 돌아요(로그아웃·다시 로그인 필요면 멈추고, 그동안 외부 이벤트는 다시 로그인할 때까지 쌓이지 않아요).
// 한 번 확인(tick):
//   1. 서버에서 이 Mac 이 실행 Mac 인 봇·켠 Gmail/Calendar 연결·켠 트리거를 읽어요(서버 연결이 지워졌으면 이 Mac 토큰도 폐기).
//   2. Gmail: 저장한 historyId 부터 history.list(messageAdded). 처음이면 지금 historyId 만 적고(옛 메일로 깨우지 않음),
//      404(너무 오래된 기록)면 지금 historyId 로 다시 맞추고 지난 확인 뒤(최대 24시간) 메일을 검색으로 따라잡아요.
//      받은 지 24시간이 지난 메일·초안(DRAFT, 봇이 만든 답장 초안 포함)·이미 본 메일은 빼요. 내가 보낸 메일(SENT·보낸 사람 = 나)은 규칙의 "내 메일 빼기"로 걸러요.
//      규칙의 검색 문법은 Gmail 에 물어(newer_than:2d) 맞는 번호로 봐요.
//   3. Calendar: 캘린더마다 syncToken 으로 바뀐 일정만(처음·410 이면 하루 전부터 전체를 다시). 새 초대는 남이 만든 일정에 내가 아직 답하지 않은 것
//      (지난 확인 뒤 만들어졌거나 바뀐 것만, 한 일정에 한 번). 곧 시작 알림은 규칙의 N분 전 창에 들어온 일정(한 일정·시작 시각에 한 번),
//      Mac 이 꺼진 사이 이미 시작한 일정은 "놓침"으로 감사 기록만(설계안 4.3). 하루 종일 일정은 곧 시작 알림을 하지 않아요.
//   4. 맞은 것마다 자료를 주인 공개 열쇠로 봉해(serviceBotInbox) 서버 대기열에 넣어요(POST /api/svc-bots/:id/google/event, 번호는 해시).
//      한 번에 다 보지 못한 메일과 서버에 잠깐 닿지 못해 보내지 못한 것은 번호만 적어 두었다가(unsent) 다음 확인에서 이어 읽어 같은 요청 번호로 보내요.
//      메일은 앞의 것을 거의 다 볼 때까지 Gmail 기록을 더 읽지 않아서, 밤새 수백 통이 와도 적어 두는 수와 Google 요청이 한꺼번에 커지지 않아요.
//      메일은 받은 지 24시간 안, 일정은 시작하기 전까지만이고, 그사이 봇·트리거를 끄거나 지우거나 계정을 바꾸면 버려요.
//      실행은 기존 실행기(runner.mjs)가 받아 외부 출처 펜스·안전 모드·권한 상한(8단계)으로 돌려요.
// 시험: test/svcGoogle.test.mjs(가짜 Gmail·Calendar)
import crypto from 'node:crypto';
import { sealInbox } from '../../../core/serviceBotInbox.mjs';
import { calendarEventText, calendarSkip, gmailEventText, gmailRuleSkip, googleCan, isInvite, startMs, CALENDAR_EVENT_LABEL } from '../../../core/hookPresets/google.mjs';
import { addressOf, nameOf, parseMessage } from './gmail.mjs';
import { hashId } from './service.mjs';

export const POLL_EVERY_MS = 60e3;
export const CATCHUP_MS = 24 * 3600e3; // 꺼졌다 켜지면 받은 지 24시간 안의 메일만 따라잡아요
const SEEN_KEEP_MS = 3 * 24 * 3600e3;
const NEW_PER_TICK = 50; // 한 번에 읽는 메일. 넘친 것은 다음 확인에서 먼저 온 것부터
const MAIL_WAIT_MAX = 2000; // 적어 두는 메일 번호(약 40KB)
const EVENTS_KEEP_MS = 24 * 3600e3;
const UNSENT_MAX = 100; // 적어 두는 새 초대
const RETRY_PER_TICK = 20; // 다시 보내지 못한 것은 줄 끝으로 가서, 하나가 계속 실패해도 뒤의 것이 막히지 않아요
const BOT_FAILS = 3; // 한 봇에 잇달아 이만큼 넣지 못하면 이번 확인에서는 그 봇의 메일을 더 읽지 않고 남겨 둬요
/**
 * 같은 봇·트리거의 같은 메일·일정은 늘 같은 요청 번호: 답이 끊기거나 이번 확인이 중간에 실패해 다시 보내도 서버가 두 번 받지 않아요.
 * 내 개인 열쇠에서 끌어낸 값으로 셈해요: 일정 번호는 참석자가 모두 알아서, 그것만으로 셈하면 남이 같은 번호를 먼저 써 내 알림을 막을 수 있어요
 */
function requestId(me, botId, trigId, extId) {
  const key = Buffer.from(crypto.hkdfSync('sha256', me.privateKey, Buffer.alloc(0), 'ohabout/svc-google/request/v1', 32));
  return crypto.createHmac('sha256', key).update(`google:${botId}:${trigId}:${extId}`).digest().subarray(0, 16).toString('base64url');
}
/** 서버가 거절한 것이 아니라 지나가는 실패인지(닿지 못함·로그인 갱신 중·잠깐 막힘·서버 고장): 다음 확인에서 다시 보내요 */
const passing = (e) => !e?.status || [401, 408, 425, 429].includes(e.status) || e.status >= 500 || e.code === 'not_room_server';
const targetKey = ({ bot, trig }) => `${bot.id}:${trig.id}`;
const botOf = (key) => key.slice(0, key.indexOf(':'));
/** 적어 둔 것에서 지금도 켜진 봇·트리거의 것만. 규칙을 읽지 못한 봇(unread)의 것은 그대로 두고, 그때 모르는 채 적어 둔 것('봇:*')은 읽게 되면 켜진 트리거로 풀어요 */
const stillOn = (unsent, targets, unread) => {
  const on = targets.map(targetKey);
  const pick = (k) => (unread.has(botOf(k)) ? [k] : on.filter((x) => x === k || (k.endsWith(':*') && botOf(x) === botOf(k))));
  return (unsent || []).map((u) => ({ ...u, to: [...new Set(u.to.flatMap(pick))] })).filter((u) => u.to.length);
};
const newest = (list, max = UNSENT_MAX) => {
  if (list.length <= max) return list;
  const keep = new Set([...list].sort((a, b) => b.at - a.at).slice(0, max));
  return list.filter((u) => keep.has(u));
};
/** 메일 번호는 같은 때·같은 트리거끼리 묶어 적어요. again: 한 번 실패한 것 */
const unpack = (packs) => (packs || []).flatMap(({ ids, id, ...u }) => (ids || [id]).map((x) => ({ id: x, ...u })));
const pack = (list) => {
  const out = [];
  for (const { id, at, to, again } of list) {
    const last = out.at(-1);
    if (last && last.at === at && !last.again === !again && last.to.join() === to.join()) last.ids.push(id);
    else out.push({ at, to, ...(again ? { again: true } : {}), ids: [id] });
  }
  return out;
};

export class GooglePoller {
  /**
   * @param {object} o
   * @param {import('./service.mjs').GoogleService} o.service
   * @param {(m:string,p:string,b?:any)=>Promise<any>} o.api 방 서버
   * @param {() => object|null} o.me 내 열쇠(봉하기)
   * @param {() => string} o.device
   * @param {() => string} [o.tz] 이 Mac 시간대(일정 시각 글)
   */
  constructor({ service, api, me, device, tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul', now = Date.now, everyMs = POLL_EVERY_MS, log = { info() {}, warn() {} } }) {
    Object.assign(this, { service, api, me, device, tz, now, everyMs, log });
    this.timer = null;
    this.enabled = false;
    this.running = null;
    this.last = { at: null, error: '', queued: 0 };
  }

  /** 로그인한 사람(서비스 봇·외부 연결이 켜진 서버만). null 이면 멈춤 */
  setUser(user) {
    const on = !!user && user.features?.serviceBots === true;
    clearInterval(this.timer);
    this.timer = null;
    this.enabled = on;
    if (!on) return;
    this.timer = setInterval(() => { void this.tick(); }, this.everyMs);
    this.timer.unref?.();
    setTimeout(() => { void this.tick(); }, 3000).unref?.();
  }
  stop() { this.setUser(null); }

  /** 한 번 확인(겹치면 앞 것을 기다려요). → { queued, skipped } */
  tick() {
    if (!this.enabled) return Promise.resolve({ queued: 0, skipped: 'off' });
    if (this.running) return this.running;
    this.running = this.#tick().catch((e) => {
      this.last = { at: new Date(this.now()).toISOString(), error: e?.message || String(e), queued: 0 };
      if (e?.code !== 'relogin') this.log.warn('google', 'Gmail·Calendar 를 확인하지 못했어요', e); // hangul-ok: log
      return { queued: 0, skipped: e?.code || 'error' };
    }).finally(() => { this.running = null; });
    return this.running;
  }

  /** → { targets: 켜진 봇·트리거, unread: 규칙을 읽지 못한 봇 번호 } */
  async #targets(connId) {
    const { bots = [] } = await this.api('GET', '/api/svc-bots');
    const targets = [];
    const unread = new Set();
    for (const bot of bots.filter((b) => b.hostDevice === this.device() && b.state === 'on')) {
      // 방 서버에 닿지 못하면 이번 확인을 그만둬요. 그 봇에서만 나는 서버 오류면 그 봇만 건너뛰고, 그사이의 메일·초대는 적어 두었다가 규칙을 읽게 되면 보내요
      const none = (e) => {
        if (!passing(e)) return {};
        if (!(e.status >= 500) || e.code === 'not_room_server') throw e;
        unread.add(String(bot.id));
        return {};
      };
      const { connectors = [] } = await this.api('GET', `/api/svc-bots/${bot.id}/connectors`).catch(none);
      const on = connectors.filter((k) => ['gmail', 'calendar'].includes(k.provider) && k.state === 'on' && k.connectionId === connId && ['ok', 'expiring'].includes(k.status));
      if (!on.length) continue;
      const { triggers = [] } = await this.api('GET', `/api/svc-bots/${bot.id}/triggers`).catch(none);
      for (const t of triggers) {
        if (t.state !== 'on' || t.connectorId !== connId || !on.some((k) => k.provider === t.kind)) continue;
        targets.push({ bot, trig: t, flags: on.find((k) => k.provider === t.kind)?.scopes || [] });
      }
    }
    return { targets, unread };
  }

  async #tick() {
    let st = await this.service.status();
    if (st.connected && !st.connId) { await this.service.announceAgain(); st = await this.service.status(); }
    if (!st.connected && !this.orphanChecked) {
      // 서버에는 이 Mac 의 Google 연결이 있는데 키체인에 토큰이 없으면(키체인 열쇠가 바뀜·앱 자료 지움) "다시 로그인 필요"로 알려요(한 번)
      this.orphanChecked = true;
      const mine = await this.api('GET', '/api/svc-connect').then((r) => r.mine || [], () => []);
      for (const c of mine.filter((x) => x.provider === 'google' && x.baseUrl === this.device() && x.state === 'ok')) {
        await this.api('POST', `/api/svc-connect/google/${c.id}/state`, { state: 'relogin', error: '이 Mac 에서 Google 토큰을 찾지 못했어요. 다시 로그인해 주세요.' }).catch(() => {}); // hangul-ok: error text sent to the server and shown on the owner's other devices
      }
    }
    if (st.connected) this.orphanChecked = false;
    if (!st.connected || !st.connId) return { queued: 0, skipped: st.relogin ? 'relogin' : 'not_connected' };
    // 서버(폰 [끊기] 등)에서 연결이 지워졌으면 이 Mac 의 토큰도 폐기해요. 다시 로그인이 필요한 때도 봐요: 남은 토큰 때문에 끊긴 것이 이어진 것처럼 보이지 않게
    let mine;
    try { mine = (await this.api('GET', '/api/svc-connect')).mine || []; } catch { return { queued: 0, skipped: 'server' }; }
    if (!mine.some((c) => c.id === st.connId)) { await this.service.dropped(st.connId); return { queued: 0, skipped: 'dropped' }; }
    if (st.relogin) return { queued: 0, skipped: 'relogin' };
    if (!this.me()) return { queued: 0, skipped: 'keys' };
    const { targets, unread } = await this.#targets(st.connId);
    this.limited = false;
    this.fails = new Map(); // 봇 번호 → 잇달아 넣지 못한 수
    const poll = await this.service.pollState();
    const now = this.now();
    let queued = 0;
    const gmailT = targets.filter((x) => x.trig.kind === 'gmail');
    const calT = targets.filter((x) => x.trig.kind === 'calendar');
    // 허락받은 것만 봐요(이메일만, 또는 일정만 연결했을 수 있어요)
    const gmail = !googleCan(st.scopes, { mail: true }) ? poll.gmail : await this.#gmail(poll.gmail || {}, gmailT, unread, st, now, (n) => { queued += n; });
    await this.service.savePoll((p) => ({ ...p, gmail }), st.connId); // 일정을 읽지 못해도 이미 본 메일을 다시 보지 않게
    const calendar = !googleCan(st.scopes, { calendar: true }) ? poll.calendar : await this.#calendar(poll.calendar || {}, calT, unread, now, (n) => { queued += n; });
    await this.service.savePoll((p) => ({ ...p, gmail, calendar }), st.connId);
    this.last = { at: new Date(now).toISOString(), error: '', queued };
    return { queued };
  }

  // ---------- Gmail

  async #gmail(g, targets, unread, st, now, count) {
    const seen = Object.fromEntries(Object.entries(g.seen || {}).filter(([, at]) => now - at < SEEN_KEEP_MS));
    const prevPoll = g.lastPollAt || 0;
    const gm = this.service.gmail;
    // 규칙이 없어도 위치는 따라가요(나중에 켠 규칙이 옛 메일로 깨지 않게)
    if (!g.historyId) {
      const p = await gm.profile();
      return { historyId: String(p.historyId), lastPollAt: now, seen };
    }
    const all = [...targets.map(targetKey), ...[...unread].map((id) => `${id}:*`)];
    const known = (u) => u.to.some((k) => !unread.has(botOf(k)));
    const waiting = stillOn(unpack(g.unsent), targets, unread).filter((u) => now - u.at <= CATCHUP_MS); // 지난번에 다 보지 못했거나 보내지 못한 것
    let ids = [];
    let historyId = g.historyId;
    let lastPollAt = prevPoll;
    // 볼 것이 이번 몫보다 많이 남았으면 기록은 더 읽지 않고 자리를 그대로 둬요
    if (waiting.filter((u) => !u.again && known(u)).length < NEW_PER_TICK) {
      try {
        const h = await gm.history(g.historyId);
        ids = h.ids;
        historyId = all.length ? h.historyId : h.latest;
        if (!h.more || !all.length) lastPollAt = now;
      } catch (e) {
        if (e?.code !== 'history_gone') throw e;
        // 너무 오래된 기록: 지금 위치로 다시 맞추고, 지난 확인 뒤(최대 24시간) 메일을 검색으로 따라잡아요
        historyId = String((await gm.profile()).historyId);
        const after = Math.floor(Math.max(prevPoll || now - CATCHUP_MS, now - CATCHUP_MS) / 1000);
        ids = (await gm.list(`after:${after} -in:drafts`, { max: MAIL_WAIT_MAX })).reverse(); // 먼저 온 것부터
        lastPollAt = now;
        this.log.info('google', 'Gmail 기록 번호가 오래돼 다시 맞췄어요'); // hangul-ok: log
      }
    }
    for (const m of ids) {
      if (seen[m.id] || (m.labelIds || []).includes('DRAFT')) continue;
      seen[m.id] = now;
      if (all.length) waiting.push({ id: m.id, at: now, to: all });
    }
    const queryHits = new Map(); // 규칙 검색 → 맞는 번호
    const me = (st.email || '').toLowerCase();
    const unsent = []; // 다음 확인에서 볼 것
    const again = []; // 이번에 실패한 것: 줄 끝으로
    const left = { new: NEW_PER_TICK, again: RETRY_PER_TICK };
    for (const ref of [...waiting.filter((u) => !u.again), ...waiting.filter((u) => u.again)]) {
      const stuck = (id) => this.limited || this.fails.get(id) >= BOT_FAILS;
      const to = targets.filter((x) => ref.to.includes(targetKey(x)) && !stuck(x.bot.id));
      const kind = ref.again ? 'again' : 'new';
      const keep = !to.length || !left[kind] ? ref.to : ref.to.filter((k) => !to.some((x) => targetKey(x) === k));
      if (keep.length) unsent.push({ ...ref, to: keep });
      if (keep === ref.to) continue;
      left[kind] -= 1;
      let m;
      try { m = parseMessage(await gm.get(ref.id, 'full')); } catch (e) {
        if (e?.status === 404) continue;
        if (!e?.status || [401, 429].includes(e.status)) throw e;
        again.push({ id: ref.id, at: ref.at, to: to.map(targetKey), again: true }); // 이 메일만 읽지 못함
        continue;
      }
      if (m.labelIds.includes('DRAFT')) continue;
      if (m.internalDate && now - m.internalDate > CATCHUP_MS) continue; // 24시간 지난 메일은 따라잡지 않아요
      const own = m.labelIds.includes('SENT') || (!!me && addressOf(m.from) === me);
      const failed = [];
      for (const { bot, trig } of to) {
        const rule = trig.events || {};
        let matchedQuery = true;
        if (rule.query) {
          if (!queryHits.has(rule.query)) queryHits.set(rule.query, new Set((await gm.list(`(${rule.query}) newer_than:2d`, { max: MAIL_WAIT_MAX })).map((x) => x.id)));
          matchedQuery = queryHits.get(rule.query).has(m.id);
        }
        if (gmailRuleSkip(rule, { labelIds: m.labelIds, own }, { matchedQuery })) continue;
        const t = gmailEventText(m);
        const payload = {
          source: 'gmail', kind: 'event', event: 'mail', text: t.text, rawText: t.rawText, rawL10n: t.rawL10n, action: trig.action, extUser: { name: nameOf(m.from) },
          ref: { label: t.label, l10n: t.labelL10n, thread: m.threadId, target: { id: m.id, threadId: m.threadId } },
        };
        const sent = await this.#send(bot, trig, payload, { thread: `gmail:${m.threadId}`, extId: `gmail:${m.id}`, event: 'mail' });
        if (sent === 'queued') count(1);
        if (sent === 'again') failed.push(targetKey({ bot, trig }));
      }
      if (failed.length) again.push({ id: m.id, at: ref.at, to: failed, again: true });
    }
    const rest = newest([...unsent, ...again], MAIL_WAIT_MAX);
    return { historyId, lastPollAt, seen, ...(rest.length ? { unsent: pack(rest) } : {}) };
  }

  // ---------- Calendar

  async #calendar(c, targets, unread, now, count) {
    const prevPoll = c.lastPollAt || now;
    const reminded = Object.fromEntries(Object.entries(c.reminded || {}).filter(([, at]) => now - at < 3 * 24 * 3600e3));
    const invited = Object.fromEntries(Object.entries(c.invited || {}).filter(([, at]) => now - at < 30 * 24 * 3600e3));
    // 규칙을 읽지 못한 봇이 있으면 어느 캘린더를 보던 것인지 몰라 지난번에 본 것을 모두 이어 봐요
    const want = [...new Set([...targets.flatMap(({ trig }) => trig.events?.calendars?.length ? trig.events.calendars : ['primary']), ...(unread.size ? Object.keys(c.cals || {}) : [])])];
    const cals = {};
    const changed = []; // [{ calId, ev }] 이번에 바뀐 일정
    const cal = this.service.calendar;
    for (const id of want) {
      const cur = c.cals?.[id] || { syncToken: '', events: {} };
      const events = { ...(cur.events || {}) };
      let r;
      let baseline = !cur.syncToken;
      try {
        r = await cal.sync(id, cur.syncToken ? { syncToken: cur.syncToken } : { timeMin: new Date(now - 24 * 3600e3).toISOString() });
      } catch (e) {
        if (e?.code !== 'sync_gone') throw e;
        this.log.info('google', 'Calendar 맞추기 표가 끝나 처음부터 다시 맞춰요'); // hangul-ok: log
        baseline = false; // 다시 맞출 때 지난 확인 뒤 만들어진 초대는 알려요(만든 시각으로 봄)
        for (const k of Object.keys(events)) delete events[k];
        r = await cal.sync(id, { timeMin: new Date(now - 24 * 3600e3).toISOString() });
      }
      for (const ev of r.events) {
        if (ev.status === 'cancelled') { delete events[ev.id]; continue; }
        events[ev.id] = slim(ev);
        if (!baseline) changed.push({ calId: id, ev });
      }
      // 끝난 지 하루 지난 일정은 버려요
      for (const [k, ev] of Object.entries(events)) { const s = startMs(ev); if (s !== null && now - s > EVENTS_KEEP_MS) delete events[k]; }
      cals[id] = { syncToken: r.syncToken || cur.syncToken, events };
    }
    const offline = now - prevPoll > 3 * this.everyMs; // Mac 이 꺼져 있었음
    // 새 초대
    const known = (u) => u.to.some((k) => !unread.has(botOf(k)));
    const kept = stillOn(c.unsent, targets, unread);
    const late = kept.filter(known);
    const unsent = [...kept.filter((u) => !known(u)), ...late.slice(RETRY_PER_TICK)];
    const invite = async (calId, ev, at, to, left = []) => {
      for (const { bot, trig } of to) {
        if (calendarSkip(trig.events, ev, { kind: 'invite', calendarId: calId })) continue;
        const sent = await this.#send(bot, trig, this.#calPayload(ev, calId, 'invite', trig), { thread: `calendar:${calId}:${ev.id}`, extId: `invite:${calId}:${ev.id}`, event: 'invite' });
        if (sent === 'queued') count(1);
        if (sent === 'again') left.push(targetKey({ bot, trig }));
      }
      if (left.length) unsent.push({ calId, id: ev.id, at, to: left });
    };
    for (const u of late.slice(0, RETRY_PER_TICK)) {
      const ev = cals[u.calId]?.events[u.id];
      if (ev && isInvite(ev) && now < (startMs(ev) ?? Date.parse(`${ev.start?.date}T00:00`))) await invite(u.calId, ev, u.at, targets.filter((x) => u.to.includes(targetKey(x))), u.to.filter((k) => unread.has(botOf(k))));
    }
    for (const { calId, ev } of changed) {
      if (!isInvite(ev) || invited[ev.id]) continue;
      const fresh = Date.parse(ev.created || ev.updated || '') >= prevPoll - 2 * this.everyMs || !ev.created;
      if (!fresh) continue;
      invited[ev.id] = now;
      await invite(calId, ev, now, targets, [...unread].map((id) => `${id}:*`));
    }
    // 곧 시작할 일정
    for (const { bot, trig } of targets) {
      const r = trig.events || {};
      if (r.soon === false) continue;
      const minutes = r.minutes || 10;
      for (const calId of (r.calendars?.length ? r.calendars : ['primary'])) {
        for (const ev of Object.values(cals[calId]?.events || {})) {
          const s = startMs(ev);
          if (s === null) continue;
          const key = `${trig.id}:${calId}:${ev.id}:${s}`;
          if (reminded[key]) continue;
          const due = s - minutes * 60e3;
          if (now >= due && now < s) {
            const skip = calendarSkip(r, ev, { kind: 'soon', calendarId: calId });
            const sent = skip ? '' : await this.#send(bot, trig, this.#calPayload(ev, calId, 'soon', trig, Math.max(1, Math.round((s - now) / 60e3))), { thread: `calendar:${calId}:${ev.id}`, extId: `soon:${calId}:${ev.id}:${s}`, event: 'soon' });
            if (sent === 'queued') count(1);
            if (sent !== 'again') reminded[key] = now; // 보내지 못했으면 시작하기 전까지 다음 확인에서 다시 보내요
          } else if (now >= s && s > prevPoll && offline) {
            // Mac 이 꺼진 사이 이미 시작한 일정: "놓침"만 남겨요
            reminded[key] = now;
            if (calendarSkip(r, ev, { kind: 'soon', calendarId: calId })) continue;
            await this.api('POST', `/api/svc-bots/${bot.id}/google/event`, { provider: 'calendar', device: this.device(), triggerId: trig.id, thread: hashId(`calendar:${calId}:${ev.id}`), extId: hashId(`soon:${calId}:${ev.id}:${s}`), event: 'soon', missed: true })
              .catch((e) => this.log.warn('google', '놓친 일정을 알리지 못했어요', e)); // hangul-ok: log
          }
        }
      }
    }
    return { lastPollAt: now, cals, reminded, invited, ...(unsent.length ? { unsent: newest(unsent) } : {}) };
  }

  #calPayload(ev, calendarId, kind, trig, minutes = 0) {
    const t = calendarEventText(ev, { kind, tz: this.tz(), minutes });
    return {
      source: 'calendar', kind: 'event', event: kind, text: t.text, rawText: t.rawText, rawL10n: t.rawL10n, action: trig.action, extUser: { name: ev.organizer?.displayName || ev.organizer?.email || '' },
      ref: { label: t.label, l10n: t.labelL10n, thread: `${calendarId}:${ev.id}`, target: { calendarId, eventId: ev.id } }, eventLabel: CALENDAR_EVENT_LABEL[kind],
    };
  }

  /** 봉해 서버 대기열에. → 'queued' 넣음 · 'again' 닿지 못함(다음 확인에서 다시) · '' 넣지 않음(이미 받음·거절) */
  async #send(bot, trig, payload, { thread, extId, event }) {
    const me = this.me();
    if (!me || this.limited) return 'again';
    const inboxId = requestId(me, bot.id, trig.id, extId);
    const sealed = sealInbox(payload, me, { botId: bot.id, inboxId, at: this.now() });
    try {
      const r = await this.api('POST', `/api/svc-bots/${bot.id}/google/event`, {
        provider: trig.kind, device: this.device(), triggerId: trig.id, inboxId, sealed, thread: hashId(thread), extId: hashId(extId), event,
      });
      this.fails.delete(bot.id);
      if (r?.result === 'rate') { this.limited = true; return 'again'; } // 1분에 받는 수를 넘겨 받지 않음
      return r?.result === 'queued' ? 'queued' : '';
    } catch (e) {
      if (passing(e)) this.fails.set(bot.id, (this.fails.get(bot.id) || 0) + 1); else this.fails.delete(bot.id);
      if (e?.code === 'bad_request_id') return ''; // 이미 받은 메일·일정
      if (e?.status === 429) this.limited = true; // 너무 자주 보냄: 이번 확인에서는 더 보내지 않아요
      this.log.warn('google', `${trig.kind === 'gmail' ? 'Gmail' : 'Calendar'} 이벤트를 대기열에 넣지 못했어요`, e); // hangul-ok: log
      return passing(e) ? 'again' : '';
    }
  }
}

/** 일정에서 규칙·글에 쓰는 칸만(키체인에 둠) */
function slim(ev) {
  return {
    id: ev.id, status: ev.status, summary: ev.summary || '', description: String(ev.description || '').slice(0, 4000), location: ev.location || '', htmlLink: ev.htmlLink || '',
    start: ev.start || {}, end: ev.end || {}, created: ev.created || '', updated: ev.updated || '', hangoutLink: ev.hangoutLink || '',
    conferenceData: ev.conferenceData?.entryPoints?.length ? { entryPoints: ev.conferenceData.entryPoints.slice(0, 3).map((p) => ({ uri: p.uri, entryPointType: p.entryPointType })) } : undefined,
    organizer: ev.organizer ? { email: ev.organizer.email, displayName: ev.organizer.displayName, self: !!ev.organizer.self } : undefined,
    creator: ev.creator ? { email: ev.creator.email, self: !!ev.creator.self } : undefined,
    attendees: (ev.attendees || []).slice(0, 100).map((a) => ({ email: a.email, displayName: a.displayName, self: !!a.self, resource: !!a.resource, responseStatus: a.responseStatus })),
  };
}

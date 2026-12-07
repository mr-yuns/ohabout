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
//      실행은 기존 실행기(runner.mjs)가 받아 외부 출처 펜스·안전 모드·권한 상한(8단계)으로 돌려요.
// 시험: test/svcGoogle.test.mjs(가짜 Gmail·Calendar)
import { sealInbox } from '../../../core/serviceBotInbox.mjs';
import { newRemoteId } from '../../../core/remote.mjs';
import { calendarEventText, calendarSkip, gmailEventText, gmailRuleSkip, isInvite, startMs, CALENDAR_EVENT_LABEL } from '../../../core/hookPresets/google.mjs';
import { addressOf, nameOf, parseMessage } from './gmail.mjs';
import { hashId } from './service.mjs';

export const POLL_EVERY_MS = 60e3;
export const CATCHUP_MS = 24 * 3600e3; // 꺼졌다 켜지면 받은 지 24시간 안의 메일만 따라잡아요
const SEEN_KEEP_MS = 3 * 24 * 3600e3;
const NEW_PER_TICK = 50;
const EVENTS_KEEP_MS = 24 * 3600e3;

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

  async #targets(connId) {
    const { bots = [] } = await this.api('GET', '/api/svc-bots');
    const out = [];
    for (const bot of bots.filter((b) => b.hostDevice === this.device() && b.state === 'on')) {
      const { connectors = [] } = await this.api('GET', `/api/svc-bots/${bot.id}/connectors`).catch(() => ({}));
      const on = connectors.filter((k) => ['gmail', 'calendar'].includes(k.provider) && k.state === 'on' && k.connectionId === connId && ['ok', 'expiring'].includes(k.status));
      if (!on.length) continue;
      const { triggers = [] } = await this.api('GET', `/api/svc-bots/${bot.id}/triggers`).catch(() => ({}));
      for (const t of triggers) {
        if (t.state !== 'on' || t.connectorId !== connId || !on.some((k) => k.provider === t.kind)) continue;
        out.push({ bot, trig: t, flags: on.find((k) => k.provider === t.kind)?.scopes || [] });
      }
    }
    return out;
  }

  async #tick() {
    const st = await this.service.status();
    if (!st.connected && !this.orphanChecked) {
      // 서버에는 이 Mac 의 Google 연결이 있는데 키체인에 토큰이 없으면(키체인 열쇠가 바뀜·앱 자료 지움) "다시 로그인 필요"로 알려요(한 번)
      this.orphanChecked = true;
      const mine = await this.api('GET', '/api/svc-connect').then((r) => r.mine || [], () => []);
      for (const c of mine.filter((x) => x.provider === 'google' && x.baseUrl === this.device() && x.state === 'ok')) {
        await this.api('POST', `/api/svc-connect/google/${c.id}/state`, { state: 'relogin', error: '이 Mac 에서 Google 토큰을 찾지 못했어요. 다시 로그인해 주세요.' }).catch(() => {}); // hangul-ok: error text sent to the server and shown on the owner's other devices
      }
    }
    if (st.connected) this.orphanChecked = false;
    if (!st.connected || st.relogin || !st.connId) return { queued: 0, skipped: st.relogin ? 'relogin' : 'not_connected' };
    if (!this.me()) return { queued: 0, skipped: 'keys' };
    // 서버(폰 [끊기] 등)에서 연결이 지워졌으면 이 Mac 의 토큰도 폐기해요
    let mine;
    try { mine = (await this.api('GET', '/api/svc-connect')).mine || []; } catch { return { queued: 0, skipped: 'server' }; }
    if (!mine.some((c) => c.id === st.connId)) { await this.service.dropped(); return { queued: 0, skipped: 'dropped' }; }
    const targets = await this.#targets(st.connId);
    const poll = await this.service.pollState();
    const now = this.now();
    let queued = 0;
    const gmailT = targets.filter((x) => x.trig.kind === 'gmail');
    const calT = targets.filter((x) => x.trig.kind === 'calendar');
    const gmail = await this.#gmail(poll.gmail || {}, gmailT, st, now, (n) => { queued += n; });
    const calendar = await this.#calendar(poll.calendar || {}, calT, now, (n) => { queued += n; });
    await this.service.savePoll((p) => ({ ...p, gmail, calendar }));
    this.last = { at: new Date(now).toISOString(), error: '', queued };
    return { queued };
  }

  // ---------- Gmail

  async #gmail(g, targets, st, now, count) {
    const seen = Object.fromEntries(Object.entries(g.seen || {}).filter(([, at]) => now - at < SEEN_KEEP_MS));
    const prevPoll = g.lastPollAt || 0;
    const gm = this.service.gmail;
    // 규칙이 없어도 위치는 따라가요(나중에 켠 규칙이 옛 메일로 깨지 않게)
    if (!g.historyId) {
      const p = await gm.profile();
      return { historyId: String(p.historyId), lastPollAt: now, seen };
    }
    let ids;
    let historyId = g.historyId;
    try {
      const h = await gm.history(g.historyId);
      ids = h.ids;
      historyId = h.historyId;
    } catch (e) {
      if (e?.code !== 'history_gone') throw e;
      // 너무 오래된 기록: 지금 위치로 다시 맞추고, 지난 확인 뒤(최대 24시간) 메일을 검색으로 따라잡아요
      historyId = String((await gm.profile()).historyId);
      const after = Math.floor(Math.max(prevPoll || now - CATCHUP_MS, now - CATCHUP_MS) / 1000);
      ids = (await gm.list(`after:${after} -in:drafts`, { max: 200 })).map((m) => ({ ...m, labelIds: [] }));
      this.log.info('google', 'Gmail 기록 번호가 오래돼 다시 맞췄어요'); // hangul-ok: log
    }
    const fresh = ids.filter((m) => !seen[m.id] && !(m.labelIds || []).includes('DRAFT')).slice(0, NEW_PER_TICK);
    if (!fresh.length || !targets.length) {
      for (const m of fresh) seen[m.id] = now;
      return { historyId, lastPollAt: now, seen };
    }
    const queryHits = new Map(); // 규칙 검색 → 맞는 번호
    const me = (st.email || '').toLowerCase();
    for (const ref of fresh) {
      seen[ref.id] = now;
      let m;
      try { m = parseMessage(await gm.get(ref.id, 'full')); } catch (e) { if (e?.status === 404) continue; throw e; }
      if (m.labelIds.includes('DRAFT')) continue;
      if (m.internalDate && now - m.internalDate > CATCHUP_MS) continue; // 24시간 지난 메일은 따라잡지 않아요
      const own = m.labelIds.includes('SENT') || (!!me && addressOf(m.from) === me);
      for (const { bot, trig } of targets) {
        const rule = trig.events || {};
        let matchedQuery = true;
        if (rule.query) {
          if (!queryHits.has(rule.query)) queryHits.set(rule.query, new Set((await gm.list(`(${rule.query}) newer_than:2d`, { max: 200 })).map((x) => x.id)));
          matchedQuery = queryHits.get(rule.query).has(m.id);
        }
        if (gmailRuleSkip(rule, { labelIds: m.labelIds, own }, { matchedQuery })) continue;
        const t = gmailEventText(m);
        const payload = {
          source: 'gmail', kind: 'event', event: 'mail', text: t.text, rawText: t.rawText, rawL10n: t.rawL10n, action: trig.action, extUser: { name: nameOf(m.from) },
          ref: { label: t.label, l10n: t.labelL10n, thread: m.threadId, target: { id: m.id, threadId: m.threadId } },
        };
        if (await this.#send(bot, trig, payload, { thread: `gmail:${m.threadId}`, extId: `gmail:${m.id}`, event: 'mail' })) count(1);
      }
    }
    return { historyId, lastPollAt: now, seen };
  }

  // ---------- Calendar

  async #calendar(c, targets, now, count) {
    const prevPoll = c.lastPollAt || now;
    const reminded = Object.fromEntries(Object.entries(c.reminded || {}).filter(([, at]) => now - at < 3 * 24 * 3600e3));
    const invited = Object.fromEntries(Object.entries(c.invited || {}).filter(([, at]) => now - at < 30 * 24 * 3600e3));
    const want = [...new Set(targets.flatMap(({ trig }) => trig.events?.calendars?.length ? trig.events.calendars : ['primary']))];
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
    for (const { calId, ev } of changed) {
      if (!isInvite(ev) || invited[ev.id]) continue;
      const fresh = Date.parse(ev.created || ev.updated || '') >= prevPoll - 2 * this.everyMs || !ev.created;
      if (!fresh) continue;
      invited[ev.id] = now;
      for (const { bot, trig } of targets) {
        if (calendarSkip(trig.events, ev, { kind: 'invite', calendarId: calId })) continue;
        if (await this.#send(bot, trig, this.#calPayload(ev, calId, 'invite', trig), { thread: `calendar:${calId}:${ev.id}`, extId: `invite:${calId}:${ev.id}`, event: 'invite' })) count(1);
      }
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
            reminded[key] = now;
            if (calendarSkip(r, ev, { kind: 'soon', calendarId: calId })) continue;
            if (await this.#send(bot, trig, this.#calPayload(ev, calId, 'soon', trig, Math.max(1, Math.round((s - now) / 60e3))), { thread: `calendar:${calId}:${ev.id}`, extId: `soon:${calId}:${ev.id}:${s}`, event: 'soon' })) count(1);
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
    return { lastPollAt: now, cals, reminded, invited };
  }

  #calPayload(ev, calendarId, kind, trig, minutes = 0) {
    const t = calendarEventText(ev, { kind, tz: this.tz(), minutes });
    return {
      source: 'calendar', kind: 'event', event: kind, text: t.text, rawText: t.rawText, rawL10n: t.rawL10n, action: trig.action, extUser: { name: ev.organizer?.displayName || ev.organizer?.email || '' },
      ref: { label: t.label, l10n: t.labelL10n, thread: `${calendarId}:${ev.id}`, target: { calendarId, eventId: ev.id } }, eventLabel: CALENDAR_EVENT_LABEL[kind],
    };
  }

  /** 봉해 서버 대기열에. → 넣었으면 true */
  async #send(bot, trig, payload, { thread, extId, event }) {
    const me = this.me();
    if (!me) return false;
    const inboxId = newRemoteId();
    const sealed = sealInbox(payload, me, { botId: bot.id, inboxId, at: this.now() });
    try {
      const r = await this.api('POST', `/api/svc-bots/${bot.id}/google/event`, {
        provider: trig.kind, device: this.device(), triggerId: trig.id, inboxId, sealed, thread: hashId(thread), extId: hashId(extId), event,
      });
      return r?.result === 'queued';
    } catch (e) {
      this.log.warn('google', `${trig.kind === 'gmail' ? 'Gmail' : 'Calendar'} 이벤트를 대기열에 넣지 못했어요`, e); // hangul-ok: log
      return false;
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

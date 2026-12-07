import { t } from '../../../core/i18n/index.mjs';
import { localError } from '../../localError.mjs';
// Google Calendar REST(서비스 봇 설계안 4.3 Google·4.4, 9절 PR 12). 토큰은 req(service.mjs)가 다뤄요.
//   calendarApi(req)  캘린더 목록 · 둘러보기의 앞으로 일정(upcoming) · events.list(처음은 하루 전부터 전체, 다음부터 syncToken 으로 바뀐 것만) · 일정 설명에 메모 더하기(일정 고치기 허용일 때만)
// syncToken 이 끝났으면(410 Gone) code sync_gone 으로 알려요(poller 가 처음부터 다시 맞춰요).
const enc = encodeURIComponent;

export function calendarApi(req, base) {
  const u = (path, q = {}) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
    const qs = s.toString();
    return `${base}${path}${qs ? `?${qs}` : ''}`;
  };
  return {
    async calendars() {
      const r = await req('GET', u('/users/me/calendarList', { maxResults: 250 }));
      return (r.items || []).map((c) => ({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: !!c.primary, role: c.accessRole || '' }));
    },
    /**
     * 일정 맞추기. syncToken 이 없으면 timeMin 부터 전체(singleEvents), 있으면 바뀐 것만. → { events, syncToken }
     * 410 → code sync_gone
     */
    async sync(calendarId, { syncToken = '', timeMin = '', maxPages = 10 } = {}) {
      const events = [];
      let pageToken = '';
      let next = '';
      for (let i = 0; i < maxPages; i++) {
        const q = syncToken ? { syncToken, pageToken, maxResults: 250, showDeleted: true } : { timeMin, singleEvents: true, showDeleted: true, maxResults: 250, pageToken };
        let r;
        try {
          r = await req('GET', u(`/calendars/${enc(calendarId)}/events`, q));
        } catch (e) {
          if (e?.status === 410) throw Object.assign(localError(t('main.calendar.calendarSyncTokenHas')), { code: 'sync_gone', status: 410 });
          throw e;
        }
        events.push(...(r.items || []));
        if (r.nextSyncToken) next = r.nextSyncToken;
        if (!r.nextPageToken) break;
        pageToken = r.nextPageToken;
      }
      return { events, syncToken: next };
    },
    /** 둘러보기(PR 13): timeMin~timeMax 의 일정(시작 순, 읽기만) */
    async upcoming(calendarId, { timeMin, timeMax, max = 20 }) {
      const r = await req('GET', u(`/calendars/${enc(calendarId)}/events`, { timeMin, timeMax, singleEvents: true, orderBy: 'startTime', maxResults: max }));
      return r.items || [];
    },
    get: (calendarId, eventId) => req('GET', u(`/calendars/${enc(calendarId)}/events/${enc(eventId)}`)),
    /**
     * 일정 설명 끝에 메모 더하기(참석자에게 알리지 않음: sendUpdates=none).
     * 내가 만든 일정(organizer.self)에만 써요(보안 리뷰 M3): 남이 만든 일정은 참석자가 고친 설명이 초대한 쪽에 보일 수 있어요. 아니면 code not_organizer.
     */
    async appendNote(calendarId, eventId, note) {
      const ev = await req('GET', u(`/calendars/${enc(calendarId)}/events/${enc(eventId)}`));
      if (ev?.organizer?.self !== true) throw Object.assign(localError(t('main.calendar.eventWasntCreatedSo')), { code: 'not_organizer' });
      const description = [String(ev.description || '').trim(), String(note || '').trim()].filter(Boolean).join('\n\n').slice(0, 8000);
      return req('PATCH', u(`/calendars/${enc(calendarId)}/events/${enc(eventId)}`, { sendUpdates: 'none' }), { description });
    },
  };
}

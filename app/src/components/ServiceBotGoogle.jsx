import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BusyButton, ErrorLine, Icon, Select } from '../ui.jsx';
import { CheckLine, ListInput, PickChips, useBusy } from './ServiceBotParts.jsx';
import { SOON_MINUTES } from '../../core/hookPresets/google.mjs';
import { mailFields, mailQuery } from '../lib/ruleText.js';
import { useSvcRead } from '../lib/svcRead.js';
import { useT } from '../lib/i18n.jsx';
import { Waiting } from './SvcWiz.jsx';
import { useGoogleLogin } from './SvcGoogleLogin.jsx';
import SvcConnect from './SvcConnect.jsx';

// Google(Gmail·Google Calendar) 연결 자료와 자동 실행의 메일·일정 칸(서비스 봇 설계안 4.3 Google).
// 토큰은 이 Mac 키체인에만 있어서 화면은 메인 프로세스(serviceBots/google/)에 물어요(window.room.svcGoogle*). 서버에는 이메일·연결한 Mac·상태만 있어요.
// 연결하는 창은 SvcConnect.jsx, Google 앱 만들기는 SvcGoogleSetup.jsx, 연결한 것의 화면은 SvcConnList.jsx 예요.

/** 이 Mac 의 Google 상태와 서버의 내 Google 연결 */
export function useGoogle(enabled) {
  const mac = useSvcRead('google:mac', async () => (await window.room.svcGoogleStatus?.()) || null, { on: enabled, watch: () => false });
  const list = useSvcRead('google:server', () => window.room.api('GET', '/api/svc-connect'), { on: enabled });
  const st = mac.data;
  const loadMac = mac.load;
  const loadList = list.load;
  const load = useCallback(() => Promise.all([loadMac(), loadList()]), [loadMac, loadList]);
  useEffect(() => (enabled ? window.room.onSvcGoogleChanged?.(() => { void load(); }) : undefined), [enabled, load]);
  const server = (list.data?.mine || []).filter((x) => x.provider === 'google');
  const here = st ? server.find((c) => c.google?.device === st.device) || null : null;
  return { st, server, here, others: st ? server.filter((c) => c !== here) : [], error: mac.error || list.error, load };
}

/**
 * 하던 일 도중에 Google 에 더 허락받기(브라우저). ask({ draft: true }) → 허락받았으면 true, 그만뒀으면 false, 그 밖은 오류를 던져요.
 * wait: 기다리는 동안 보일 줄([다시 열기]·[그만두기]). 화면을 떠나면 로그인도 그만둬요.
 * 다른 계정으로 바꿨으면 이 봇의 연결도 끊겨서, 이어 하지 않고 먼저 연결하라고 던져요(새 계정의 메일·일정은 봇에서 다시 연결해야 읽어요).
 * 로그인에 쓸 Google 앱이 없으면(회사가 거둠) 연결 창을 열어 관리자에게 부탁하거나 만든 뒤 이어 가요(win).
 */
export function useGoogleAsk({ onAskAdmin = null, onToast } = {}) {
  const { t } = useT();
  const [on, setOn] = useState(false);
  const gl = useGoogleLogin();
  const [need, setNeed] = useState(null); // 연결 창으로 이어 가는 중인 cur
  const cur = useRef(null); // { want, n, resolve, reject }
  const live = useRef(true);
  const end = (c, how, v) => { if (cur.current !== c) return; cur.current = null; if (live.current) { setOn(false); setNeed(null); } c[how](v); };
  const open = () => {
    const c = cur.current;
    if (!c) return;
    const n = ++c.n; // [다시 열기]를 누르면 앞의 로그인은 메인이 그만둬요: 그 답은 흘려요
    gl.login(c.want).then((r) => { if (n === c.n) { if (r?.switched) end(c, 'reject', new Error(t('errors.no_connector_2'))); else end(c, 'resolve', true); } }, (e) => { if (n === c.n) { if (e?.code === 'cancelled') end(c, 'resolve', false); else if (e?.code === 'no_client' && live.current) { setOn(false); setNeed(c); } else end(c, 'reject', e); } });
  };
  const stop = () => { const c = cur.current; if (!c) return; end(c, 'resolve', false); gl.cancel(); };
  const last = useRef(stop);
  last.current = stop;
  useEffect(() => { live.current = true; return () => { live.current = false; last.current(); }; }, []);
  const ask = (want) => new Promise((resolve, reject) => { last.current(); cur.current = { want, n: 0, resolve, reject }; setOn(true); open(); });
  return {
    ask, wait: on ? gl.box || <Waiting text={t('bots.svcWiz.waitLogin')} onAgain={open} onStop={stop} /> : null,
    win: need ? <NeedApp uses={need.want} onAskAdmin={onAskAdmin} onToast={onToast} onDone={(r) => (r?.switched ? end(need, 'reject', new Error(t('errors.no_connector_2'))) : end(need, 'resolve', true))} onClose={() => end(need, 'resolve', false)} /> : null,
  };
}
function NeedApp(props) {
  const gg = useGoogle(true);
  return <SvcConnect provider="google" mode="account" src={{ gg }} noApp {...props} />;
}

export const GMAIL_RULE_DEFAULT = { query: '', labels: ['INBOX'], skipOwn: true };
export const gmailRuleOf = (events) => ({ ...GMAIL_RULE_DEFAULT, ...(events || {}) });
export const gmailRuleOut = (r) => ({ query: r.query.trim(), labels: r.labels, skipOwn: r.skipOwn });
export const CAL_RULE_DEFAULT = { calendars: ['primary'], soon: true, minutes: 10, invites: false, attendeesOnly: false, acceptedOnly: false, onlineOnly: false, skipOwn: true };
export const calendarRuleOf = (events) => ({ ...CAL_RULE_DEFAULT, ...(events || {}) });
export const calendarRuleOut = (r) => ({ ...r });

/** Gmail 칸: 보낸 사람·제목에 든 말·받은 곳, [맞는 메일 보기](지난 7일). 두 칸으로 안 되는 검색은 [직접 쓰기]에서 Gmail 검색식으로 */
export function GmailRuleFields({ rule, setRule, labels = [] }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  const easy = mailFields(rule.query);
  const [raw, setRaw] = useState(!easy);
  const [preview, setPreview] = useState(null);
  const [busy, run] = useBusy();
  const query = (q) => { set({ query: q }); setPreview(null); };
  const look = () => run('preview', async () => {
    try { setPreview(await window.room.svcGooglePreview(rule.query)); } catch (e) { setPreview({ error: e.message }); }
  });
  const nameOf = (l) => (l.id === 'INBOX' ? t('bots.svcGg.inbox') : l.id === 'IMPORTANT' ? t('bots.autos.important') : l.id === 'STARRED' ? t('bots.autos.starred') : l.name);
  const shown = labels.length ? labels.filter((l) => l.type === 'user' || ['INBOX', 'IMPORTANT', 'STARRED'].includes(l.id)) : [{ id: 'INBOX', name: 'INBOX' }];
  const items = [...shown, ...rule.labels.filter((id) => !shown.some((l) => l.id === id)).map((id) => ({ id, name: id }))].map((l) => ({ id: l.id, name: nameOf(l) }));
  return (
    <>
      <PickChips title={t('bots.autos.mailbox')} items={items} value={rule.labels} onChange={(list) => set({ labels: list })} />
      <div className="svc-q-f"><b>{t('bots.autos.whichMail')} <small>{t('bots.autos.emptyMail')}</small></b>
        {!raw && easy ? (
          <>
            <ListInput label={t('bots.autos.from')} value={easy.from} placeholder="ci@example.com" onChange={(from) => query(mailQuery({ ...easy, from }))} />
            <ListInput label={t('bots.autos.subject')} value={easy.subject} placeholder={t('bots.autos.subjectPh')} onChange={(subject) => query(mailQuery({ ...easy, subject }))} />
          </>
        ) : <label className="svc-q-in"><span>{t('bots.autos.search')}</span><input className="input mono" value={rule.query} placeholder="from:ci@example.com has:attachment" aria-label={t('bots.svcGg.gmailAria')} onChange={(e) => query(e.target.value)} /></label>}
        <div className="svc-q-acts">
          <BusyButton className="btn sm" busy={busy === 'preview'} onClick={look}>{t('bots.autos.lookMail')}</BusyButton>
          <button type="button" className="btn sm text" disabled={raw && !easy} onClick={() => setRaw(!raw)}>{t(raw ? 'bots.autos.easy' : 'bots.autos.raw')}</button>
        </div>
        {preview && !preview.error ? <div className="gg-preview"><small className="svc-mut">{t('bots.svcGg.previewCount', { n: preview.count })}</small>{preview.top.map((m, i) => <div key={i}><b>{m.subject}</b><span className="svc-mut"> · {m.from}</span></div>)}</div> : null}
        {preview?.error ? <ErrorLine text={preview.error} /> : null}
      </div>
      <CheckLine checked={rule.skipOwn} onChange={(v) => set({ skipOwn: v })}>{t('bots.svcGg.skipMail')}</CheckLine>
    </>
  );
}

/** Calendar 칸: 캘린더·언제(곧 시작·새 초대)·빼고 싶은 것 */
export function CalendarRuleFields({ rule, setRule, calendars = [] }) {
  const { t } = useT();
  const [more, setMore] = useState(rule.attendeesOnly || rule.acceptedOnly || rule.onlineOnly);
  const set = (patch) => setRule({ ...rule, ...patch });
  const cals = (calendars.length ? calendars : [{ id: 'primary', primary: true }]).map((c) => ({ id: c.primary ? 'primary' : c.id, name: c.primary ? t('bots.svcGg.myCal') : c.name }));
  const items = [...cals, ...rule.calendars.filter((id) => !cals.some((c) => c.id === id)).map((id) => ({ id, name: id }))];
  return (
    <>
      <PickChips title={t('bots.autos.calendars')} items={items} value={rule.calendars} onChange={(list) => set({ calendars: list })} />
      <div className="svc-q-f"><b>{t('bots.autos.whenCal')}</b>
        <div className="svc-checks one">
          <CheckLine checked={rule.soon} onChange={(v) => set({ soon: v })}>{t('bots.autos.soon')}</CheckLine>
          {rule.soon ? <div className="svc-q-in sub"><span>{t('bots.svcGg.minAria')}</span><Select size="sm" value={String(rule.minutes)} onChange={(v) => set({ minutes: Number(v) })} aria-label={t('bots.svcGg.minAria')} options={SOON_MINUTES.map((m) => ({ value: String(m), label: t('bots.autos.minBefore', { n: m }) }))} /></div> : null}
          <CheckLine checked={rule.invites} onChange={(v) => set({ invites: v })}>{t('bots.autos.invites')} <small>{t('bots.autos.invitesNote')}</small></CheckLine>
        </div>
      </div>
      <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.autos.onlySome')}</button>
      {more && (
        <div className="svc-checks one">
          <CheckLine checked={rule.attendeesOnly} onChange={(v) => set({ attendeesOnly: v })}>{t('bots.svcGg.attendees')}</CheckLine>
          <CheckLine checked={rule.acceptedOnly} onChange={(v) => set({ acceptedOnly: v })}>{t('bots.svcGg.accepted')}</CheckLine>
          <CheckLine checked={rule.onlineOnly} onChange={(v) => set({ onlineOnly: v })}>{t('bots.svcGg.online')}</CheckLine>
        </div>
      )}
    </>
  );
}

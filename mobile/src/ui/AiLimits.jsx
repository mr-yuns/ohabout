// 에이전트 사용 한도 보기(Mac 에서 연결한 플랫폼 모두): 에이전트 탭의 한 줄(가장 많이 쓴 한도) + 자세히 시트, 새 작업·작업 화면의 한 줄.
// 한도 값이 없는 플랫폼은 시트에 상태 글(읽을 곳 없음 "한도를 볼 수 없어요"·아직 읽는 중 "확인 중"·못 읽음 "한도를 읽지 못했어요",
// app/core/aiLimits.mjs 의 limitState)로 보이고, 작업 화면의 한 줄은 그리지 않아요.
// 값은 Mac 이 받아 둔 것을 'limits' 요청으로 받아요(1분 동안은 폰도 다시 묻지 않음). Mac 이 꺼져 있으면 머리 줄의 고리만 마지막 값을 보여요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon, Sheet, haptic } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { whenText } from '@app/lib/format.js';
import { lastUsageKey, readLastUsage, saveLastUsage } from '@core/accountUsage.mjs';
import { barPercent, cleanLimits, limitLabel, limitLevel, limitState, limitStateKey, limitTitle, resetText, staleLimits, summaryLine, usageFor, warnLine } from './aiLimits.js';

const FRESH_MS = 60e3; // 이 시간 안에는 다시 묻지 않아요(요청을 보낸 때부터)
export const STALE_MS = 30 * 60e3; // Mac 이 답하지 않아도 마지막 값을 보여 주는 최대 시간
const CHECKING_MS = 15e3; // 아직 "확인 중"인 플랫폼이 있으면 이 시간 뒤에 한 번 더 받아요
const seen = new Map(); // `${로그인 차례}:${sid}` → { at, data }
const askedAt = new Map(); // 같은 열쇠 → 마지막으로 물은 때. 받은 때로 재면 오가는 시간만큼 늘 모자라 1분마다가 2분마다가 됐어요
const flying = new Map(); // 같은 열쇠 → 받는 중인 요청(두 화면이 함께 물으면 하나로)

// 마지막 값은 이 폰에 계정마다(그 안에 Mac 마다 하나) 남겨요: Mac 이 꺼져 있거나 막 켜는 중에도 고리가 보이게(로그아웃하면 session.js #forgetPrefs 가 지움).
// 이 폰이 Mac 에게 받은 값과 Mac 이 계정에 남긴 값(session.js #pullUsage) 가운데 더 새로 읽은 것이에요(core/accountUsage.mjs).
// Mac 에서 "폰에서 쓰기"를 끈 것을 알게 되면 그 Mac 의 값은 지워요(session.js 의 'phoneUse').
const LAST_MS = 7 * 864e5; // 이보다 오래된 값은 어느 한도에도 맞지 않아 보이지 않아요
// ago: Mac 이 그 값을 읽은 지 얼마나 됐는지(ms, 옛 Mac 은 보내지 않아 방금 읽은 것으로 봐요)
const lastKey = (room) => (room?.user?.id ? lastUsageKey(room.serverUrl, room.user.id) : '');
function keep(room, sid, key, data, ago) {
  const at = Date.now();
  seen.set(key, { at, data });
  if (data.platforms.length && !data.platforms.some((p) => p.limits.length)) return; // 막 켠 Mac 이 아직 읽지 못한 답으로 아는 값을 덮지 않아요
  try { if (lastKey(room)) saveLastUsage(room.prefs, lastKey(room), { by: room.remote?.deviceOf?.get(sid) || sid, at: at - (ago > 0 ? ago : 0), data }, at); } catch { /* 저장하지 못해도 이번 실행에는 보여요 */ }
}
/** 이 계정의 마지막 값 { data, at }(없으면 null). 그사이 다시 채워진 한도는 0% 로 봐요. */
export function lastLimits(room, now = Date.now()) {
  const was = lastKey(room) ? readLastUsage(room.prefs, lastKey(room), now) : null;
  if (!was || now - was.at > LAST_MS) return null;
  const data = cleanLimits(was.data);
  if (!data.platforms.length) return null;
  const fresh = (l) => (l.resetsAt && Date.parse(l.resetsAt) <= now ? { ...l, used: 0, resetsAt: null } : l);
  return { at: was.at, data: { ...data, platforms: data.platforms.map((p) => ({ ...p, checking: false, limits: p.limits.map(fresh) })) } };
}

/** lastLimits 와 같되, 계정에 남은 값이 새로 오면 다시 그려요. on 이 아니면(지금 받은 값이 있음) 읽지 않아요. */
function useLastLimits(room, on) {
  const [, again] = useState(0);
  useEffect(() => {
    if (!on || !room?.on) return undefined;
    const draw = () => again((n) => n + 1);
    room.on('aiUsage', draw);
    return () => room.off('aiUsage', draw);
  }, [room, on]);
  return on ? lastLimits(room) : null;
}

/** 새로 받지 못함: 받아 둔 값은 그대로 두고 언제 값인지 말하게 표시해요(받은 시각은 그대로라 STALE_MS 뒤에는 빠짐). */
function keepOld(key) {
  const hit = seen.get(key);
  if (hit) hit.data = staleLimits(hit.data, hit.at);
  return hit?.data || null;
}

/** 그 Mac 에 물어 남겨요 → 그릴 값(받지 못했으면 받아 둔 값, 그것도 없으면 null). force 가 아니면 받는 중인 것을 함께 기다려요. */
function askMac(room, sid, key, force = false) {
  const going = force ? null : flying.get(key);
  if (going) return going;
  askedAt.set(key, Date.now());
  const p = (force ? room.remote.limits(true) : room.remote.limits()).then((v) => {
    const next = cleanLimits(v);
    keep(room, sid, key, next, v?.ago);
    return next;
  }, () => { askedAt.delete(key); return keepOld(key); }) // 받은 적이 없으면(옛 Mac: 요청을 모름) 조용히 숨김
    .finally(() => { if (flying.get(key) === p) flying.delete(key); });
  flying.set(key, p);
  return p;
}

/** 이 Mac 의 사용 한도(없으면 null). 켜진 Mac 이 있고 active 일 때 받고, 앱이 앞에 올 때·1분이 지나 다시 열 때 새로 받아요. */
export const useLimits = (room, sid, active) => useLimitsRefresh(room, sid, active).data;

/**
 * useLimits 와 같은 값 + 다시 읽기(에이전트 탭을 아래로 당길 때): refresh() 는 Mac 이 받아 둔 값을 건너뛰고 연결한 플랫폼 모두를 다시 읽게 해요
 * ('limits' 요청의 force. Mac 이 5초 안에 거듭 받은 요청엔 방금 값을 줘요). 옛 Mac 은 force 를 몰라 받아 둔 값을 줘요.
 * → { data, refresh, busy }
 */
export function useLimitsRefresh(room, sid, active) {
  const key = `${room.epoch ?? 0}:${sid || ''}`;
  const [data, setData] = useState(() => seen.get(key)?.data || null);
  const [busy, setBusy] = useState(false);
  const off = !!sid && room.remote?.phoneOff?.has?.(sid) === true; // 이 Mac 이 "폰에서 쓰기"를 껐음: 받아 둔 값도 보이지 않아요
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const refresh = useCallback(() => {
    const remote = room.remote;
    if (busy || !sid || remote?.mac?.sid !== sid || typeof remote.limits !== 'function') return Promise.resolve();
    setBusy(true);
    return askMac(room, sid, key, true).then((next) => { if (live.current && next) setData(next); }).finally(() => { if (live.current) setBusy(false); });
  }, [room, sid, key, busy]);
  const checking = !!data?.platforms.some((p) => limitState(p) === 'checking');
  useEffect(() => {
    if (off) seen.delete(key);
    setData(seen.get(key)?.data || null);
    if (!active || !sid || off) return undefined;
    let alive = true;
    // 물은 지 얼마나 됐는지(시계를 되돌렸거나 받지 못했으면 모름)
    const age = () => { const ms = Date.now() - (askedAt.get(key) ?? NaN); return ms >= 0 ? ms : Infinity; };
    const load = (every) => {
      if (!flying.has(key) && seen.has(key) && age() < every) return; // 받는 중이면 함께 기다려요
      const remote = room.remote;
      if (remote?.mac?.sid !== sid || typeof remote.limits !== 'function') return;
      askMac(room, sid, key).then((next) => { if (alive && next) setData(next); });
    };
    load(FRESH_MS);
    const onFront = () => load(FRESH_MS);
    room.on('foreground', onFront);
    // 보이는 동안 새로 받아요: 평소엔 1분마다, "확인 중"인 플랫폼이 있으면 15초마다(Mac 은 받아 둔 값을 쓰고 CLI 를 더 자주 부르지 않아요).
    // 다음 차례는 마지막으로 물은 때부터 재요: 앱이 앞에 와 먼저 받았거나 다른 화면이 물었어도 그때부터 한 번씩.
    const every = checking ? CHECKING_MS : FRESH_MS;
    let timer = null;
    const plan = () => { const left = every - age(); timer = setTimeout(tick, left > 0 ? left : every); };
    const tick = () => { if (typeof document === 'undefined' || !document.hidden) load(every); plan(); };
    plan();
    return () => { alive = false; clearTimeout(timer); room.off('foreground', onFront); };
  }, [room, key, sid, active, checking, off]);
  const out = off ? null : liveLimits(data, seen.get(key)?.at);
  return { data: out && out.platforms.length ? out : null, refresh, busy };
}

/** 받아 둔 값에서 다시 채워질 시각이 지난 줄과, 너무 오래된(Mac 이 답하지 않은 지 오래) 값은 뺍니다. */
export function liveLimits(data, at, now = Date.now()) {
  if (!data) return null;
  if (typeof at === 'number' && now - at > STALE_MS) return null;
  return { ...data, platforms: data.platforms.map((p) => ({ ...p, limits: p.limits.filter((l) => !l.resetsAt || Date.parse(l.resetsAt) > now) })) };
}

function Bar({ used, level }) {
  return <span className={`limit-bar ${level}`} aria-hidden="true"><i style={{ width: `${barPercent(used)}%` }} /></span>;
}

/**
 * 플랫폼별 자세히(Claude·Codex 앱의 사용량 화면 모양, Mac 사용 한도 창과 같은 차례): 플랫폼 머리(아이콘 · 이름) 아래
 * "5시간 한도 ···· 42%" / 가는 막대 / 흐린 "오후 3:20에 다시 채워져요", 주간 한도도 같게. 값이 없는 플랫폼은 흐린 글 한 줄. only 가 있으면 그 플랫폼만. at: 지금 받은 값이 아니면(Mac 꺼짐) 언제 값인지 맨 위 한 줄.
 * lead: 이 플랫폼만 먼저 작게 보이고(고리에 보이는 값), 위로 올리면 나머지도 보여요(2026-12-30 소유자).
 * 새로고침: 전체로 커진 시트의 내용을 아래로 당겨요(머리를 끌면 닫혀요). 폰은 당겨서 새로 고치는 화면에 ↻ 단추를 또 두지 않아요(2026-12-30 소유자).
 */
export function LimitSheet({ open, onClose, data, only = '', lead = '', at = 0, onRefresh = null }) {
  const { t } = useT();
  // 작게 열지는 여는 순간에 정해요: 보는 동안 값이 새로 와도 앞에 둔 플랫폼과 높이가 바뀌지 않게. 그 플랫폼이 없어지면 전체로 둬요
  const first = useRef({ open: false, lead: '' });
  if (open && !first.current.open) first.current.lead = lead;
  first.current.open = open;
  const peek = !!first.current.lead && data?.platforms?.length > 1 && data.platforms.some((p) => p.id === first.current.lead);
  if (open && !peek) first.current.lead = '';
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.limits')} onPull={onRefresh} peek={peek}>
      {at ? <p className="limit-none limit-at">{t('mobile.aiState.limitsAt', { when: whenText(new Date(at).toISOString()) })}</p> : null}
      <LimitGroups data={data} only={only} lead={peek ? first.current.lead : ''} />
    </Sheet>
  );
}

/** 플랫폼별 한도 묶음(LimitSheet). lead: 맨 앞에 둘 플랫폼, 나머지는 작게 연 시트에서 감춰 두는 묶음으로 */
export function LimitGroups({ data, only = '', lead = '' }) {
  const { t } = useT();
  const list = (data?.platforms || []).filter((p) => !only || p.id === only);
  const group = (p) => (
    <div key={p.id} className="limit-group" role="group" aria-label={p.name}>
      <div className="limit-group-head"><AgentIcon icon={agentIconOf(p.id)} label={p.name} size={16} /><span>{p.name}</span></div>
      {!p.limits.length ? <p className="limit-none">{t(limitStateKey(p, true))}</p> : null}
      {p.limits.map((l, i) => {
        const level = limitLevel(l.used, data.warnAt);
        const reset = resetText(l.resetsAt);
        return (
          <div key={`${l.label}:${i}`} className={`limit-row ${level}`} role="group" aria-label={limitLabel(l)}>
            <span className="limit-row-head"><span>{limitTitle(l)}</span><b>{l.used}%</b></span>
            <Bar used={l.used} level={level} />
            {reset ? <small>{reset}</small> : null}
          </div>
        );
      })}
      {p.stale && p.limits.length ? <p className="limit-none">{t('ai.chat.limitStale', { when: whenText(p.readAt) })}</p> : null}
    </div>
  );
  if (!lead) return <>{list.map(group)}</>;
  return <>{list.filter((p) => p.id === lead).map(group)}<div data-peek-rest="">{list.filter((p) => p.id !== lead).map(group)}</div></>;
}

/** 새 작업·작업 화면의 한 줄: 이 에이전트의 한도. 경고 기준을 넘으면 주의 색으로 안내 글도 붙여요. 한도를 모르는 에이전트(빈 limits)는 그리지 않아요.
 *  warnOnly: 경고 기준을 넘을 때만 줄을 보여요. 시트를 연 채 새로 읽어 기준 아래가 되어도 시트는 그대로 두고 새 값을 보여요(PA5-21).
 *  ringed: 머리 줄의 고리가 이미 이 에이전트의 값을 보임. 같은 말을 두 번 하지 않게 다 썼을 때만 줄을 보여요. */
export function LimitNote({ data, ai, className = '', onRefresh = null, warnOnly = false, ringed = false }) {
  const { t } = useT();
  const p = data?.platforms?.find((x) => x.id === ai);
  const [open, setOpen] = useState(false);
  const known = !!p?.limits.length;
  const warn = known ? warnLine(p, data.warnAt) : '';
  const worst = known ? Math.max(...p.limits.map((l) => l.used)) : 0;
  return (
    <>
      {known && (ringed ? worst >= 100 : warn || !warnOnly) ? <button type="button" className={`limit-note ${limitLevel(worst, data.warnAt)} ${className}`.trim()} aria-label={t('mobile.aiState.moreAria', { line: summaryLine(p) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span>{warn || summaryLine(p).replace(`${p.name} · `, '')}</span>
        <Icon.Right size={14} className="nav-chev" />
      </button> : null}
      <LimitSheet open={open} onClose={() => setOpen(false)} data={data} only={ai} onRefresh={onRefresh} />
    </>
  );
}

const RING_R = 14.5;
const RING_C = 2 * Math.PI * RING_R;

/**
 * 머리 줄의 사용 한도 고리(홈·채널·DM·에이전트 탭 TabUsage.jsx, 작업 화면 AiParts.jsx): Mac 위 막대의 알약(AgentLimits.jsx UsagePill)과 같은 값·같은 규칙이에요.
 * 기본 플랫폼에서 가장 많이 쓴 한도의 숫자(usageFor)이고, 누르면 연결한 플랫폼 모두의 사용 한도 시트가 열려요. 지금 받은 값(data)이 없으면(Mac 꺼짐·받는 중) 마지막 값(lastLimits)을 보여요.
 * ai: 그 에이전트와 하는 대화면 그 에이전트의 값(한도를 모르는 에이전트면 기본 플랫폼). 80%를 넘으면 고리가 주의 색이에요.
 * 한 번도 받지 못했으면 자리를 두지 않아요.
 */
export function UsageRing({ room = null, data: now, ai = '', onRefresh = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const last = useLastLimits(room, !now);
  const data = now || last?.data || null;
  const peak = usageFor(data, data?.platforms?.some((p) => p.id === ai && p.limits.length) ? ai : data?.platform);
  if (!peak && !open) return null;
  const none = !peak || peak.level === 'none';
  const name = none ? t('ai.chat.limitPillNone', { name: peak?.p.name || '' })
    : t('ai.chat.limitPill', { value: peak.level === 'full' ? t('ai.chat.limitUsedUp') : `${peak.used}%`, name: peak.p.name, limit: limitTitle(peak.l) });
  // 지금 받은 값이 아니면 언제 값인지도 이름에(시트 맨 위 줄과 같은 말)
  const label = last ? `${name}, ${t('mobile.aiState.limitsAt', { when: whenText(new Date(last.at).toISOString()) })}` : name;
  return (
    <>
      <button type="button" className={`icon-btn usage-ring ${peak?.level || 'none'}`} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(true); }}>
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <circle className="usage-ring-track" cx="16" cy="16" r={RING_R} />
          {peak?.used > 0 ? <circle className="usage-ring-fill" cx="16" cy="16" r={RING_R} strokeDasharray={`${(RING_C * barPercent(peak.used)) / 100} ${RING_C}`} transform="rotate(-90 16 16)" /> : null}
        </svg>
        <span aria-hidden="true">{none ? '–' : Math.min(100, peak.used)}</span>
      </button>
      <LimitSheet open={open} onClose={() => setOpen(false)} data={data} lead={peak?.p.id || ''} at={last?.at || 0} onRefresh={last ? null : onRefresh} />
    </>
  );
}

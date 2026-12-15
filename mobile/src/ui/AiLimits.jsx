// 에이전트 사용 한도 보기(Mac 에서 연결한 플랫폼 모두): 에이전트 탭의 한 줄(가장 많이 쓴 한도) + 자세히 시트, 새 작업·작업 화면의 한 줄.
// 한도 값이 없는 플랫폼은 시트에 상태 글(읽을 곳 없음 "한도를 볼 수 없어요"·아직 읽는 중 "확인 중"·못 읽음 "한도를 읽지 못했어요",
// app/core/aiLimits.mjs 의 limitState)로 보이고, 작업 화면의 한 줄은 그리지 않아요.
// 값은 Mac 이 받아 둔 것을 'limits' 요청으로 받아요(1분 동안은 폰도 다시 묻지 않음). Mac 이 꺼져 있거나 값이 없으면 아무것도 그리지 않아요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon, Sheet, haptic } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { barPercent, cleanLimits, limitLabel, limitLevel, limitName, limitState, limitStateKey, resetText, summaryLine, warnLine } from './aiLimits.js';

const FRESH_MS = 60e3;
export const STALE_MS = 30 * 60e3; // Mac 이 답하지 않아도 마지막 값을 보여 주는 최대 시간
const CHECKING_MS = 15e3; // 아직 "확인 중"인 플랫폼이 있으면 이 시간 뒤에 한 번 더 받아요
const seen = new Map(); // `${로그인 차례}:${sid}` → { at, data }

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
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const refresh = useCallback(() => {
    const remote = room.remote;
    if (busy || !sid || remote?.mac?.sid !== sid || typeof remote.limits !== 'function') return Promise.resolve();
    setBusy(true);
    return remote.limits(true).then((v) => {
      const next = cleanLimits(v);
      seen.set(key, { at: Date.now(), data: next });
      if (live.current) setData(next);
    }).catch(() => { /* 일시적인 오류: 받아 둔 값을 그대로 둠 */ }).finally(() => { if (live.current) setBusy(false); });
  }, [room, sid, key, busy]);
  const checking = !!data?.platforms.some((p) => limitState(p) === 'checking');
  useEffect(() => {
    setData(seen.get(key)?.data || null);
    if (!active || !sid) return undefined;
    let alive = true;
    const load = (force) => {
      const hit = seen.get(key);
      if (!force && hit && Date.now() - hit.at < FRESH_MS) return;
      const remote = room.remote;
      if (remote?.mac?.sid !== sid || typeof remote.limits !== 'function') return;
      remote.limits().then((v) => {
        const next = cleanLimits(v);
        seen.set(key, { at: Date.now(), data: next });
        if (alive) setData(next);
      }).catch(() => { /* 옛 Mac(요청을 모름)·일시적인 오류: 조용히 숨김 */ });
    };
    load(false);
    const onFront = () => load(false);
    room.on('foreground', onFront);
    // 보이는 동안 새로 받아요: 평소엔 1분마다, "확인 중"인 플랫폼이 있으면 15초마다(Mac 은 받아 둔 값을 쓰고 CLI 를 더 자주 부르지 않아요)
    const timer = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) load(checking); }, checking ? CHECKING_MS : FRESH_MS);
    return () => { alive = false; clearInterval(timer); room.off('foreground', onFront); };
  }, [room, key, sid, active, checking]);
  const out = liveLimits(data, seen.get(key)?.at);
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

/** 탭 줄에 쓸 값: 연결한 플랫폼의 한도 가운데 가장 많이 쓴 것 { name, used } (값이 하나도 없으면 null) */
export function topLimit(data) {
  let top = null;
  for (const p of data?.platforms || []) for (const l of p.limits) if (!top || l.used > top.used) top = { name: p.name, used: l.used };
  return top;
}

/**
 * 에이전트 탭 Mac 칩 아래 한 줄: "사용 한도 · 가장 높은 Codex 31%  ›"(U-120). 플랫폼마다 한 줄씩 쌓여 작업 목록을 밀어내던 것을 줄였어요.
 * 플랫폼별 값과 한도를 볼 수 없는 에이전트("한도를 볼 수 없어요")는 누르면 여는 시트에서만 보여요. 다시 읽기는 에이전트 탭을 아래로 당겨요(HomeAi usePull).
 */
export function LimitStrip({ data, onRefresh = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const top = topLimit(data);
  const level = top ? limitLevel(top.used, data.warnAt) : 'ok';
  const line = top ? t('mobile.aiState.limitTop', { name: top.name, used: top.used }) : t('ai.chat.limits');
  return (
    <>
      <button type="button" className={`limit-strip ${level}`} aria-label={t('mobile.aiState.moreAria', { line })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span className="limit-one">{line}</span>
        <Icon.Right size={14} className="nav-chev" />
      </button>
      <LimitSheet open={open} onClose={() => setOpen(false)} data={data} onRefresh={onRefresh} />
    </>
  );
}

/**
 * 플랫폼별 자세히(Claude·Codex 앱의 사용량 화면 모양, Mac 사용 한도 창과 같은 차례): 플랫폼 머리(아이콘 · 이름) 아래
 * "5시간 한도 ···· 42%" / 가는 막대 / 흐린 "오후 3:20에 다시 채워져요", 주간 한도도 같게. 값이 없는 플랫폼은 흐린 글 한 줄. only 가 있으면 그 플랫폼만.
 * 새로고침: 시트를 아래로 당기거나 머리의 ↻ 아이콘(받는 동안 돌아요). 시트 당기기는 닫기 손짓과 겹쳐 아이콘도 둬요.
 */
export function LimitSheet({ open, onClose, data, only = '', onRefresh = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const list = (data?.platforms || []).filter((p) => !only || p.id === only);
  const refresh = () => {
    if (busy || !onRefresh) return;
    haptic('tap');
    setBusy(true);
    Promise.resolve(onRefresh()).catch(() => {}).finally(() => setBusy(false));
  };
  const head = (
    <div className="limit-sheet-head">
      <h2 tabIndex={-1} className="sheet-title">{t('ai.chat.limits')}</h2>
      {onRefresh ? (
        <button type="button" className="limit-refresh" aria-label={busy ? t('misc.pull.busy') : t('ai.chat.usageRefresh')} aria-busy={busy || undefined} onClick={refresh}>
          {busy ? <i className="spin icon-spin" aria-hidden="true"><Icon.Refresh size={18} /></i> : <Icon.Refresh size={18} />}
        </button>
      ) : null}
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.limits')} head={head} onPull={onRefresh}>
      {list.map((p) => (
        <div key={p.id} className="limit-group" role="group" aria-label={p.name}>
          <div className="limit-group-head"><AgentIcon icon={agentIconOf(p.id)} label={p.name} size={16} /><span>{p.name}</span></div>
          {!p.limits.length ? <p className="limit-none">{t(limitStateKey(p, true))}</p> : null}
          {p.limits.map((l, i) => {
            const level = limitLevel(l.used, data.warnAt);
            const reset = resetText(l.resetsAt);
            return (
              <div key={`${l.label}:${i}`} className={`limit-row ${level}`} role="group" aria-label={limitLabel(l)}>
                <span className="limit-row-head"><span>{t('ai.chat.limitOf', { label: limitName(l) })}</span><b>{l.used}%</b></span>
                <Bar used={l.used} level={level} />
                {reset ? <small>{reset}</small> : null}
              </div>
            );
          })}
        </div>
      ))}
      <p className="sheet-note">{t('mobile.aiState.limitNote')}</p>
    </Sheet>
  );
}

/** 새 작업·작업 화면의 한 줄: 이 에이전트의 한도. 경고 기준을 넘으면 주의 색으로 안내 글도 붙여요. 한도를 모르는 에이전트(빈 limits)는 그리지 않아요. */
export function LimitNote({ data, ai, className = '', onRefresh = null }) {
  const { t } = useT();
  const p = data?.platforms?.find((x) => x.id === ai);
  const [open, setOpen] = useState(false);
  if (!p?.limits.length) return null;
  const warn = warnLine(p, data.warnAt);
  const worst = Math.max(...p.limits.map((l) => l.used));
  return (
    <>
      <button type="button" className={`limit-note ${limitLevel(worst, data.warnAt)} ${className}`.trim()} aria-label={t('mobile.aiState.moreAria', { line: summaryLine(p) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span>{warn || summaryLine(p).replace(`${p.name} · `, '')}</span>
        <Icon.Right size={14} className="nav-chev" />
      </button>
      <LimitSheet open={open} onClose={() => setOpen(false)} data={data} only={ai} onRefresh={onRefresh} />
    </>
  );
}

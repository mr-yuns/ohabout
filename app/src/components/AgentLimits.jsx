// 에이전트 탭의 사용 한도(Mac): 폰의 에이전트 탭 줄과 같은 값·같은 차례·같은 상태(window.room.aiLimitsAll → 메인의 remoteLimitsRead, 60초 받아 둔 값).
// 목록 맨 아래 "에이전트 N개 연결됨" 카드 바로 위의 한 줄 단추(가장 많이 쓴 한도 하나를 '사용 한도 85%'로 요약, 어느 에이전트인지는 말풍선)이고,
// 누르면 연결한 플랫폼마다 한도 막대를 보이는 창이 열려요(막대 그리기는 작업 입력칸의 사용량 창과 같은 부품 UsageMeter·LimitList).
// 모양은 Claude·Codex 앱의 사용량 화면처럼: 플랫폼 머리(아이콘 · 이름) 아래 "5시간 한도 ····· 42%", 그 아래 가는 막대, 막대 아래 흐린 다시 채워지는 때. 주간 한도도 같게.
// 한도 값이 없는 플랫폼은 흐린 상태 글 한 줄("이 플랫폼은 남은 한도를 볼 수 없어요."·"확인 중"·"한도를 읽지 못했어요", app/core/aiLimits.mjs)이에요.
// 새로고침은 에이전트 목록 당기기·⌘R(refreshAgentLimits, U-041)과, 창 머리의 ↻ 아이콘(받는 동안 돌아요). 창을 열 때도 받아 둔 값을 새로 받아요.
// 960×640 창에서도 작업 목록을 밀어내지 않게 늘 한 줄이에요. 느린 조회는 메인이 플랫폼마다 기다리는 시간을 따로 둬 이 줄을 붙잡지 않아요.
import React, { useEffect, useState } from 'react';
import { Icon, IconButton, Menu, Tip } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { whenText } from '../lib/format.js';
import { PlatformIcon } from './AgentIcon.jsx';
import { barPercent, cleanLimits, limitLevel, limitName, limitState, limitStateKey, usagePeak, worstLimit } from '../../core/aiLimits.mjs';

const REFRESH_MS = 60e3; // 보이는 동안 받아 둔 값을 새로 받는 간격(메인의 받아 둔 값 TTL 과 같음)
const CHECKING_MS = 15e3; // 아직 "확인 중"인 플랫폼이 있으면 이 시간 뒤에 한 번 더 받아요

let last = null; // 목록을 다시 그릴 때 빈 모양이 잠깐 비치지 않게 모듈에 남겨 둠
const subs = new Set(); // 그려진 한도 줄들(목록 당기기가 새로 받은 값을 함께 받음)
const LEVEL_CLASS = { ok: '', warn: ' warn', full: ' danger' };
const load = (keep, force = false) => Promise.resolve(window.room.aiLimitsAll?.(force)).then((v) => { last = cleanLimits(v); keep(last); return last; }).catch(() => last);

/** 에이전트 목록 당기기·⌘R: 받아 둔 값을 건너뛰고 연결한 플랫폼 모두를 다시 읽어 그려진 한도 줄에 알려요(메인이 5초 안에 거듭 부르면 방금 값을 줌). */
export function refreshAgentLimits() {
  return load((v) => subs.forEach((fn) => fn(v)), true);
}

/**
 * 사용량 한 칸(Claude·Codex 앱의 사용량 화면 모양): 윗줄 왼쪽 이름 · 오른쪽 끝 퍼센트, 그 아래 칸 너비 가득 가는 막대, 막대 아래 흐린 보조 글(있을 때만).
 * level: '' 보통(강조색) · 'warn' 경고 기준 이상(주의 색) · 'danger' 다 씀(위험 색). 작업 입력칸의 기록 길이도 같은 칸을 써요.
 */
export function UsageMeter({ label, pct, level = '', sub = '', title }) {
  return (
    <div className={`usage-meter${level ? ` ${level}` : ''}`} title={title}>
      <div className="usage-meter-head"><span className="usage-meter-name">{label}</span><b className="usage-meter-pct">{pct}%</b></div>
      <i className="usage-meter-bar" aria-hidden="true"><b style={{ width: `${barPercent(pct)}%` }} /></i>
      {sub && <small className="usage-meter-sub">{sub}</small>}
    </div>
  );
}

/**
 * 한 플랫폼의 한도 칸들(에이전트 목록의 사용 한도 창과 작업 입력칸의 사용량 창이 같이 써요): "5시간 한도 42%" 칸, "주간 한도 18%" 칸 …
 * empty: 읽어 봤는데 값이 없을 때 보일 상태 글의 사전 키(app/core/aiLimits.mjs limitStateKey). 값이 없으면 흐린 글 한 줄만.
 */
export function LimitList({ limits = [], warnAt, empty = '' }) {
  const { t } = useT();
  return <>
    {empty && <p className="usage-none">{t(empty)}</p>}
    {limits.map((l, i) => {
      const refill = l.resetsAt ? t('ai.chat.refills', { when: whenText(l.resetsAt) }) : '';
      return <UsageMeter key={`${l.label}:${i}`} label={t('ai.chat.limitOf', { label: limitName(l) })} pct={l.used} level={LEVEL_CLASS[limitLevel(l.used, warnAt)].trim()} sub={refill}
        title={t('ai.chat.limitUsed', { label: limitName(l), used: l.used, refill })} />;
    })}
  </>;
}

/** 플랫폼 묶음: 머리(플랫폼 아이콘 · 이름) 아래 그 플랫폼의 한도 칸들 */
export function LimitGroup({ id, name, children }) {
  return (
    <div className="usage-group" role="group" aria-label={name}>
      <div className="usage-group-head"><PlatformIcon id={id} label={name} size={14} /><span>{name}</span></div>
      {children}
    </div>
  );
}

/** 사용량 창의 머리: 제목과 오른쪽 끝 ↻ 아이콘(누르면 다시 받고, 받는 동안 아이콘이 돌아요). onRefresh 는 Promise 를 돌려줘요. */
export function UsageHead({ title, busy = false, onRefresh = null }) {
  const { t } = useT();
  return (
    <div className="usage-head">
      <b>{title}</b>
      {onRefresh && <IconButton className="usage-refresh" label={t('ai.chat.usageRefresh')} busyLabel={t('misc.pull.busy')} spinIcon busy={busy} onClick={onRefresh}><Icon.Refresh size={14} /></IconButton>}
    </div>
  );
}

/**
 * 연결한 플랫폼 모두의 사용 한도(위 막대 알약·에이전트 목록 당기기가 같은 값을 씀). 받아 둔 값(last)으로 바로 그리고,
 * 화면이 보이는 동안만 평소 60초마다, "확인 중"인 플랫폼이 있으면 15초 뒤에 한 번 더 받아요(CLI 를 더 자주 부르지 않아요).
 * 설정에서 에이전트를 연결·해제하면(ohabout-ai-check)·창이 다시 보이면 바로 받아요. → { data, busy, reload }
 */
export function useAgentLimits() {
  const { locale } = useT();
  const [data, setData] = useState(last);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const keep = (v) => { if (alive) setData(v); };
    subs.add(keep);
    let timer = 0;
    const schedule = (v) => {
      clearTimeout(timer);
      if (!alive || document.hidden) return;
      timer = setTimeout(run, v?.platforms.some((p) => limitState(p) === 'checking') ? CHECKING_MS : REFRESH_MS);
    };
    const run = () => { clearTimeout(timer); load(keep).then(schedule); };
    run();
    const onVisible = () => { if (document.hidden) clearTimeout(timer); else run(); };
    window.addEventListener('ohabout-ai-check', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; subs.delete(keep); clearTimeout(timer); window.removeEventListener('ohabout-ai-check', run); document.removeEventListener('visibilitychange', onVisible); };
  }, [locale]); // 언어가 바뀌면 구간 이름을 새 언어로 다시 받아요
  // 창을 열 때 받아 둔 값을 새로 받아요(받는 동안 머리의 ↻ 가 돌아요)
  const reload = () => { setBusy(true); return load(setData).finally(() => setBusy(false)); };
  return { data, busy, reload };
}

/** 사용 한도 창의 몸통: 플랫폼마다 머리(아이콘 · 이름) 아래 한도 칸들. 한도를 읽을 수 없는 플랫폼도 하나씩 따로(합치지 않음) 상태 글 한 줄. */
export function UsagePlatforms({ data }) {
  return data.platforms.map((p) => (
    <LimitGroup key={p.id} id={p.id} name={p.name}>
      <LimitList limits={p.limits} warnAt={data.warnAt} empty={p.limits.length ? '' : limitStateKey(p, true)} />
    </LimitGroup>
  ));
}

const RING_R = 8;
const RING_C = 2 * Math.PI * RING_R;

/**
 * 위 막대 사용 한도 알약(종 단추 바로 왼쪽, 2026-12-15 소유자 결정 A): 작은 고리(20px) + 가장 많이 쓴 한도의 %(usagePeak).
 * 보통은 강조색 고리, 경고 기준 이상은 주의 색, 100% 는 위험 색 + "다 씀". 연결한 에이전트가 없거나 한도를 읽은 플랫폼이 없으면 숨어요.
 * 누르면 알약 아래로 사용 한도 창(머리 제목 · ↻, 플랫폼별 한도 칸, 맨 아래 흐린 안내 한 줄). 바깥 누르기·Esc 로 닫혀요(Menu).
 */
export function UsagePill() {
  const { t } = useT();
  const { data, busy, reload } = useAgentLimits();
  const [anchor, setAnchor] = useState(null);
  const peak = usagePeak(data);
  if (!peak) return null;
  const level = LEVEL_CLASS[peak.level];
  const value = peak.level === 'full' ? t('ai.chat.limitUsedUp') : `${peak.used}%`;
  const label = t('ai.chat.limitPill', { value, name: peak.p.name, limit: t('ai.chat.limitOf', { label: limitName(peak.l) }) });
  const open = (e) => { const next = anchor ? null : e.currentTarget; setAnchor(next); if (next) reload(); };
  return (
    <>
      <Tip text={label} className="tb-usage-tip">
        {(id) => (
          <button type="button" className={`tb-usage glass chrome${level}${anchor ? ' open' : ''}`} aria-label={label} aria-describedby={id} aria-haspopup="menu" aria-expanded={!!anchor} onClick={open}>
            <svg className="tb-usage-ring" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <circle className="tb-usage-track" cx="10" cy="10" r={RING_R} />
              {peak.used > 0 && <circle className="tb-usage-fill" cx="10" cy="10" r={RING_R} strokeDasharray={`${(RING_C * barPercent(peak.used)) / 100} ${RING_C}`} transform="rotate(-90 10 10)" />}
            </svg>
            <span className="tb-usage-pct" aria-hidden="true">{value}</span>
          </button>
        )}
      </Tip>
      {anchor && (
        <Menu anchor={anchor} align="right" width={320} className="usage-pop tb-usage-pop" onClose={() => setAnchor(null)} label={t('ai.chat.limits')}>
          {/* 머리의 ↻: 연결한 플랫폼 모두를 받아 둔 값 없이 다시 읽어요(에이전트 목록 당기기·⌘R 과 같은 refreshAgentLimits) */}
          <UsageHead title={t('ai.chat.limits')} busy={busy} onRefresh={refreshAgentLimits} />
          <div className="menu-scroll usage-pop-list"><UsagePlatforms data={data} /></div>
          <p className="usage-foot">{t('ai.chat.limitPeakNote')}</p>
        </Menu>
      )}
    </>
  );
}

export default function AgentLimits() {
  const { t, locale } = useT();
  const [data, setData] = useState(last);
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    let alive = true;
    const keep = (v) => { if (alive) setData(v); };
    subs.add(keep);
    let timer = 0;
    // 화면이 보이는 동안만 받아요: 평소엔 60초마다, "확인 중"인 플랫폼이 있으면 15초 뒤에 한 번 더(CLI 를 더 자주 부르지 않아요)
    const schedule = (v) => {
      clearTimeout(timer);
      if (!alive || document.hidden) return;
      timer = setTimeout(run, v?.platforms.some((p) => limitState(p) === 'checking') ? CHECKING_MS : REFRESH_MS);
    };
    const run = () => { clearTimeout(timer); load(keep).then(schedule); };
    run();
    // 설정에서 에이전트를 연결·해제하면(ohabout-ai-check)·창이 다시 보이면 바로 받아요
    const onVisible = () => { if (document.hidden) clearTimeout(timer); else run(); };
    window.addEventListener('ohabout-ai-check', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; subs.delete(keep); clearTimeout(timer); window.removeEventListener('ohabout-ai-check', run); document.removeEventListener('visibilitychange', onVisible); };
  }, [locale]); // 언어가 바뀌면 구간 이름을 새 언어로 다시 받아요
  if (!data?.platforms.length) return null;
  const worst = worstLimit(data);
  const level = worst ? limitLevel(worst.l.used, data.warnAt) : 'ok';
  const [busy, setBusy] = useState(false);
  const open = (e) => { setMenu(menu ? null : e.currentTarget); if (!menu) { setBusy(true); load(setData).finally(() => setBusy(false)); } };
  // 알약 글은 '사용 한도 85%' 만(좁은 목록에서 에이전트 이름이 말줄임되던 것), 어느 에이전트·구간인지는 말풍선으로(U-041).
  const tip = worst ? `${worst.p.name} · ${limitName(worst.l)} ${worst.l.used}%` : undefined;
  return (
    <>
      <button type="button" className={`agent-limits${LEVEL_CLASS[level]}`} title={tip} aria-haspopup="menu" aria-expanded={!!menu} onClick={open}>
        <Icon.Bolt size={14} />
        <span className="agent-limits-title">{t('ai.chat.limits')}</span>
        {worst ? <span className="agent-limits-worst"><b>{worst.l.used}%</b><span className="sr-only">{tip}</span></span> : <span className="grow" />}
        <Icon.ChevronUp size={12} />
      </button>
      {menu && (
        <Menu anchor={menu} up width={300} className="usage-pop" onClose={() => setMenu(null)} label={t('ai.chat.limits')}>
          {/* 머리의 ↻: 연결한 플랫폼 모두를 받아 둔 값 없이 다시 읽어요(목록 당기기·⌘R 과 같은 refreshAgentLimits) */}
          <UsageHead title={t('ai.chat.limits')} busy={busy} onRefresh={refreshAgentLimits} />
          <div className="menu-scroll agent-limits-menu">
            {data.platforms.map((p) => (
              <LimitGroup key={p.id} id={p.id} name={p.name}>
                <LimitList limits={p.limits} warnAt={data.warnAt} empty={p.limits.length ? '' : limitStateKey(p)} />
              </LimitGroup>
            ))}
          </div>
        </Menu>
      )}
    </>
  );
}

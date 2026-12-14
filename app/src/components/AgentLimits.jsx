// 에이전트 탭의 사용 한도(Mac): 폰의 에이전트 탭 줄과 같은 값·같은 차례·같은 상태(window.room.aiLimitsAll → 메인의 remoteLimitsRead, 60초 받아 둔 값).
// 목록 맨 아래 "에이전트 N개 연결됨" 카드 바로 위의 한 줄 단추(가장 많이 쓴 한도 하나를 요약)이고, 누르면 연결한 플랫폼마다 한도 막대를 보이는 메뉴가 열려요.
// 한도 값이 없는 플랫폼은 메뉴에 상태 글("이 플랫폼은 남은 한도를 볼 수 없어요."·"확인 중"·"한도를 읽지 못했어요", app/core/aiLimits.mjs)로 보여요.
// 줄 오른쪽의 [새로고침]과 메뉴 맨 아래 항목은 연결한 플랫폼 모두를 바로 다시 읽어요(폰 에이전트 탭과 같음).
// 960×640 창에서도 작업 목록을 밀어내지 않게 늘 한 줄이에요. 느린 조회는 메인이 플랫폼마다 기다리는 시간을 따로 둬 이 줄을 붙잡지 않아요.
import React, { useEffect, useState } from 'react';
import { Icon, IconButton, Menu, MenuItem } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { whenText } from '../lib/format.js';
import { cleanLimits, limitLevel, limitName, limitState, limitStateKey, worstLimit } from '../../core/aiLimits.mjs';

const REFRESH_MS = 60e3; // 보이는 동안 받아 둔 값을 새로 받는 간격(메인의 받아 둔 값 TTL 과 같음)
const CHECKING_MS = 15e3; // 아직 "확인 중"인 플랫폼이 있으면 이 시간 뒤에 한 번 더 받아요

let last = null; // 목록을 다시 그릴 때 빈 모양이 잠깐 비치지 않게 모듈에 남겨 둠(AgentFoot 과 같은 방식)
const LEVEL_CLASS = { ok: '', warn: ' warn', full: ' danger' };
const load = (keep, force = false) => Promise.resolve(window.room.aiLimitsAll?.(force)).then((v) => { last = cleanLimits(v); keep(last); return last; }).catch(() => last);

export default function AgentLimits() {
  const { t, locale } = useT();
  const [data, setData] = useState(last);
  const [menu, setMenu] = useState(null);
  const [busy, setBusy] = useState(false);
  // [새로고침]: 받아 둔 값을 건너뛰고 연결한 플랫폼 모두를 다시 읽어요(메인이 5초 안에 거듭 누르면 방금 값을 줘 CLI 를 연달아 띄우지 않음). 폰 에이전트 탭과 같은 동작.
  const refresh = () => { if (busy) return; setBusy(true); load(setData, true).finally(() => setBusy(false)); };
  useEffect(() => {
    let alive = true;
    const keep = (v) => { if (alive) setData(v); };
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
    return () => { alive = false; clearTimeout(timer); window.removeEventListener('ohabout-ai-check', run); document.removeEventListener('visibilitychange', onVisible); };
  }, [locale]); // 언어가 바뀌면 구간 이름을 새 언어로 다시 받아요
  if (!data?.platforms.length) return null;
  const worst = worstLimit(data);
  const level = worst ? limitLevel(worst.l.used, data.warnAt) : 'ok';
  const open = (e) => { setMenu(menu ? null : e.currentTarget); if (!menu) load(setData); };
  return (
    <>
      <button type="button" className={`agent-limits${LEVEL_CLASS[level]}`} aria-haspopup="menu" aria-expanded={!!menu} onClick={open}>
        <Icon.Bolt size={14} />
        <span className="agent-limits-title">{t('ai.chat.limits')}</span>
        {/* 좁을 때는 플랫폼 이름만 말줄임하고 % 는 늘 보여요([새로고침] 단추가 옆에 붙은 뒤로 이름과 숫자가 함께 잘리던 것) */}
        {worst ? <span className="agent-limits-worst" title={`${worst.p.name} · ${limitName(worst.l)} ${worst.l.used}%`}><span className="agent-limits-name">{worst.p.name}</span> <b>{worst.l.used}%</b></span> : null}
        <Icon.ChevronUp size={12} />
      </button>
      <IconButton className="agent-limits-refresh" spinIcon label={t('ai.chat.limitsRefresh')} busy={busy} busyLabel={t('ai.chat.rereading')} onClick={refresh}><Icon.Refresh size={14} /></IconButton>
      {menu && (
        <Menu anchor={menu} up width={280} onClose={() => setMenu(null)} label={t('ai.chat.limits')}>
          <div className="menu-scroll agent-limits-menu">
            {data.platforms.map((p) => (
              <div key={p.id} role="group" aria-label={p.name}>
                <div className="menu-label">{p.name}</div>
                {p.limits.length ? p.limits.map((l, i) => (
                  <p key={`${l.label}:${i}`} className={`ctx-menu-line limit${LEVEL_CLASS[limitLevel(l.used, data.warnAt)]}`} title={t('ai.chat.limitUsed', { label: limitName(l), used: l.used, refill: l.resetsAt ? t('ai.chat.refills', { when: whenText(l.resetsAt) }) : '' })}>
                    <i className="limit-bar"><b style={{ width: `${Math.min(100, l.used)}%` }} /></i>{limitName(l)} {l.used}%
                  </p>
                )) : <p className="ctx-menu-line hint">{t(limitStateKey(p))}</p>}
              </div>
            ))}
          </div>
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Refresh size={16} />} disabled={busy} onClick={refresh}>{t(busy ? 'ai.chat.rereading' : 'ai.chat.limitsRefresh')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

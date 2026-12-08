// 에이전트 탭의 사용 한도(Mac): 폰의 에이전트 탭 줄과 같은 값·같은 차례·같은 상태(window.room.aiLimitsAll → 메인의 remoteLimitsRead, 60초 받아 둔 값).
// 목록 맨 아래 "에이전트 N개 연결됨" 카드 바로 위의 한 줄 단추(가장 많이 쓴 한도 하나를 요약)이고, 누르면 연결한 플랫폼마다 한도 막대를 보이는 메뉴가 열려요.
// 한도 값이 없는 플랫폼은 메뉴에 상태 글("이 플랫폼은 남은 한도를 볼 수 없어요."·"확인 중"·"한도를 읽지 못했어요", app/core/aiLimits.mjs)로 보여요.
// 960×640 창에서도 작업 목록을 밀어내지 않게 늘 한 줄이에요. 느린 조회는 메인이 플랫폼마다 기다리는 시간을 따로 둬 이 줄을 붙잡지 않아요.
import React, { useEffect, useState } from 'react';
import { Icon, Menu } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { whenText } from '../lib/format.js';
import { cleanLimits, limitLevel, limitStateKey, worstLimit } from '../../core/aiLimits.mjs';

let last = null; // 목록을 다시 그릴 때 빈 모양이 잠깐 비치지 않게 모듈에 남겨 둠(AgentFoot 과 같은 방식)
const LEVEL_CLASS = { ok: '', warn: ' warn', full: ' danger' };
const load = (keep) => Promise.resolve(window.room.aiLimitsAll?.()).then((v) => { last = cleanLimits(v); keep(last); }).catch(() => {});

export default function AgentLimits() {
  const { t, locale } = useT();
  const [data, setData] = useState(last);
  const [menu, setMenu] = useState(null);
  useEffect(() => {
    let alive = true;
    const keep = (v) => { if (alive) setData(v); };
    load(keep);
    // 설정에서 에이전트를 연결·해제하면(ohabout-ai-check) 다시 받아요
    const on = () => load(keep);
    window.addEventListener('ohabout-ai-check', on);
    return () => { alive = false; window.removeEventListener('ohabout-ai-check', on); };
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
        {worst ? <span className="agent-limits-worst" title={`${worst.p.name} · ${worst.l.label} ${worst.l.used}%`}>{worst.p.name} {worst.l.used}%</span> : null}
        <Icon.ChevronUp size={12} />
      </button>
      {menu && (
        <Menu anchor={menu} up width={280} onClose={() => setMenu(null)} label={t('ai.chat.limits')}>
          <div className="menu-scroll agent-limits-menu">
            {data.platforms.map((p) => (
              <div key={p.id} role="group" aria-label={p.name}>
                <div className="menu-label">{p.name}</div>
                {p.limits.length ? p.limits.map((l, i) => (
                  <p key={`${l.label}:${i}`} className={`ctx-menu-line limit${LEVEL_CLASS[limitLevel(l.used, data.warnAt)]}`} title={t('ai.chat.limitUsed', { label: l.label, used: l.used, refill: l.resetsAt ? t('ai.chat.refills', { when: whenText(l.resetsAt) }) : '' })}>
                    <i className="limit-bar"><b style={{ width: `${Math.min(100, l.used)}%` }} /></i>{l.label} {l.used}%
                  </p>
                )) : <p className="ctx-menu-line hint">{t(limitStateKey(p, true))}</p>}
              </div>
            ))}
          </div>
        </Menu>
      )}
    </>
  );
}

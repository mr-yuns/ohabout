import React, { useId, useLayoutEffect, useRef } from 'react';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf, shortWhen } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { pathParts } from '../lib/pathParts.js';

/** 이어 갈 수 있는 작업과, 이어 갈 수 없는 작업의 까닭별 묶음(까닭도 줄도 받은 차례 그대로) */
export function adoptGroups(rows) {
  const why = new Map();
  for (const r of rows) if (r.why) why.set(r.why, [...(why.get(r.why) || []), r]);
  return { open: rows.filter((r) => !r.why), blocked: [...why].map(([text, list]) => ({ why: text, rows: list })) };
}

/**
 * [에이전트 작업 가져오기] 창의 작업 줄. 이어 갈 수 없는 작업은 아래에 모으고, 까닭은 묶음 위에 한 번만 보여요.
 * busy 는 옮기는 중인 작업의 key, many 는 플랫폼이 둘 이상(줄마다 아이콘).
 */
export default function AdoptRows({ rows, many = false, busy = '', onPick }) {
  const { t } = useT();
  const id = useId();
  const { open, blocked } = adoptGroups(rows);
  // 글쇠로 고르던 줄이 다른 묶음으로 옮겨지면(그 작업이 일하기 시작함 등) 줄이 새로 그려져 초점이 사라져요: 같은 작업을 따라가요. 그래서 이어 갈 수 없는 줄도 초점은 받아요
  const at = useRef(''), els = useRef(new Map());
  useLayoutEffect(() => {
    if (!at.current || document.activeElement !== document.body) return;
    const el = els.current.get(at.current);
    if (el) el.focus({ preventScroll: true }); else at.current = '';
  });
  const line = (r) => (
    <li key={r.key}>
      <button ref={(el) => { if (el) els.current.set(r.key, el); else els.current.delete(r.key); }} type="button" className={`adopt-row${many ? ' has-ai' : ''}`} disabled={!!busy} aria-disabled={r.why ? true : undefined} tabIndex={r.why ? -1 : undefined} title={r.cwd}
        onFocus={() => { at.current = r.key; }} onBlur={() => { at.current = ''; }} onClick={r.why ? undefined : () => onPick(r)}>
        {many && <AgentIcon icon={agentIconOf(r.ai)} label={aiLabelOf(r.ai)} size={16} />}
        <span className="adopt-name">{r.name || t('workspace.panel.unnamedTask')}</span>
        <span className="adopt-sub">{pathParts(r.cwd).base || r.cwd}{r.at ? ` · ${shortWhen(new Date(r.at).toISOString())}` : ''}</span>
        {busy === r.key && <i className="spin sm" role="img" aria-label={t('workspace.panel.moving')} />}
      </button>
    </li>
  );
  return (
    <>
      {open.map(line)}
      {blocked.map((g, i) => (
        <li key={g.why} className="adopt-blocked">
          <p id={`${id}-${i}`} className="adopt-why">{g.why}</p>
          <ul aria-labelledby={`${id}-${i}`}>{g.rows.map(line)}</ul>
        </li>
      ))}
    </>
  );
}

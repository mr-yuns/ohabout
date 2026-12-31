// 도구 화면의 조각(Mac·폰 함께): 로고, 쓸 수 있는 에이전트, 둥근 추가 단추, 무대의 장면. 모양은 tools.css.
import React, { useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import AgentIcon from './AgentIcon.jsx';
import { chatAgents } from '../lib/agentCatalog.js';
import { stageKey } from '../lib/stageTrack.js';
import { tileOf } from '../lib/tools.js';
import { pickScene } from '../../core/toolPicks.mjs';
import './tools.css';

/** 로고. src: 그림 주소(undefined = 받는 중, '' = 없음). 크기는 처음부터 같아 늦게 와도 자리가 그대로예요 */
export function ToolLogo({ item, src, size = 52, className = '' }) {
  const [bad, setBad] = useState('');
  const has = src && bad !== src;
  const waiting = src === undefined && item?.hasLogo;
  const Tile = Icon[tileOf(item)];
  return (
    <span className={`tool-lg${has ? '' : waiting ? ' wait' : ' tile'}${className ? ` ${className}` : ''}`} style={{ '--lg': `${size}px` }} aria-hidden="true">
      {has ? <img src={src} alt="" draggable="false" onError={() => setBad(src)} /> : waiting ? null : <Tile size={Math.round(size * .46)} sw={1.5} />}
    </span>
  );
}

const AGENTS_SHOWN = ['claude', 'codex', 'cursor', 'gemini', 'kiro'];
/** 도구를 쓸 수 있는 에이전트들(대화 화면으로 쓰는 플랫폼 모두). 앞의 다섯만 그림으로, 나머지는 수로 */
export function ToolAgents({ size = 18, count = false }) {
  const { t } = useT();
  const all = chatAgents();
  const shown = AGENTS_SHOWN.map((id) => all.find((a) => a.id === id)).filter(Boolean);
  const names = all.map((a) => a.label).join(', ');
  return (
    <span className="tool-agents" role="img" aria-label={`${t('tools.detail.agents')}: ${names}`} title={names} style={{ '--ag': `${size}px` }}>
      {shown.map((a) => <i key={a.id}><AgentIcon icon={a.icon} size={size - 3} /></i>)}
      {count && all.length > shown.length && <em>{t('tools.detail.agentsMore', { n: all.length - shown.length })}</em>}
    </span>
  );
}

/** 눌린 그 자리에서 + → 도는 표시 → ✓. 크기는 늘 같아요 */
export function AddMark({ name, busy = false, added = false, onAdd }) {
  const { t } = useT();
  if (added) return <span className="tool-got" role="img" aria-label={t('tools.addedName', { name })}><Icon.Check size={16} /></span>;
  return (
    <button type="button" className={`tool-get${busy ? ' busy' : ''}`} aria-label={busy ? t('tools.adding') : t('tools.addName', { name })} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={(e) => { e.stopPropagation(); if (!busy) onAdd?.(); }}>
      {busy ? <i className="spin" aria-hidden="true" /> : <Icon.Plus size={16} sw={1.8} />}
    </button>
  );
}

/** 무대 왼쪽의 추가 단추: 눌린 자리에서 도는 표시, 끝나면 ✓ */
export function StageAdd({ name, added, busy, onAdd }) {
  const { t } = useT();
  if (added) return <span className="tool-stage-cta got"><Icon.Check size={16} />{t('tools.added')}</span>;
  return <button type="button" className="tool-stage-cta" aria-label={busy ? t('tools.adding') : t('tools.addName', { name })} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={busy ? undefined : onAdd}><span className={busy ? 'in-busy' : ''}>{t('tools.add')}</span>{busy && <i className="spin" aria-hidden="true" />}</button>;
}

function SceneBody({ scene }) {
  const { kind, rows, title } = scene;
  if (kind === 'rows') return <div className="tool-scn">{rows.map((r) => <div className="tool-iss" key={r.text}><i data-tone={r.tone} />{r.id && <em>{r.id}</em>}<span>{r.text}</span><u>{r.side}</u></div>)}</div>;
  if (kind === 'todo') return <div className="tool-scn doc"><b>{title}</b>{rows.map((r) => <p key={r.text}><i />{r.text}</p>)}</div>;
  if (kind === 'points') return <div className="tool-scn doc points"><b>{title}</b>{rows.map((r) => <p key={r.text}><i /><span>{r.text}</span></p>)}</div>;
  if (kind === 'trend') {
    const top = Math.max(...scene.bars);
    return (
      <div className="tool-scn trend">
        <b>{title}</b>
        <div className="tool-bars">{scene.bars.map((n, i) => <i key={i} style={{ height: `${Math.round((n / top) * 100)}%` }} data-high={n > top * .5 || undefined} />)}</div>
        <dl>{rows.map((r) => <div key={r.text}><dt>{r.text}</dt><dd>{r.side}</dd></div>)}</dl>
      </div>
    );
  }
  return ( // design: 왼쪽은 시안의 색과 글자, 오른쪽은 그대로 만든 화면
    <div className="tool-scn design">
      <div className="tool-spec"><span className="tool-swatch"><i /><i /><i /><i /></span><span className="tool-type"><b>Aa</b><b>Aa</b><b>Aa</b></span></div>
      <div className="tool-form"><b>{title}</b><span>{rows[0].text}</span><span>{rows[1].text}</span><u>{rows[2].text}</u></div>
    </div>
  );
}

/** 그 도구가 실제로 쓰이는 장면(꾸밈이라 화면 읽기에는 읽히지 않아요). 없는 도구면 아무것도 그리지 않아요 */
export function ToolScene({ item, src, small = false }) {
  const { t } = useT();
  const scene = pickScene(t, item.key, { small });
  if (!scene) return null;
  return (
    <div className={`tool-scene${small ? ' small' : ''}`} aria-hidden="true">
      <div className="tool-ask">{scene.ask}</div>
      <div className="tool-did"><ToolLogo item={item} src={src} size={18} />{scene.did}</div>
      <SceneBody scene={scene} />
    </div>
  );
}

/** 무대 아래의 점들. 누르면 그 도구로, 화살표 키로도 */
export function StageDots({ stage, names }) {
  const { t } = useT();
  return (
    <div className="tool-dots" onKeyDown={(e) => { const to = stageKey(e.key, stage.at, names.length); stage.box.onKeyDown(e); if (to >= 0) e.currentTarget.children[to]?.focus(); }} onFocus={stage.box.onFocus} onBlur={stage.box.onBlur}>
      {names.map((name, i) => <button key={name} type="button" className={i === stage.at ? 'on' : ''} aria-current={i === stage.at || undefined} aria-label={t('tools.stage.go', { name })} tabIndex={i === stage.at ? 0 : -1} onClick={() => stage.go(i)}><i /></button>)}
    </div>
  );
}

/** 처음 불러오는 동안: 줄과 같은 크기의 회색 자리 */
export function ToolSkeleton({ rows = 6 }) {
  const { t } = useT();
  return <div className="tool-grid" role="status" aria-label={t('common.loading')}>{Array.from({ length: rows }, (_, i) => <div key={i} className="tool-row sk-row" style={{ '--sk-i': i }}><i className="sk" /><span><b className="sk" /><small className="sk" /></span></div>)}</div>;
}

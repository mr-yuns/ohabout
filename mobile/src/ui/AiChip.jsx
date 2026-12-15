// 입력칸 오른쪽 아래의 플랫폼 칩 하나와 그 시트의 공용 부품(2026-12-15 소유자 결정, Mac AiChat.jsx AiMeter 의 .ai-chip · AiOptionsPanel.jsx 와 같은 차례·같은 말).
//   칩: 플랫폼 아이콘 · 이름(굵게) · 모델 · 추론 강도(흐리게) · (시작한 작업이면 자물쇠) ▾. 채널은 "내 봇 · 플랫폼", 봇을 쓰지 않으면 "봇 사용 안 함".
//   시트: 위에 플랫폼 줄(PickRow), 아래에 그 플랫폼의 모델 목록과 추론 강도 막대(ModelPane). 폰에서 바꿀 수 있는 것은 켜진 Mac 이 받는 모델·추론 강도뿐이라 그것만 보여요.
// 추론 강도 막대는 막대·채움·손잡이를 따로 그려 고른 단계로 미끄러져 가요(설정 › 화면 › 밝기와 같은 움직임). 끌기·키보드는 위에 겹친 투명한 range 가 받아요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { effortAt, effortIndex, effortNowText, effortUnknown } from '@app/lib/effort.js';
import { EFFORT_LABEL } from '../../../app/electron/aiOptions.mjs';
import { followLabel } from '../../../app/electron/agentPlatforms.mjs';
import { Choice, Icon, Spinner, haptic } from './parts.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';
import './aiChip.css';

/** 켜진 Mac 이 알려 준 대화형 플랫폼·모델 목록(remote.info). Mac 이 꺼져 있으면 null 이 아니라 'off' */
export function useMacAis(room) {
  const remote = room.remote;
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [ais, setAis] = useState(null);
  useEffect(() => {
    if (!sid || off) { setAis('off'); return undefined; }
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) setAis(Array.isArray(v?.ais) ? v.ais : []); }, () => { if (live) setAis('off'); });
    return () => { live = false; };
  }, [remote, sid, off, gen]);
  return ais;
}

/** 칩에 붙는 "모델 · 추론 강도"(고른 것만, 모델은 Mac 이 알려 준 이름) */
export function modelText(ais, ai, opts) {
  if (!opts) return '';
  const models = (Array.isArray(ais) ? ais.find((a) => a.id === ai)?.choices : null) || [];
  const model = opts.model ? models.find((m) => m.id === opts.model)?.name || opts.model : '';
  return [model, opts.effort ? EFFORT_LABEL[opts.effort] || opts.effort : ''].filter(Boolean).join(' · ');
}

/**
 * 입력칸의 플랫폼 칩. 화면 읽기 프로그램에는 이름과 모델을 함께 읽어요.
 * @param {{ icon: string, name: string, detail?: string, locked?: boolean, open?: boolean, disabled?: boolean, onOpen: () => void }} p
 */
export function AiChip({ icon, name, detail = '', locked = false, open = false, disabled = false, onOpen }) {
  return (
    <button type="button" className="ai-chip" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} aria-label={[name, detail].filter(Boolean).join(' · ')}
      onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); onOpen(); }}>
      <PlatformIcon id={icon} label={name} size={14} />
      <b className="ai-chip-name">{name}</b>
      {detail ? <span className="ai-chip-model">{detail}</span> : null}
      {locked ? <Icon.Lock size={11} className="ai-chip-lock" /> : null}
      <Icon.Down size={10} />
    </button>
  );
}

/** 시트의 한 줄(Mac 칸 왼쪽 줄 모양): 앞 아이콘 · 이름 · 오른쪽 작은 글(hint) · 고른 줄이면 체크 */
export function PickRow({ icon, label, hint, checked, disabled, onClick, more = false, role, sub }) {
  return (
    <button type="button" className={`sheet-item bs-row${sub ? ' has-sub' : ''}`} role={role} aria-checked={role === 'radio' ? !!checked : undefined} disabled={disabled}
      onClick={() => { haptic(role === 'radio' ? 'select' : 'tap'); onClick(); }}>
      {icon ? <span className="bs-icon" aria-hidden="true">{icon}</span> : null}
      {sub ? <span className="sheet-item-text"><span>{label}</span><small>{sub}</small></span> : <span className="bs-label">{label}</span>}
      {hint ? <span className="bs-hint">{hint}</span> : null}
      {checked ? <Icon.Check size={16} className="bs-check" /> : null}
      {more ? <Icon.Right size={14} className="bs-more" /> : null}
    </button>
  );
}

export const PaneHead = ({ label, children }) => <div className="bs-head"><h3>{label}</h3>{children}</div>;

/**
 * 추론 강도 막대(Mac AiOptionsPanel.jsx EffortBar 와 같은 규칙): 기본값이면 흐리게, 그 단계를 모르면 손잡이를 그리지 않아요.
 * 끄는 동안은 화면만 바꾸고, 손을 뗀 뒤(마지막 값) 한 번 저장해요.
 */
export function EffortSlider({ steps, value, modelDefault = '', onChange }) {
  const { t } = useT();
  const [draft, setDraft] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const now = draft ?? value;
  const isDefault = !now;
  const idx = effortIndex(steps, now, modelDefault);
  const unknown = effortUnknown(steps, now, modelDefault);
  const label = t('bots.setup.row.effort');
  const nowText = effortNowText(steps, now, modelDefault, t('ai.chat.default'));
  const commit = (v) => {
    setDraft(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setDraft(null); if (v !== value) onChange(v); }, 300);
  };
  return (
    <div className="effort-row">
      <div className="effort-head">
        <span className="effort-label">{label}</span>
        <span className="effort-now">{nowText}</span>
        <button type="button" className="effort-reset" disabled={isDefault} onClick={() => { haptic('select'); commit(''); }}>{t('ai.chat.toDefault')}</button>
      </div>
      <div className={`effort-slider${isDefault ? ' is-default' : ''}${unknown ? ' no-thumb' : ''}`} style={{ '--fill': !unknown && steps.length > 1 ? idx / (steps.length - 1) : 0 }}>
        <div className="effort-track">
          <span className="effort-fill" aria-hidden="true" />
          <span className="effort-thumb" aria-hidden="true" />
          <input type="range" min={0} max={steps.length - 1} step={1} value={idx} aria-label={label} aria-valuetext={nowText}
            onChange={(e) => { haptic('select'); commit(effortAt(steps, e.target.value)); }}
            // 기본값일 때 손잡이 자리를 누르면 값이 바뀌지 않아 change 가 오지 않아요. 누른 단계를 그대로 골라요.
            onPointerUp={(e) => { if (isDefault) commit(effortAt(steps, e.currentTarget.value)); }} />
        </div>
        <div className="effort-ticks" aria-hidden="true">{steps.map((s) => <i key={s.value} />)}</div>
        <div className="effort-ends"><span>{steps[0]?.label}</span><span>{steps[steps.length - 1]?.label}</span></div>
      </div>
    </div>
  );
}

/**
 * 그 플랫폼의 모델 목록(첫 줄 "기본 설정 · 기본 모델") + 추론 강도 막대(그 모델이 단계를 알 때만, withEffort 가 false 면 빼요).
 * @param {{ ai: string, ais: Array|'off'|null, opts: { model: string, effort: string }, save: (patch: object, note: string) => Promise<boolean>, withEffort?: boolean, name?: string }} p
 */
export function ModelPane({ ai, ais, opts, save, withEffort = true, name = 'mac-model' }) {
  const { t } = useT();
  const entry = Array.isArray(ais) ? ais.find((a) => a.id === ai) : null;
  const models = entry?.choices || [];
  const cur = opts?.model || '';
  const shown = cur ? models.find((m) => m.id === cur) : models[0];
  const steps = (Array.isArray(shown?.efforts) ? shown.efforts : []).map((v) => ({ value: v, label: EFFORT_LABEL[v] || v }));
  const pickModel = async (id) => {
    if (id === cur) return;
    const next = id ? models.find((m) => m.id === id) : models[0];
    const keep = (next?.efforts || []).includes(opts?.effort || '');
    await save({ model: id, ...(keep ? {} : { effort: '' }) }, t('bots.chips.modelSaved', { name: id ? next?.name || id : t('ai.chat.defaultModel') }));
  };
  const pickEffort = (v) => save({ effort: v }, t('bots.chips.effortSaved', { name: v ? EFFORT_LABEL[v] || v : t('ai.chat.default') }));
  return (
    <div className="model-pane">
      <PaneHead label={t('ai.chat.model')} />
      {ais === null ? <p className="bs-note"><Spinner small /> {t('common.loading')}</p> : null}
      {ais === 'off' ? <p className="bs-note">{t('mobile.svc.chipsMacOff')}</p> : null}
      {Array.isArray(ais) ? (
        <div className="pick-sheet-list">
          <Choice name={name} checked={!cur} label={followLabel()} hint={t('ai.chat.defaultModel')} onChange={() => pickModel('')} />
          {models.map((m) => <Choice key={m.id} name={name} checked={cur === m.id} label={m.name || m.id} onChange={() => pickModel(m.id)} />)}
          {cur && !models.some((m) => m.id === cur) ? <Choice name={name} checked label={cur} onChange={() => {}} /> : null}
        </div>
      ) : null}
      {withEffort && steps.length ? <EffortSlider key={`${ai}:${shown?.id || ''}`} steps={steps} value={opts?.effort || ''} modelDefault={shown?.defaultEffort || ''} onChange={pickEffort} /> : null}
    </div>
  );
}

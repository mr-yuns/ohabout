// 모델·추론 강도 칸(하나뿐): 모든 플랫폼(Claude·Codex·ACP 에이전트)이 같은 칸·같은 차례로 고를 것을 다 보여요(2026-12-15 소유자 결정).
// 위에서 아래로: 모델 목록(✓·기본 설정) → 추론 강도 막대(낮음…최고, [기본값으로]. ACP 는 에이전트가 부르는 이름, 예: 생각 수준) →
// 켜고 끄는 것(스위치: Claude 빠르게·생각 없이 답하기, Codex 빠르게 등) → 여러 값 가운데 고르는 것(나눔 단추: 추론 요약·답 길이·ACP 에이전트 설정).
// 플랫폼이 지원하지 않는 것만 빠져요. 입력칸의 모델 칩과 채널 봇 메뉴의 모델 줄(AiChat.jsx AiMeter)이 이 칸을 열어요.
import React, { useMemo } from 'react';
import { BusyButton, Menu, MenuItem, Toggle } from '../ui.jsx';
import { MiniSeg } from './MiniSeg.jsx';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { effortAt, effortIndex, effortNowText, effortUnknown } from '../lib/effort.js';
import { followLabel, isAcpPlatform } from '../../electron/agentPlatforms.mjs';
import { optionChoices, sortModels } from '../../electron/aiOptions.mjs';

// 세부 설정 항목 이름(고를 값이 기본값뿐인 항목은 보이지 않습니다)
export const OPTION_LABEL = tTable('ai.chat.optionLabel', ['effort', 'speed', 'thinking', 'summary', 'verbosity']);

// Codex 는 모델마다 기본 추론 강도를 알려 줍니다(Claude 는 알려 주지 않음).
export function modelDefaultEffort(models, id) {
  const m = id ? models.find((x) => x.id === id) : models.find((x) => x.isDefault);
  return m?.defaultEffort || '';
}

// ACP 의 생각 수준(category 'thought_level')은 추론 강도 막대로 보여요(고를 것이 둘 이상일 때).
export const thoughtSetting = (settings = []) => settings.find((s) => s.category === 'thought_level' && s.options.length > 1) || null;

/**
 * 추론 강도 막대의 단계·값: Claude·Codex 는 모델이 알려 준 추론 강도, ACP 는 생각 수준 설정.
 * → { steps: [{ value, label }], value, modelDefault, label, thought }
 */
export function effortOf(ai, info, opts) {
  const all = info?.models || [];
  if (isAcpPlatform(ai)) {
    const thought = thoughtSetting(info?.settings || []);
    if (!thought) return { steps: [], value: '', modelDefault: '', label: OPTION_LABEL.effort, thought: null };
    return { steps: thought.options.map((o) => ({ value: o.value, label: o.name })), value: opts.config?.[thought.id] || '', modelDefault: info?.state === 'live' ? thought.current || '' : '', label: thought.name, thought };
  }
  const steps = (optionChoices(ai, all, opts.model).effort || []).filter((c) => c.value !== '');
  return { steps, value: opts.effort || '', modelDefault: modelDefaultEffort(all, opts.model), label: OPTION_LABEL.effort, thought: null };
}

// 추론 강도: 단계 눈금이 있는 막대. 기본값이면 흐리게 보이고 손잡이는 모델 기본 단계에 둡니다.
// 그 단계를 모르면(Claude) 손잡이를 그리지 않습니다. 맨 앞에 놓이면 "낮음"을 고른 것처럼 보이기 때문입니다.
export function EffortBar({ steps, value, modelDefault, onChange, label = OPTION_LABEL.effort }) {
  const { t } = useT();
  const isDefault = !value;
  const idx = effortIndex(steps, value, modelDefault);
  const unknown = effortUnknown(steps, value, modelDefault);
  return (
    <div className="ai-opt-row">
      <div className="effort-head">
        <span className="menu-label">{label}</span>
        <span className="effort-now">{effortNowText(steps, value, modelDefault, t('ai.chat.default'))}</span>
        <button type="button" className="effort-reset" disabled={isDefault} onClick={() => onChange('')}>{t('ai.chat.toDefault')}</button>
      </div>
      <div className={`effort-slider${isDefault ? ' is-default' : ''}${unknown ? ' no-thumb' : ''}`} style={{ '--fill': !unknown && steps.length > 1 ? idx / (steps.length - 1) : 0 }}>
        <input type="range" min={0} max={steps.length - 1} step={1} value={idx} aria-label={label} aria-valuetext={effortNowText(steps, value, modelDefault, t('ai.chat.default'))} onChange={(e) => onChange(effortAt(steps, e.target.value), true)}
          // 기본값일 때 손잡이가 놓인 자리(보이지 않는 맨 앞 포함)를 누르면 값이 바뀌지 않아 change 가 오지 않습니다. 누른 단계를 그대로 고릅니다.
          onPointerUp={(e) => isDefault && onChange(effortAt(steps, e.currentTarget.value))} />
        <div className="effort-ticks" aria-hidden="true">{steps.map((s) => <i key={s.value} />)}</div>
        <div className="effort-ends"><span>{steps[0]?.label}</span><span>{steps[steps.length - 1]?.label}</span></div>
      </div>
    </div>
  );
}

/**
 * @param {object} p
 * @param {Element} p.anchor 연 단추 @param {boolean} p.beside 메뉴 안의 줄에서 열면 그 줄 옆에(아니면 위로)
 * @param {string} p.ai 플랫폼 @param {object} p.info ai:info 결과(models·settings·state·probe·planMode) @param {object} p.opts 지금 값
 * @param {(key: string|object, value?: any, delay?: number) => void} p.change 값 바꾸기(AiMeter 의 change) @param {(id: string, value: string) => void} p.setConfig ACP 설정 바꾸기
 * @param {string} p.agentName 플랫폼 이름("○○ 기본값 따르기") @param {boolean} p.preparing ACP 목록 받는 중 @param {() => void} p.onPrepare ACP 목록 받기
 * @param {boolean} p.withModes 승인 방식 쪽 값(Codex 계획 모드 스위치, ACP 의 모드 종류 설정)도 이 칸에서 고름. 입력칸에 따로 칩이 있으면 false.
 */
export default function AiOptionsPanel({ anchor, beside = false, ai, info, opts, change, setConfig, agentName, preparing = false, onPrepare, withModes = false, onClose }) {
  const { t } = useT();
  const acp = isAcpPlatform(ai);
  const allModels = info?.models || [];
  // ACP 는 에이전트가 준 차례 그대로(에이전트가 정한 우선순위), Claude·Codex 는 계열끼리 모으고 새 버전이 위
  const models = useMemo(() => (acp ? allModels : sortModels(allModels.filter((m) => m.id !== 'default'))), [allModels, acp]);
  const choices = acp ? {} : optionChoices(ai, allModels, opts.model);
  const effort = effortOf(ai, info, opts);
  const settings = acp ? (info?.settings || []).filter((s) => s !== effort.thought && (withModes || s.category !== 'mode')) : [];
  const setEffort = (v, drag) => (effort.thought ? setConfig(effort.thought.id, v) : change('effort', v, drag ? 150 : 0));
  // ACP 에이전트 설정 하나: 고를 것이 적으면 나눔 단추, 많으면 목록
  const cfgRow = (s) => (
    <div key={s.id} className="ai-opt-row">
      <div className="menu-label" title={s.description || undefined}>{s.name}</div>
      {s.options.length <= 4
        ? <MiniSeg label={s.name} value={opts.config?.[s.id] || ''} onChange={(v) => setConfig(s.id, v)} options={[{ value: '', label: followLabel(agentName) }, ...s.options.map((o) => ({ value: o.value, label: o.name }))]} />
        : (
          <div className="menu-scroll ai-opt-list">
            <MenuItem checked={!opts.config?.[s.id]} onClick={() => setConfig(s.id, '')}>{followLabel(agentName)}</MenuItem>
            {s.options.map((o) => <MenuItem key={o.value} checked={opts.config?.[s.id] === o.value} danger={o.risky} hint={o.risky ? t('ai.chat.risky') : undefined} title={o.description || undefined} onClick={() => setConfig(s.id, o.value)}>{o.name}</MenuItem>)}
          </div>
        )}
    </div>
  );
  return (
    <Menu anchor={anchor} {...(beside ? { side: 'right', beside: true } : { up: true })} onClose={onClose} width={280} reflow={`${opts.model}|${Object.keys(choices).join()}|${settings.length}`}>
      <div className="mode-head"><span className="menu-label">{t('ai.chat.model')}</span></div>
      <div className="menu-scroll ai-opt-models">
        <MenuItem checked={!opts.model} onClick={() => { change('model', ''); onClose(); }}>{followLabel(agentName)}<span className="mi-sub">{t('ai.chat.defaultModel')}</span></MenuItem>
        {models.map((m) => <MenuItem key={m.id} checked={opts.model === m.id} title={acp && m.description ? m.description : undefined} onClick={() => { change('model', m.id); onClose(); }}>{m.name}</MenuItem>)}
      </div>
      {effort.steps.length > 0 && <EffortBar steps={effort.steps} value={effort.value} modelDefault={effort.modelDefault} label={effort.label} onChange={setEffort} />}
      {Object.entries(choices).map(([key, list]) => {
        if (key === 'effort') return null;
        const steps = list.filter((c) => c.value !== '');
        // 고를 것이 하나뿐(기본값 아니면 그것)인 항목은 켜고 끄는 스위치 한 줄
        if (steps.length === 1) {
          const on = opts[key] === steps[0].value;
          const label = steps[0].label;
          return (
            <div key={key} className="ai-opt-row ai-opt-line">
              <span className="menu-label">{label}</span>
              <Toggle checked={on} onChange={(v) => change(key, v ? steps[0].value : '')} label={label} />
            </div>
          );
        }
        return (
          <div key={key} className="ai-opt-row">
            <div className="menu-label">{OPTION_LABEL[key]}</div>
            <MiniSeg label={OPTION_LABEL[key]} value={opts[key]} onChange={(v) => change(key, v)} options={list.map((c) => ({ value: c.value, label: c.label }))} />
          </div>
        );
      })}
      {/* Codex 계획 모드(#9): 이 Codex 가 알려 줄 때만. 승인 방식과 따로 켜고 꺼요(계획을 승인하면 원래 승인 방식으로 돌아감). */}
      {withModes && ai === 'codex' && info?.planMode && (
        <div className="ai-opt-row ai-opt-line">
          <span className="menu-label">{t('main.aiOptions.codexMode.plan.label')}</span>
          <Toggle checked={opts.collab === 'plan'} onChange={(v) => change('collab', v ? 'plan' : '')} label={t('main.aiOptions.codexMode.plan.label')} />
        </div>
      )}
      {settings.map(cfgRow)}
      {acp && (info?.state === 'none' ? (
        <div className="ai-acp-note">
          {info.probe?.state === 'loading' || preparing
            ? <p className="hint" role="status"><span className="ai-shimmer">{t('ai.chat.acpLoading', { name: agentName })}</span></p>
            : <p className="hint">{info.probe?.state === 'failed' ? t('ai.chat.acpFailed', { name: agentName, error: info.probe.error || '' }) : t('ai.chat.acpNone', { name: agentName })} {t('ai.chat.acpMeanwhile', { name: agentName })}</p>}
          {info.probe?.state !== 'loading' && <BusyButton className="btn sm" busy={preparing} busyText={t('ai.chat.receiving')} onClick={onPrepare}>{info.probe?.state === 'failed' ? t('ai.chat.receiveAgain') : t('ai.chat.receiveNow')}</BusyButton>}
        </div>
      ) : !allModels.length && !(info?.settings || []).length ? (
        <p className="hint ai-acp-note">{t('ai.chat.acpNoChoices', { name: agentName })}</p>
      ) : info?.state === 'saved' ? (
        <p className="hint ai-acp-note">{t('ai.chat.acpSaved', { name: agentName })}</p>
      ) : null)}
    </Menu>
  );
}

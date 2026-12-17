// 모델·추론 강도 칸(하나뿐): 모든 플랫폼(Claude·Codex·ACP 에이전트)이 같은 칸·같은 차례로 고를 것을 다 보여요(2026-12-15 소유자 결정).
// 위에서 아래로: 모델 목록(✓·기본 설정) → 추론 강도 막대(낮음…최고, [기본값으로]. ACP 는 에이전트가 부르는 이름, 예: 생각 수준) →
// 켜고 끄는 것(스위치: Claude 빠르게·생각 없이 답하기, Codex 빠르게 등) → 여러 값 가운데 고르는 것(나눔 단추: 추론 요약·답 길이·ACP 에이전트 설정).
// 고르는 부품은 Mac·폰 공용 부품이에요: 나눔 단추는 MiniSeg(SlideGroup), 추론 강도는 StepRange(ui/slide.jsx), 스위치는 Toggle. 고른 표시·손잡이가 같은 스프링으로 미끄러져요.
// 플랫폼이 지원하지 않는 것만 빠져요. 입력칸 오른쪽 아래의 칩 하나(AiChat.jsx AiMeter: 채널·작업 공간·에이전트 탭)가 이 칸을 열어요.
// 입력칸에서 열면 두 칸이에요(2026-12-15 소유자 결정): 왼쪽은 플랫폼 목록, 오른쪽은 고른 플랫폼의 모델·추론 강도·설정. 플랫폼을 골라도 칸은 닫히지 않아요.
import React, { useMemo } from 'react';
import { BusyButton, Icon, Menu, MenuItem, StepRange, Toggle } from '../ui.jsx';
import { MiniSeg } from './MiniSeg.jsx';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { effortAt, effortIndex, effortNowText, effortUnknown } from '../lib/effort.js';
import { followLabel, isAcpPlatform } from '../../electron/agentPlatforms.mjs';
import { optionChoices, sortModels } from '../../electron/aiOptions.mjs';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { Shimmer } from '../ui/Shimmer.jsx';

// 플랫폼을 고르면 칩이 새로 그려질 수 있어요(작업 공간·새 작업 탭이 그 플랫폼으로 바뀜). 새로 그려진 같은 자리의 칩이 칸을 이어서 열게 잠깐 적어 둬요.
let reopen = { key: '', at: 0 };
export const keepPanelOpen = (key) => { reopen = { key, at: Date.now() }; };
export const reopenPending = (key) => !!key && reopen.key === key && Date.now() - reopen.at < 5000;
export function takePanelOpen(key) {
  const hit = !!key && reopen.key === key && Date.now() - reopen.at < 5000;
  if (hit) reopen = { key: '', at: 0 };
  return hit;
}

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
      {/* 손잡이와 채움이 새 단계로 미끄러져요(ui/slide.jsx 의 StepRange, Seg 와 같은 스프링) */}
      <div className="effort-slider">
        <StepRange value={idx} max={steps.length - 1} dim={isDefault} noThumb={unknown} aria-label={label} aria-valuetext={effortNowText(steps, value, modelDefault, t('ai.chat.default'))} onChange={(i) => onChange(effortAt(steps, i), true)}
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
 * @param {Element} p.anchor 연 단추
 * @param {string} p.ai 플랫폼(채널 봇을 쓰지 않으면 '') @param {object} p.info ai:info 결과(models·settings·state·probe·planMode) @param {object} p.opts 지금 값
 * @param {(key: string|object, value?: any, delay?: number) => void} p.change 값 바꾸기(AiMeter 의 change) @param {(id: string, value: string) => void} p.setConfig ACP 설정 바꾸기
 * @param {string} p.agentName 플랫폼 이름("기본 설정") @param {boolean} p.preparing ACP 목록 받는 중 @param {() => void} p.onPrepare ACP 목록 받기
 * @param {boolean} p.withModes 승인 방식 쪽 값(Codex 계획 모드 스위치, ACP 의 모드 종류 설정)도 이 칸에서 고름(채널 봇은 승인 방식이 없어 false)
 * @param {object} [p.platforms] 왼쪽 칸 { head, headExtra, items: [{ id, icon, label, note, on, disabled, title, divider, group }], onPick, footer, recheck, checking, off, offText }
 * @param {string[]} [p.optionKeys] 보일 세부 설정 종류(없으면 플랫폼이 아는 것 전부). 서비스 봇은 저장하는 모델·추론 강도만 보여요.
 * @param {'left'|'right'} [p.align] 칸을 단추의 어느 끝에 맞출지(입력칸 오른쪽 칩은 right, 서비스 봇 입력칸의 왼쪽 칩은 left)
 */
export default function AiOptionsPanel({ anchor, ai, info, opts, change, setConfig, agentName, preparing = false, onPrepare, withModes = false, platforms = null, optionKeys = null, align = 'right', onClose }) {
  const { t } = useT();
  const acp = isAcpPlatform(ai);
  const allModels = info?.models || [];
  // ACP 는 에이전트가 준 차례 그대로(에이전트가 정한 우선순위), Claude·Codex 는 계열끼리 모으고 새 버전이 위
  const models = useMemo(() => (acp ? allModels : sortModels(allModels.filter((m) => m.id !== 'default'))), [allModels, acp]);
  const allChoices = acp || !ai ? {} : optionChoices(ai, allModels, opts.model);
  const choices = optionKeys ? Object.fromEntries(Object.entries(allChoices).filter(([k]) => optionKeys.includes(k))) : allChoices;
  const effort = ai ? effortOf(ai, info, opts) : { steps: [] };
  const settings = acp ? (info?.settings || []).filter((s) => s !== effort.thought && (withModes || s.category !== 'mode')) : [];
  const setEffort = (v, drag) => (effort.thought ? setConfig(effort.thought.id, v) : change('effort', v, drag ? 150 : 0));
  // 모델을 고르면 칸 하나짜리는 닫고, 두 칸은 그대로 둬요(아래 설정을 이어 고를 수 있게).
  const pickModel = (id) => { change('model', id); if (!platforms) onClose(); };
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
  const body = !info ? <p className="hint ai-opt-wait" role="status">{t('ai.chat.modelCheckingShort')}</p> : (
    <>
      <div className="mode-head"><span className="menu-label">{t('ai.chat.model')}</span></div>
      <div className="menu-scroll ai-opt-models">
        <MenuItem checked={!opts.model} onClick={() => pickModel('')}>{followLabel(agentName)}<span className="mi-sub">{t('ai.chat.defaultModel')}</span></MenuItem>
        {models.map((m) => <MenuItem key={m.id} checked={opts.model === m.id} title={acp && m.description ? m.description : undefined} onClick={() => pickModel(m.id)}>{m.name}</MenuItem>)}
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
            ? <p className="hint" role="status"><Shimmer text={t('ai.chat.acpLoading', { name: agentName })} /></p>
            : <p className="hint">{info.probe?.state === 'failed' ? t('ai.chat.acpFailed', { name: agentName, error: info.probe.error || '' }) : t('ai.chat.acpNone', { name: agentName })} {t('ai.chat.acpMeanwhile', { name: agentName })}</p>}
          {info.probe?.state !== 'loading' && <BusyButton className="btn sm" busy={preparing} busyText={t('ai.chat.receiving')} onClick={onPrepare}>{info.probe?.state === 'failed' ? t('ai.chat.receiveAgain') : t('ai.chat.receiveNow')}</BusyButton>}
        </div>
      ) : !allModels.length && !(info?.settings || []).length ? (
        <p className="hint ai-acp-note">{t('ai.chat.acpNoChoices', { name: agentName })}</p>
      ) : info?.state === 'saved' ? (
        <p className="hint ai-acp-note">{t('ai.chat.acpSaved', { name: agentName })}</p>
      ) : null)}
    </>
  );
  const reflow = `${ai}|${info ? 1 : 0}|${opts.model}|${Object.keys(choices).join()}|${settings.length}`;
  if (!platforms) return <Menu anchor={anchor} up onClose={onClose} width={280} reflow={reflow}>{body}</Menu>;
  return (
    <Menu anchor={anchor} up align={align === 'right' ? 'right' : undefined} onClose={onClose} width={560} className="ai-opt-two" label={t('ai.chat.platformPanel')} reflow={`${reflow}|${platforms.items.length}|${platforms.off ? 1 : 0}`}>
      <div className="ai-opt-plats">
        <div className="mode-head">
          <span className="menu-label">{platforms.head}</span>{platforms.headExtra}
          {platforms.recheck && (
            <button type="button" className="mode-refresh" onClick={platforms.recheck} disabled={platforms.checking} aria-busy={platforms.checking || undefined} aria-label={platforms.checking ? t('flow.startDialog.checkingNow') : t('flow.startDialog.refresh')} title={t('flow.startDialog.refresh')}>
              {platforms.checking ? <i className="spin sm" aria-hidden="true" /> : <Icon.Refresh size={14} />}
            </button>
          )}
        </div>
        {platforms.items.map((it) => (
          <React.Fragment key={it.id}>
            {it.divider && <div className="menu-sep" role="separator" />}
            {it.group && <div className="menu-label ai-opt-group">{it.group}</div>}
            <MenuItem icon={<AgentIcon icon={agentIconOf(it.icon || it.id)} label={it.label} size={15} muted={!!it.disabled} />} checked={it.on === undefined ? undefined : !!it.on} radio disabled={!!it.disabled} title={it.title}
              onClick={() => platforms.onPick(it.id)}>
              <span className="mode-name">{it.label}</span>{it.note && <span className="mode-desc">{it.note}</span>}
            </MenuItem>
          </React.Fragment>
        ))}
        {platforms.footer}
      </div>
      <div className="ai-opt-main">
        {platforms.off ? <p className="hint ai-opt-off">{platforms.offText}</p> : body}
      </div>
    </Menu>
  );
}

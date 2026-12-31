// 입력칸 오른쪽 아래의 플랫폼 칩 하나와 그 시트의 공용 부품(2026-12-15 소유자 결정, Mac AiChat.jsx AiMeter 의 .ai-chip · AiOptionsPanel.jsx 와 같은 차례·같은 말).
//   칩: 플랫폼 아이콘 · 이름(굵게) · 모델 · 추론 강도(흐리게) · (시작한 작업이면 자물쇠) ▾. 채널의 내 봇 칩은 이름 없이 아이콘 · 모델 · 추론 강도, 봇을 쓰지 않으면 "봇 사용 안 함".
//   플랫폼이 칩 밖에 이미 보이는 곳(작업 화면 머리글, 새 작업 시트 제목)은 이름 없이 아이콘 · 모델 · 추론 강도, 서비스 봇처럼 플랫폼을 바꾸는 칩만 이름을 보여요.
//   시트: 위에 플랫폼 줄(PickRow), 아래에 그 플랫폼의 모델 목록과 추론 강도 막대(ModelPane). 폰에서 바꿀 수 있는 것은 켜진 Mac 이 받는 모델·추론 강도뿐이라 그것만 보여요.
// 추론 강도 막대는 Mac 과 같은 공용 StepRange(ui/slide.jsx)라 손잡이·채움이 고른 단계로 미끄러져 가요(설정 › 화면 › 밝기와 같은 움직임).
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { modelName } from '@app/lib/agentDetail.js';
import { effortAt, effortIndex, effortName } from '@app/lib/effort.js';
import { EFFORT_LABEL } from '../../../app/electron/aiOptions.mjs';
import { Choice, Icon, Spinner, StepRange, haptic } from './parts.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';
import { macWhy } from './macWhy.js';
import './aiChip.css';

const RELINK_MS = 15e3;
/** 켜진 Mac 이 알려 준 대화형 플랫폼·모델 목록(remote.info). 받지 못하면 null 이 아니라 'off'(꺼짐·폰 사용 꺼짐·답 없음, 까닭은 macWhy.js) */
export function useMacAis(room, ai = '', remote = room.remote) {
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [ais, setAis] = useState(null);
  const unlinked = platformUnlinked(ais, ai);
  useEffect(() => {
    if (!sid || off) { setAis('off'); return undefined; }
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) setAis(Array.isArray(v?.ais) ? v.ais : []); }, () => { if (live) setAis('off'); });
    // 앱으로 돌아오면 다시 읽어요: 그사이 Mac 에서 플랫폼을 연결하거나 끊었을 수 있어요(실패하면 보이던 값 그대로)
    const again = () => { readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live && Array.isArray(v?.ais)) setAis(v.ais); }, () => {}); };
    room.on?.('foreground', again);
    return () => { live = false; room.off?.('foreground', again); };
  }, [room, remote, sid, off, gen]);
  // 보고 있는 플랫폼(ai)의 연결이 끊겨 있으면 이어질 때까지 다시 읽어요: Mac 에서 로그인하면 안내가 저절로 사라지게
  useEffect(() => {
    if (!unlinked || off) return undefined;
    let live = true;
    const timer = setInterval(() => { if (remote.mac) readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live && Array.isArray(v?.ais)) setAis(v.ais); }, () => {}); }, RELINK_MS);
    return () => { live = false; clearInterval(timer); };
  }, [remote, unlinked, off, sid]);
  return ais;
}

/** 켜진 Mac 에 이 플랫폼이 연결돼 있지 않은지(ais: useMacAis, 연결한 것만 와요). 아직 모르거나(읽는 중·Mac 꺼짐) 목록이 비면 말하지 않아요. */
export function platformUnlinked(ais, ai) {
  if (!Array.isArray(ais) || !ais.length || !ai) return false;
  const row = ais.find((x) => x.id === ai);
  return !row || row.login === 'needed';
}

/**
 * 고르지 않은 모델·추론 강도('')가 실제로 쓰는 값(Mac aiOptions.mjs shownAiOptions 와 같은 규칙, 2026-12-18 "기본 설정" 없음):
 * 모델은 Mac 이 알려 준 목록(맨 위가 첫째)의 첫 모델(그 모델로 실행), 추론 강도는 Mac 이 그 작업의 폴더로 푼 단계(usualEffort), 없으면 그 모델의 defaultEffort 로 알려 준 단계(보통, 그 단계로 실행).
 * 그 모델에 없는 단계는 보이지 않아요. 목록을 모르면 ''.
 * → { model, effort, entry: 그 모델 줄 }
 */
export function topChoice(models, opts) {
  const list = Array.isArray(models) ? models : [];
  const id = opts?.model || list[0]?.id || '';
  const entry = list.find((m) => m.id === id) || null;
  const efforts = Array.isArray(entry?.efforts) ? entry.efforts : [];
  const picked = opts?.effort && (!entry || efforts.includes(opts.effort)) ? opts.effort : '';
  const effort = picked || [opts?.usualEffort, entry?.defaultEffort].find((v) => efforts.includes(v)) || '';
  return { model: id, effort, entry };
}

/** 칩에 붙는 모델 이름과 추론 강도 이름을 따로 → { model, effort }(모르면 ''). 좁은 칩이 조각을 통째로 뺄 때 써요(app/src/lib/chipFit.js). */
export function modelParts(ais, ai, opts) {
  if (!opts) return { model: '', effort: '' };
  const models = (Array.isArray(ais) ? ais.find((a) => a.id === ai)?.choices : null) || [];
  const top = topChoice(models, opts);
  const model = top.model ? modelName(top.model, models) : ''; // Mac 이 꺼져 목록이 없어도 "claude-opus-4-5" 대신 "Opus 4.5"
  return { model, effort: model && top.effort ? EFFORT_LABEL[top.effort] || top.effort : '' };
}

/** 칩에 붙는 "모델 · 추론 강도"(고르지 않았으면 맨 위 모델·플랫폼이 쓰는 단계, 그 단계를 모르면 모델만. 모델은 Mac 이 알려 준 이름) */
export function modelText(ais, ai, opts) {
  const { model, effort } = modelParts(ais, ai, opts);
  return [model, effort].filter(Boolean).join(' · ');
}

/**
 * 입력칸의 플랫폼 칩. 화면 읽기 프로그램에는 이름과 모델을 함께 읽어요.
 * hideName: 이름은 아이콘·머리글이 말하므로 칩 글에서 빼요(작업 화면 단계 C G3, 새 작업 시트 제목). 화면 읽기에는 그대로 읽어요.
 * label: 화면 읽기에 읽을 모델 글(칩에서 조각을 뺐어도 전체를 읽게). 없으면 detail.
 * fit: 좁은 폭 맞추기를 하는 칩(말줄임 대신 조각을 통째로 뺌, tasks.css .ai-chip.fit). measure: 도구 줄 폭을 재는 ref.
 * model·effort: 따로 주면 이름 대신 모델을 보이고(플랫폼은 아이콘이 말해요), 자리가 모자라면 추론 강도부터 빠져요(작업 공간, 확정 시안 23).
 * @param {{ icon: string, name: string, detail?: string, model?: string, effort?: string, label?: string, hideName?: boolean, fit?: boolean, measure?: any, locked?: boolean, open?: boolean, disabled?: boolean, onOpen: () => void }} p
 */
export function AiChip({ icon, name, detail = '', model = '', effort = '', label = '', hideName = false, fit = false, measure = null, still = false, open = false, disabled = false, onOpen }) {
  return (
    <button ref={measure} type="button" className={`ai-chip${fit ? ' fit' : ''}`} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} aria-label={[name, label || detail || [model, effort].filter(Boolean).join(' · ')].filter(Boolean).join(' · ')}
      onMouseDown={(e) => e.preventDefault()} onClick={() => { haptic('tap'); onOpen(); }}>
      <PlatformIcon id={icon} label={name} size={14} />
      {hideName || model ? null : <b className="ai-chip-name">{name}</b>}
      {model ? <b className="ai-chip-model main">{model}</b> : null}
      {model && effort ? <span className="ai-chip-effort">· {effort}</span> : null}
      {detail ? <span className="ai-chip-model">{detail}</span> : null}
      {still ? null : <Icon.Down size={10} />}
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
 * 추론 강도 막대(Mac AiOptionsPanel.jsx EffortBar 와 같은 규칙): 늘 실제 단계 하나에 손잡이가 있어요("기본값"·[기본값으로] 없음, 2026-12-18).
 * value 는 보일 단계(topChoice 로 채운 값, 모르면 ''이라 손잡이 없이), stored 는 저장된 값(비었으면 지금 자리를 눌러도 그 단계를 저장).
 * 끄는 동안은 화면만 바꾸고, 손을 뗀 뒤(마지막 값) 한 번 저장해요.
 */
export function EffortSlider({ steps, value, stored = value, onChange }) {
  const { t } = useT();
  const [draft, setDraft] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const now = draft ?? value;
  const idx = effortIndex(steps, now);
  const label = t('bots.setup.row.effort');
  const nowText = effortName(steps, now);
  const commit = (v) => {
    setDraft(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setDraft(null); if (v !== stored) onChange(v); }, 300);
  };
  return (
    <div className="effort-row">
      <div className="effort-head">
        <span className="effort-label">{label}</span>
        <span className="effort-now">{nowText}</span>
      </div>
      <div className="effort-slider">
        <StepRange value={idx} max={steps.length - 1} aria-label={label} aria-valuetext={nowText} noThumb={!now}
          onChange={(i) => { haptic('select'); commit(effortAt(steps, i)); }}
          // 저장된 값이 비었을 때 손잡이 자리를 누르면 값이 바뀌지 않아 change 가 오지 않아요. 누른 단계를 그대로 골라요.
          onPointerUp={(e) => { if (!stored) commit(effortAt(steps, e.currentTarget.value)); }} />
        <div className="effort-ticks" aria-hidden="true">{steps.map((s) => <i key={s.value} />)}</div>
        <div className="effort-ends"><span>{steps[0]?.label}</span><span>{steps[steps.length - 1]?.label}</span></div>
      </div>
    </div>
  );
}

/**
 * 그 플랫폼의 모델 목록(고르지 않았으면 맨 위 모델에 체크, "기본 설정" 줄 없음) + 추론 강도 막대(그 모델이 단계를 알 때만, withEffort 가 false 면 빼요).
 * @param {{ remote?: object(ais 가 'off' 일 때 그 까닭), ai: string, ais: Array|'off'|null, opts: { model: string, effort: string }, save: (patch: object) => Promise<boolean>, withEffort?: boolean, name?: string, head?: boolean(시트 제목이 이미 '모델'이면 false) }} p
 */
export function ModelPane({ remote = null, ai, ais, opts, save, withEffort = true, name = 'mac-model', head = true }) {
  const { t } = useT();
  const entry = Array.isArray(ais) ? ais.find((a) => a.id === ai) : null;
  const models = entry?.choices || [];
  const cur = opts?.model || '';
  const top = topChoice(models, opts);
  const shown = top.entry;
  const steps = (Array.isArray(shown?.efforts) ? shown.efforts : []).map((v) => ({ value: v, label: EFFORT_LABEL[v] || v }));
  // 단계가 없는 모델을 거쳤다 돌아와도 마지막에 고른 강도로(플랫폼이 바뀌면 잊어요)
  const last = useRef({ ai, effort: '' });
  if (last.current.ai !== ai) last.current = { ai, effort: '' };
  if (opts?.effort) last.current.effort = opts.effort;
  const pickModel = async (id) => {
    if (id === cur) return;
    const want = last.current.effort;
    await save({ model: id, effort: (models.find((m) => m.id === id)?.efforts || []).includes(want) ? want : '' });
  };
  const pickEffort = (v) => save({ effort: v });
  return (
    <div className="model-pane">
      {head ? <PaneHead label={t('ai.chat.model')} /> : null}
      {ais === null ? <p className="bs-note"><Spinner small /> {t('common.loading')}</p> : null}
      {ais === 'off' ? <p className="bs-note">{t(macWhy(remote))}</p> : null}
      {Array.isArray(ais) && !models.length && !cur ? <p className="bs-note">{t('mobile.aiHome.noModels')}</p> : Array.isArray(ais) ? (
        <div className="pick-sheet-list">
          {models.map((m) => <Choice key={m.id} name={name} checked={top.model === m.id} label={m.name || m.id} onChange={() => pickModel(m.id)} />)}
          {cur && !models.some((m) => m.id === cur) ? <Choice name={name} checked label={cur} onChange={() => {}} /> : null}
        </div>
      ) : null}
      {withEffort && steps.length ? <EffortSlider key={`${ai}:${shown?.id || ''}`} steps={steps} value={top.effort} stored={opts?.effort || ''} onChange={pickEffort} /> : null}
    </div>
  );
}

// 에이전트 작업 화면 입력칸 아래 줄(Mac 작업 화면 입력칸의 AiMeter 와 같은 자리·같은 말, 2026-12-15 소유자 결정).
//   왼쪽 승인 방식 칩: 지금 방식을 보여 주기만 해요. 폰에서는 보호를 낮추지 않도록 바꾸기는 Mac 에서 해요(시트에 목록과 까닭).
//   오른쪽 플랫폼 칩(보내기 바로 앞): 아이콘 · 플랫폼 · 모델 · 추론 강도 · 자물쇠. 시작한 작업은 플랫폼이 그대로라 시트에는 지금 플랫폼 하나와 안내 한 줄,
//   그 아래 모델 목록과 추론 강도 막대(원격 solo.options, Mac 은 ai:setOptions { key } 와 같은 칸). 다음 요청부터 써요.
// 옛 Mac(요청을 모름)이거나 Mac 이 꺼져 있으면 승인 방식 칩은 그리지 않고, 플랫폼 칩은 이름만 보여요.
// 새 작업 시트의 승인 방식 칩(StartModeChip)은 고를 수 있어요: 아직 시작하지 않은 작업이라 Mac 새 작업 화면처럼 고르고, 위험 표시 방식만 Mac 에서(PH-018).
import React, { useEffect, useLayoutEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { t as tNow } from '@core/i18n/index.mjs';
import { CLAUDE_MODES, CODEX_MODES, ACP_MODES, codexOwnLabel } from '../../../app/electron/aiOptions.mjs';
import { aiLabelOf, providerDisplayName } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { Choice, Icon, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelParts, useMacAis } from './AiChip.jsx';
import { fitChips, modeShortKey } from '@app/lib/chipFit.js';
import { useMacs } from './AiParts.jsx';

const modesOf = (ai) => (ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : ACP_MODES);

/** 그 작업의 모델·추론 강도·승인 방식(읽기) + 저장. opts: null(읽는 중·못 씀) | { model, effort, mode }, failed: 읽지 못함(옛 Mac 등) */
export function useTaskOptions(room, key, toast) {
  const { t } = useT();
  const remote = room.remote;
  const { mac, off } = useMacs(remote);
  const sid = !off && mac?.sid ? mac.sid : '';
  const [opts, setOpts] = useState(null);
  const [failed, setFailed] = useState(false); // 옛 Mac(요청을 모름)·읽지 못함
  useEffect(() => {
    setOpts(null);
    setFailed(false);
    if (!sid || !key || typeof remote?.taskOptions !== 'function') return undefined;
    let live = true;
    remote.taskOptions(key).then((v) => { if (live) setOpts({ model: v?.model || '', effort: v?.effort || '', mode: typeof v?.mode === 'string' ? v.mode : null }); }, () => { if (live) { setOpts(null); setFailed(true); } });
    return () => { live = false; };
  }, [remote, key, sid]);
  const save = async (patch, note) => {
    try {
      const v = await remote.taskOptions(key, patch);
      setOpts((cur) => ({ ...cur, model: v?.model || '', effort: v?.effort || '', mode: typeof v?.mode === 'string' ? v.mode : cur?.mode ?? null }));
      haptic('ok');
      if (note) toast?.(note);
      return true;
    } catch (e) {
      haptic('bad');
      toast?.(e?.code === 'bad_op' ? t('mobile.botSetup.oldMac') : errorText(e), 'bad');
      return false;
    }
  };
  return { opts, save, failed };
}

/** 칩·시트가 체크할 승인 방식 값: ACP 는 목록에 없는 값(Cursor 의 'default' 등)이면 맨 위(매번 묻기), Claude·Codex 는 받은 값 그대로(목록에 없으면 체크 없음). */
function modeValue(ai, mode) {
  const modes = modesOf(ai);
  return ai === 'claude' || ai === 'codex' || modes.some((m) => m.value === mode) ? mode : modes[0]?.value;
}

/**
 * 지금 승인 방식의 이름(모르면 ''). "기본 설정"은 없어요(2026-12-18): Mac 승인 방식 단추(aiOptions.mjs modeLabel)와 같게
 * ACP 는 목록에 없는 값이면 맨 위 이름, Codex 는 고르지 않았을 때 Mac 이 알려 준 실제 방식(codexOwnMode 값, 폴더 신뢰에 따름 등)의 이름,
 * Claude 의 dontAsk(내 Claude 설정)는 그 이름, 그 밖의 Claude 값은 받은 이름 그대로예요.
 */
export function modeLabel(ai, mode) {
  if (mode === null || mode === undefined) return '';
  const now = modesOf(ai).find((m) => m.value === modeValue(ai, mode));
  if (now) return now.label;
  if (ai === 'codex') return codexOwnLabel(mode);
  return mode === 'dontAsk' ? tNow('main.aiOptions.declineWithoutAsking') : String(mode);
}

/** 칩에 보일 승인 방식의 짧은 이름(모르면 ''). 모르는 Claude 값은 받은 이름 그대로, Codex 는 '알 수 없음'(짧은 이름 표는 Mac 과 함께 씀, chipFit.js). */
export function modeShort(ai, mode) {
  if (mode === null || mode === undefined) return '';
  const key = modeShortKey(ai, modeValue(ai, mode));
  return key ? tNow(`ai.modeShort.${key}`) : modeLabel(ai, mode);
}

/** 도구 줄(.composer-tools)에서 두 칩이 함께 쓸 수 있는 폭과 칩 글자 크기. 재기 전(또는 화면 없이 그릴 때)은 Infinity(모두 보임). */
// 그리기 전에 재서 첫 그림부터 맞춘 칩을 보여요(화면 없이 그리는 시험에서는 useEffect, 경고 없이)
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;
function useChipRoom(el) {
  const [box, setBox] = useState({ w: Infinity, px: 14 });
  useBeforePaint(() => {
    const tools = el?.closest?.('.composer-tools');
    if (!tools || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const cs = getComputedStyle(tools);
      const kids = [...tools.children].filter((c) => c.getClientRects().length);
      let used = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + (parseFloat(cs.columnGap) || 0) * Math.max(0, kids.length - 1);
      for (const c of kids) if (!c.matches('.ai-meter, .ai-chip, .grow')) used += c.getBoundingClientRect().width;
      const w = Math.floor(tools.clientWidth - used);
      const px = parseFloat(getComputedStyle(el).fontSize) || 14;
      setBox((b) => (b.w === w && b.px === px ? b : { w, px }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(tools);
    return () => ro.disconnect();
  }, [el]);
  return box;
}

/**
 * 작업 화면 입력칸의 두 칩(승인 방식·플랫폼)을 남는 폭에 맞춰요: 말줄임으로 글자 가운데를 자르지 않고, 추론 강도 → 승인 방식 글(방패만 남김) → 모델 글 차례로 통째로 빼요.
 * → { ais, measure(ref), show: { mode, model, effort }, mode, model, effort }
 */
export function useChipFit(room, ai, task) {
  const ais = useMacAis(room);
  const [el, setEl] = useState(null);
  const box = useChipRoom(el);
  const mode = task.opts && task.opts.mode !== null ? modeShort(ai, task.opts.mode) : null;
  const { model, effort } = modelParts(ais, ai, task.opts);
  const show = fitChips({ room: box.w, px: box.px, mode, model, effort });
  return { ais, measure: setEl, show, mode, model, effort };
}

/** 왼쪽 승인 방식 칩(보기만): 누르면 목록과 "Mac 에서 바꿔요" 안내. fit(useChipFit)이 있으면 짧은 이름, 좁으면 방패만. */
export function TaskModeChip({ ai, task, fit = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { opts } = task;
  if (!opts || opts.mode === null) return null;
  const modes = modesOf(ai);
  const modeNow = modeValue(ai, opts.mode);
  const now = modes.find((m) => m.value === modeNow);
  return (
    <>
      <button type="button" className={`ai-meter${fit ? ' fit' : ''}${now?.danger ? ' danger' : ''}`} aria-label={t('mobile.aiHome.modeAria', { name: modeLabel(ai, opts.mode) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <Icon.Shield size={13} />{!fit ? <span>{modeLabel(ai, opts.mode)}</span> : fit.show.mode ? <span>{fit.mode}</span> : null}<Icon.Down size={12} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('ai.chat.mode')}>
        <div className="pick-sheet-list">
          {modes.map((m) => <Choice key={m.value || 'ask'} name="task-mode" checked={m.value === modeNow} disabled={m.value !== modeNow} label={m.label} hint={m.desc} onChange={() => {}} />)}
        </div>
        <p className="pick-sheet-note">{t('mobile.aiHome.modeMacOnly')}</p>
      </Sheet>
    </>
  );
}

/**
 * 새 작업 시트의 승인 방식 칩(PH-018): Mac 새 작업 화면의 승인 방식 단추와 같은 자리(입력칸 아래 줄 왼쪽)·같은 목록·같은 이름이에요.
 * mode: 새 작업이 시작할 값(Mac info 의 ais[].last.mode, 또는 시트에서 고른 것). 고른 값은 시작할 때 보내고(solo.start 의 mode) Mac 이 다음 새 작업에도 기억해요.
 * 보호를 크게 낮추는 방식(모든 권한 건너뛰기·전체 접근, 위험 표시)은 Mac 메인 프로세스의 확인 창을 거쳐야 해서 흐리게 두고 까닭을 적어요(Mac 도 받지 않음).
 * Codex 계획 모드는 Mac 목록처럼 여기에 없어요(Mac 플랫폼 칸의 스위치).
 */
export function StartModeChip({ ai, mode, disabled = false, onPick }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const modes = modesOf(ai).filter((m) => !m.collab);
  const modeNow = modeValue(ai, mode);
  const now = modes.find((m) => m.value === modeNow);
  const name = modeLabel(ai, mode);
  return (
    <>
      <button type="button" className={`ai-meter${now?.danger ? ' danger' : ''}`} disabled={disabled} aria-label={t('mobile.aiHome.modeAria', { name })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <Icon.Shield size={13} /><span>{name}</span><Icon.Down size={12} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('ai.chat.mode')}>
        <div className="pick-sheet-list">
          {modes.map((m) => {
            const macOnly = !!m.danger && m.value !== modeNow;
            return <Choice key={m.value || 'ask'} name="start-mode" checked={m.value === modeNow} disabled={macOnly} label={m.label} hint={macOnly ? t('mobile.aiHome.modeWideMacOnly') : m.desc} onChange={() => { setOpen(false); if (m.value !== modeNow) onPick(m.value); }} />;
          })}
        </div>
        {ai !== 'claude' && ai !== 'codex' ? <p className="pick-sheet-note">{t('ai.chat.acpModeNote', { name: providerDisplayName(ai) })}</p> : null}
      </Sheet>
    </>
  );
}

/**
 * 오른쪽 플랫폼 칩(자물쇠): 아이콘 · 모델(· 추론 강도) · 자물쇠. 플랫폼 이름은 아이콘과 머리 부제가 말하므로 칩 글에서 빼요(단계 C G3).
 * 좁으면 추론 강도, 그다음 모델을 통째로 빼요(fit, useChipFit). 시트에는 지금 플랫폼 하나 + 안내, 그 아래 모델·추론 강도.
 */
export function TaskPlatformChip({ room, ai, task, fit = null }) {
  const { t } = useT();
  const own = useMacAis(room);
  const ais = fit ? fit.ais : own;
  const [open, setOpen] = useState(false);
  const { opts, save } = task;
  const name = aiLabelOf(ai) || ai;
  const parts = modelParts(ais, ai, opts);
  const full = [parts.model, parts.effort].filter(Boolean).join(' · ');
  const shown = fit ? [fit.show.model && parts.model, fit.show.effort && parts.effort].filter(Boolean).join(' · ') : full;
  return (
    <>
      <AiChip icon={ai} name={name} detail={shown} label={full} hideName={!!fit} fit={!!fit} measure={fit?.measure} locked open={open} onOpen={() => setOpen(true)} />
      <Sheet open={open} onClose={() => setOpen(false)} title={t('ai.chat.platformPanel')}>
        <PaneHead label={t('ai.chat.platformHead')} />
        <PickRow role="radio" icon={<PlatformIcon id={ai} label={name} size={18} />} label={name} checked hint={t('ai.setup.now')} onClick={() => {}} />
        <p className="bs-note" role="note">{t('ai.chat.platformLocked')}</p>
        <hr className="bs-sep" />
        {opts ? <ModelPane ai={ai} ais={ais} opts={opts} save={save} name="task-model" />
          : ais === 'off' ? <p className="bs-note">{t('mobile.svc.chipsMacOff')}</p>
            : task.failed ? <p className="bs-note">{t('mobile.botSetup.oldMac')}</p>
              : <p className="bs-note"><Spinner small /> {t('ai.chat.modelCheckingShort')}</p>}
      </Sheet>
    </>
  );
}

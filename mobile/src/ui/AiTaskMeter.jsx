// 에이전트 작업 화면 입력칸 아래 줄(Mac 작업 화면 입력칸의 AiMeter 와 같은 자리·같은 말, 2026-12-15 소유자 결정).
//   왼쪽 승인 방식 칩: 누르면 새 작업과 같은 목록이 열리고, 고르면 Mac 과 같은 칸에 저장해요(D-34). 옛 Mac 이거나 Mac 이 폰 승인을 꺼 두었으면 보기만 해요.
//   오른쪽 플랫폼 칩(보내기 바로 앞): 아이콘 · 플랫폼 · 모델 · 추론 강도. 시작한 작업은 플랫폼이 그대로라 시트에는 지금 플랫폼 하나와 안내 한 줄,
//   그 아래 모델 목록과 추론 강도 막대(원격 solo.options, Mac 은 ai:setOptions { key } 와 같은 칸). 다음 요청부터 써요.
// 옛 Mac(요청을 모름)이거나 Mac 이 꺼져 있으면 승인 방식 칩은 그리지 않고, 플랫폼 칩은 이름만 보여요.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { t as tNow } from '@core/i18n/index.mjs';
import { CLAUDE_MODES, CODEX_MODES, ACP_MODES, codexOwnLabel, fullAccessQuestion, modeLine } from '../../../app/electron/aiOptions.mjs';
import { aiLabelOf, providerDisplayName } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { Choice, ConfirmSheet, FailRow, Icon, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelParts, useMacAis } from './AiChip.jsx';
import { useReread } from '@app/lib/useReread.js';
import { CHIP_FIXED, fitMode, modeShortKey, textMeasure } from '@app/lib/chipFit.js';
import { useMacs } from './AiParts.jsx';
import { macWhy } from './macWhy.js';
import { answerLost } from './aiState.js';

const modesOf = (ai) => (ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : ACP_MODES);

/** Mac 이 준 에이전트 모드(ACP 의 자동 수정·Autopilot 등, 승인 방식보다 먼저 걸림) → [{ name, risky }]. 옛 Mac 이면 [] */
export const agentModesOf = (v) => (Array.isArray(v?.agentModes) ? v.agentModes : []).filter((m) => typeof m?.name === 'string' && m.name);

/**
 * Mac 에 있는 모델·추론 강도·승인 방식 + 저장. 작업(useTaskOptions)과 작업 공간(useWsOptions)이 함께 써요.
 * at: 무엇의 값인지('' 이면 읽지 않음) · call(patch, more): Mac 에 묻거나 저장 · onRead: 읽은 답 전체
 * opts: null(읽는 중·못 읽음) | { model, effort, mode(모르면 null), agentModes, canMode(폰에서 바꿀 수 있는 Mac) }
 * failed: '' | 'old'(옛 Mac: 요청을 모름) | 'error'(읽지 못함), error: 그 오류. saving: 승인 방식을 저장하는 중
 * 저장한 값은 Mac 이 답한 것만 보여요. 답이 오지 않으면 바뀌었는지 모르므로 다시 물어 실제 값을 보여요.
 */
export function useMacOptions(remote, at, call, toast, onRead = null) {
  const { mac, off, gen } = useMacs(remote);
  const sid = !off && mac?.sid ? mac.sid : '';
  const place = sid && at ? `${sid}|${at}` : '';
  const [opts, setOpts] = useState(null);
  const [failed, setFailed] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [later, setLater] = useState(false); // 좁힌 승인 방식이 다음 답부터 적용됨(대화 화면이 알려 줌, AiChat onModeLater)
  const again = useReread();
  const spot = useRef({ place: '', turn: 0, known: false }); // turn: 저장이 시작되고 끝날 때마다 오름(그 앞에 떠난 읽기의 답은 버림) · known: 보이는 값이 있음
  const show = (v) => { spot.current.known = true; setFailed(''); setError(null); onRead?.(v); setOpts({ model: v?.model || '', effort: v?.effort || '', usualEffort: v?.usualEffort || '', mode: typeof v?.mode === 'string' ? v.mode : null, agentModes: agentModesOf(v), canMode: v?.setMode === true }); };
  useEffect(() => {
    const moved = spot.current.place !== place;
    if (moved) { spot.current = { place, turn: 0, known: false }; setOpts(null); setFailed(''); setError(null); setSaving(false); onRead?.(null); } // 다시 읽는 동안에는 보이던 것·실패 줄을 그대로 둬요(↻ 만 돎)
    if (!place) { again.done(); return undefined; }
    let live = true;
    const here = spot.current; const { turn } = here;
    call().then((v) => { if (live && here.turn === turn) show(v); }, (e) => {
      if (!live || here.turn !== turn || (!again.again.current && here.known && e?.code !== 'bad_op')) return; // 저절로 다시 읽은 것이 실패하면 보이던 값 그대로
      here.known = false; setOpts(null); setError(e); setFailed(e?.code === 'bad_op' ? 'old' : 'error');
    }).finally(() => { if (live) again.done(); });
    return () => { live = false; };
  }, [remote, place, gen, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { spot.current = { place: '', turn: 0, known: false }; }, []);
  const save = async (patch, note, more = {}) => {
    const here = spot.current; // 답을 기다리는 사이 다른 작업·다른 Mac 으로 옮겼으면 아무것도 하지 않아요
    here.turn += 1;
    if (patch.mode !== undefined) setSaving(true);
    try {
      const v = await call(patch, { ...more, mac: sid });
      if (here !== spot.current) return true;
      here.turn += 1;
      show(v);
      haptic('ok');
      if (note) toast?.(note);
      return true;
    } catch (e) {
      if (here !== spot.current) return false;
      here.turn += 1;
      haptic('bad');
      toast?.(errorText(e), 'bad');
      if (patch.mode !== undefined || answerLost(e)) again.reread();
      return false;
    } finally {
      if (here === spot.current) setSaving(false);
    }
  };
  /** 보이던 값을 둔 채 다시 읽어요(시트를 열 때: 그사이 Mac 에서 바꿨을 수 있음). 실패하면 보이던 것을 그대로 둠 */
  const refresh = () => {
    if (!place) return;
    const here = spot.current; const { turn } = here;
    call().then((v) => { if (here === spot.current && here.turn === turn) show(v); }, () => {});
  };
  // 계획을 진행하거나 Mac·다른 폰에서 고른 방식이 바로 보이게(at 은 작업 이름 또는 `room:번호:플랫폼`)
  const reread = useRef(refresh);
  reread.current = refresh;
  useEffect(() => {
    if (!place) return undefined;
    const onOptions = ({ scope, mac: from } = {}) => { if ((!from || from === sid) && (scope?.kind === 'solo' ? scope.key === at : at.startsWith(`room:${Number(scope?.roomId)}:`))) reread.current(); };
    remote.on?.('options', onOptions);
    return () => remote.off?.('options', onOptions);
  }, [remote, place]); // eslint-disable-line react-hooks/exhaustive-deps
  // Mac 에서 방식을 바꿨다는 뜻이기도 해요: 칩의 이름도 다시 읽어 옛 이름 옆에 "다음 답부터"가 붙지 않게
  const laterSeen = useRef(false);
  useEffect(() => { if (laterSeen.current !== later) { laterSeen.current = later; if (!saving) refresh(); } }, [later]); // eslint-disable-line react-hooks/exhaustive-deps
  return { opts, save, saving, later, setLater, failed, error, refresh, reload: again.reread, mac: mac?.device || '' };
}

/** 그 작업의 값 + facts: 작업 정보의 되풀이·기록 길이 { routine, usage }(옛 Mac 이면 빈 것) */
export function useTaskOptions(room, key, toast, remote = room.remote) {
  const [facts, setFacts] = useState({});
  const task = useMacOptions(remote, typeof remote?.taskOptions === 'function' ? key || '' : '', (patch, more) => remote.taskOptions(key, patch, more), toast, (v) => setFacts(v ? { routine: v.routine || null, usage: v.usage || null } : {}));
  return { ...task, facts };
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
export function modeLabel(ai, mode, agentModes = []) {
  if (mode === null || mode === undefined) return '';
  if (agentModes.length) return modeLine(modeLabel(ai, mode), agentModes, !modeValue(ai, mode)); // 에이전트 모드가 앞(Mac 칩과 같게)
  const now = modesOf(ai).find((m) => m.value === modeValue(ai, mode));
  if (now) return now.label;
  if (ai === 'codex') return codexOwnLabel(mode);
  return mode === 'dontAsk' ? tNow('main.aiOptions.declineWithoutAsking') : String(mode);
}

/** 칩에 보일 승인 방식의 짧은 이름(모르면 ''). 모르는 Claude 값은 받은 이름 그대로, Codex 는 '승인 방식'(짧은 이름 표는 Mac 과 함께 씀, chipFit.js). */
export function modeShort(ai, mode, agentModes = []) {
  if (mode === null || mode === undefined) return '';
  if (agentModes.length) return modeLine(modeShort(ai, mode), agentModes, !modeValue(ai, mode));
  const key = modeShortKey(ai, modeValue(ai, mode));
  return key ? tNow(`ai.modeShort.${key}`) : modeLabel(ai, mode);
}

/** 도구 줄(.composer-tools)에서 두 칩이 함께 쓸 수 있는 폭과 칩 글꼴. 재기 전(또는 화면 없이 그릴 때)은 Infinity(모두 보임).
 *  플랫폼 칩은 보내기와 한 묶음(.ai-composer-end) 안이라, 묶음에서는 칩이 아닌 것(멈추기·보내기)의 폭만 빼요. 글을 쓰는 동안 멈추기와 보내기가 함께 서면 다시 재요. */
// 그리기 전에 재서 첫 그림부터 맞춘 칩을 보여요(화면 없이 그리는 시험에서는 useEffect, 경고 없이)
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;
function useChipRoom(el) {
  const [box, setBox] = useState({ w: Infinity, px: 14, font: '' });
  useBeforePaint(() => {
    const tools = el?.closest?.('.composer-tools');
    if (!tools || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const cs = getComputedStyle(tools);
      const taken = (row, rs) => {
        const kids = [...row.children].filter((c) => c.getClientRects().length);
        let used = (parseFloat(rs.columnGap) || 0) * Math.max(0, kids.length - 1);
        for (const c of kids) {
          if (c.matches('.ai-composer-end')) used += taken(c, getComputedStyle(c));
          else if (!c.matches('.ai-meter, .ai-chip, .grow')) used += c.getBoundingClientRect().width;
        }
        return used;
      };
      const w = Math.floor(tools.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - taken(tools, cs));
      const chip = getComputedStyle(el);
      const px = parseFloat(chip.fontSize) || 14;
      const font = `${chip.fontWeight} ${chip.fontSize} ${chip.fontFamily}`;
      setBox((b) => (b.w === w && b.px === px && b.font === font ? b : { w, px, font }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(tools);
    const mo = new MutationObserver(measure);
    const end = tools.querySelector('.ai-composer-end');
    if (end) mo.observe(end, { childList: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [el]);
  return box;
}

/**
 * 작업 화면 입력칸의 두 칩(승인 방식·플랫폼)을 남는 폭에 맞춰요: 말줄임으로 글자 가운데를 자르지 않고, 추론 강도 → 승인 방식 글(방패만 남김) → 모델 글 차례로 통째로 빼요.
 * → { ais, measure(ref), show: { mode, model, effort }, mode(칩에 쓸 글), model, effort }
 */
const MODE_STILL = { ...CHIP_FIXED, mode: CHIP_FIXED.mode - 16 }; // 폰에서 바꿀 수 없는 승인 방식 칩에는 ▾(12 + 틈 4)가 없어요
export function useChipFit(room, ai, task, remote = room.remote) {
  const ais = useMacAis(room, ai, remote);
  const [el, setEl] = useState(null);
  const box = useChipRoom(el);
  const mode = task.opts && task.opts.mode !== null ? modeShort(ai, task.opts.mode, task.opts.agentModes) : null;
  const { model, effort } = modelParts(ais, ai, task.opts);
  const show = fitMode({ room: box.w, px: box.px, mode, model, effort, fixed: task.opts?.canMode ? CHIP_FIXED : MODE_STILL, measure: box.font ? textMeasure(box.font) : null }, task.later ? tNow('ai.chat.modeLater') : '');
  return { ais, measure: setEl, show, mode: show.modeText, model, effort };
}

/**
 * 승인 방식 시트(Mac 승인 방식 메뉴와 같은 이름·차례·위험 색). 새 작업과 시작한 작업이 함께 써요.
 * Codex 계획 모드는 Mac 목록처럼 여기에 없어요(Mac 플랫폼 칸의 스위치). 켜져 있을 때만 지금 값으로 보여요.
 * locked: 보기만(옛 Mac 이거나 Mac 이 폰 승인을 꺼 둠). 고를 수 없는 목록 대신 지금 방식 한 줄과 어디서 바꾸는지만 · wideMacOnly: 위험한 방식은 Mac 에서만(새 작업의 확인을 다시 보지 않는 Mac)
 * mac: 그 Mac 의 이름(확인 글에 "이 Mac" 대신, 없으면 Mac 과 같은 글)
 * onPick(값, { confirm }): 위험한 방식은 Mac 과 같은 글로 먼저 묻고 confirm 을 함께 넘겨요(답이 없으면 Mac 이 받지 않음)
 */
const MAC_NAME_MAX = 20;
const shortMac = (name) => { const all = [...String(name || '').replace(/\s+/g, ' ').trim()]; return all.length > MAC_NAME_MAX ? `${all.slice(0, MAC_NAME_MAX - 1).join('').trimEnd()}…` : all.join(''); };
function ModePick({ open, onClose, ai, mac = '', onPick, ...sheet }) {
  const [wide, setWide] = useState('');
  const close = () => { setWide(''); onClose(); };
  return (
    <>
      <ModeSheet open={open} onClose={close} ai={ai} {...sheet} onPick={(m) => { if (m.danger) setWide(m.value); else { close(); onPick(m.value); } }} />
      <ConfirmSheet open={open && !!wide} onClose={() => setWide('')} title={fullAccessQuestion(ai, shortMac(mac)).ask} onConfirm={async () => { await onPick(wide, { confirm: true }); close(); }} />
    </>
  );
}
function ModeSheet({ open, onClose, ai, mode, agentModes = [], name, locked = false, wideMacOnly = false, onPick }) {
  const { t } = useT();
  const now = modeValue(ai, mode);
  if (locked) {
    const cur = modesOf(ai).find((m) => m.value === now);
    return (
      <Sheet open={open} onClose={onClose} title={t('ai.chat.mode')}>
        <div className={`switch-row mode-now${cur?.danger ? ' danger' : ''}`}>
          <span className="nav-text"><span className="nav-title">{modeLabel(ai, mode, agentModes)}</span>{cur?.desc ? <span className="nav-sub">{cur.desc}</span> : null}</span>
        </div>
        <p className="pick-sheet-note">{t('mobile.aiHome.modeMacOnly')}</p>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.mode')}>
      <div className="pick-sheet-list">
        {modesOf(ai).filter((m) => !m.collab || m.value === now).map((m) => {
          const macOnly = wideMacOnly && !!m.danger && m.value !== now;
          return <Choice key={m.value || 'ask'} name={name} checked={m.value === now} danger={m.danger} disabled={macOnly} label={m.label} hint={macOnly ? t('mobile.aiHome.modeWideMacOnly') : m.desc} onChange={() => { if (m.value !== now) onPick(m); }} onSame={onClose} />;
        })}
      </div>
      {ai !== 'claude' && ai !== 'codex' ? <p className="pick-sheet-note">{t('ai.chat.acpModeNote', { name: providerDisplayName(ai) })}</p> : null}
    </Sheet>
  );
}
const wideNow = (ai, mode, agentModes) => !!modesOf(ai).find((m) => m.value === modeValue(ai, mode))?.danger || agentModes.some((m) => m.risky);

/**
 * 시작한 작업·작업 공간의 승인 방식 칩(D-34): 누르면 새 작업과 같은 시트. fit(useChipFit)이 있으면 짧은 이름, 좁으면 방패만.
 * 고르면 도는 세션에도 Mac 에서 고른 것과 같은 길로 닿아요. 위험한 방식은 Mac 과 같은 글로 먼저 물어요(답이 없으면 Mac 이 받지 않음).
 * ask: 작업 정보에서 승인 방식 줄을 누르면 오르는 번호표(시트를 엶)
 */
export function TaskModeChip({ ai, task, fit = null, ask = 0 }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (ask) setOpen(true); }, [ask]);
  const { opts } = task;
  if (!opts || typeof opts.mode !== 'string') return null;
  const agentModes = opts.agentModes || [];
  const name = [modeLabel(ai, opts.mode, agentModes), task.later ? t('ai.chat.modeLater') : ''].filter(Boolean).join(' · ');
  return (
    <>
      <button type="button" className={`ai-meter${fit ? ' fit' : ''}${wideNow(ai, opts.mode, agentModes) ? ' danger' : ''}`} disabled={!!task.saving} aria-busy={task.saving || undefined} aria-label={t('mobile.aiHome.modeAria', { name })} onClick={() => { haptic('tap'); task.refresh?.(); setOpen(true); }}>
        {task.saving ? <Spinner small /> : <Icon.Shield size={13} />}{!fit ? <span>{name}</span> : fit.show.mode ? <span>{fit.mode}</span> : null}{opts.canMode ? <Icon.Down size={12} /> : null}
      </button>
      <ModePick open={open} onClose={() => setOpen(false)} ai={ai} mode={opts.mode} agentModes={agentModes} name="task-mode" locked={!opts.canMode} mac={task.mac} onPick={(mode, more) => task.save({ mode }, '', more)} />
    </>
  );
}

/**
 * 새 작업 시트의 승인 방식 칩(PH-018): Mac 새 작업 화면의 승인 방식 단추와 같은 자리(입력칸 아래 줄 왼쪽)·같은 목록·같은 이름이에요.
 * mode: 새 작업이 시작할 값(Mac info 의 ais[].last.mode, 또는 시트에서 고른 것). 고른 값은 시작할 때 보내고(solo.start 의 mode) Mac 이 다음 새 작업에도 기억해요.
 * ask: "/" 목록에서 승인 방식을 고르면 오르는 번호표(시트를 엶)
 * wide: 보호를 크게 낮추는 방식(모든 권한 건너뛰기·전체 접근, 위험 표시)도 시작한 작업처럼 물어보고 고를 수 있는 Mac. 아니면 흐리게 두고 까닭을 적어요(그 Mac 은 받지 않음).
 */
export function StartModeChip({ ai, mode, agentModes = [], disabled = false, wide = false, mac = '', ask = 0, onPick }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (ask) setOpen(true); }, [ask]);
  return (
    <>
      <button type="button" className={`ai-meter${wideNow(ai, mode, agentModes) ? ' danger' : ''}`} disabled={disabled} aria-label={t('mobile.aiHome.modeAria', { name: modeLabel(ai, mode, agentModes) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <Icon.Shield size={13} /><span>{modeShort(ai, mode, agentModes)}</span><Icon.Down size={12} />
      </button>
      <ModePick open={open} onClose={() => setOpen(false)} ai={ai} mode={mode} name="start-mode" wideMacOnly={!wide} mac={mac} onPick={onPick} />
    </>
  );
}

/**
 * 오른쪽 플랫폼 칩: 아이콘 · 모델(· 추론 강도) · ▾(폰에서 모델을 바꿀 수 있을 때만). 플랫폼이 그대로라는 것은 시트가 말해요. 플랫폼 이름은 아이콘과 머리 부제가 말하므로 칩 글에서 빼요(단계 C G3).
 * 좁으면 추론 강도, 그다음 모델을 통째로 빼요(fit, useChipFit). 시트에는 지금 플랫폼 하나 + 안내, 그 아래 모델·추론 강도.
 */
export function TaskPlatformChip({ room, remote = room.remote, ai, task, fit = null, ask = 0, unlinked = '' }) {
  const { t } = useT();
  const own = useMacAis(room, '', remote);
  const ais = fit ? fit.ais : own;
  const [open, setOpen] = useState(false);
  useEffect(() => { if (ask) setOpen(true); }, [ask]);
  const { opts, save } = task;
  const name = aiLabelOf(ai) || ai;
  const parts = modelParts(ais, ai, opts);
  const full = [parts.model, parts.effort].filter(Boolean).join(' · ');
  const shown = fit ? [fit.show.model && parts.model, fit.show.effort && parts.effort].filter(Boolean).join(' · ') : full;
  return (
    <>
      <AiChip icon={ai} name={name} detail={shown} label={full} hideName={!!fit} fit={!!fit} measure={fit?.measure} still={ais === 'off'} open={open} onOpen={() => { if (task.failed === 'error') task.reload(); setOpen(true); }} />
      <Sheet open={open} onClose={() => setOpen(false)} title={t('ai.chat.platformPanel')}>
        <PaneHead label={t('ai.chat.platformHead')} />
        <PickRow role="radio" icon={<PlatformIcon id={ai} label={name} size={18} />} label={name} checked hint={t('ai.setup.now')} onClick={() => {}} />
        <p className="bs-note" role="note">{t('ai.chat.platformLocked')}</p>
        {unlinked || opts || task.failed !== 'old' || ais === 'off' ? <hr className="bs-sep" /> : null}
        {unlinked ? <p className="bs-note">{unlinked}</p> : opts ? <ModelPane remote={remote} ai={ai} ais={ais} opts={opts} save={save} name="task-model" />
          : ais === 'off' ? <p className="bs-note">{t(macWhy(remote))}</p>
            : task.failed ? (task.failed === 'old' ? null : <FailRow text={t('mobile.aiHome.modelFailed')} onRetry={task.reload} />)
              : <p className="bs-note"><Spinner small /> {t('ai.chat.modelCheckingShort')}</p>}
      </Sheet>
    </>
  );
}

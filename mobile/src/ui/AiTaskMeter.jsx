// 에이전트 작업 화면 입력칸 아래 줄(Mac 작업 화면 입력칸의 AiMeter 와 같은 자리·같은 말, 2026-12-15 소유자 결정).
//   왼쪽 승인 방식 칩: 지금 방식을 보여 주기만 해요. 폰에서는 보호를 낮추지 않도록 바꾸기는 Mac 에서 해요(시트에 목록과 까닭).
//   오른쪽 플랫폼 칩(보내기 바로 앞): 아이콘 · 플랫폼 · 모델 · 추론 강도 · 자물쇠. 시작한 작업은 플랫폼이 그대로라 시트에는 지금 플랫폼 하나와 안내 한 줄,
//   그 아래 모델 목록과 추론 강도 막대(원격 solo.options, Mac 은 ai:setOptions { key } 와 같은 칸). 다음 요청부터 써요.
// 옛 Mac(요청을 모름)이거나 Mac 이 꺼져 있으면 승인 방식 칩은 그리지 않고, 플랫폼 칩은 이름만 보여요.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { t as tNow } from '@core/i18n/index.mjs';
import { CLAUDE_MODES, CODEX_MODES, ACP_MODES, codexOwnLabel } from '../../../app/electron/aiOptions.mjs';
import { aiLabelOf } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { Choice, Icon, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelText, useMacAis } from './AiChip.jsx';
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

/** 왼쪽 승인 방식 칩(보기만): 누르면 목록과 "Mac 에서 바꿔요" 안내 */
export function TaskModeChip({ ai, task }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { opts } = task;
  if (!opts || opts.mode === null) return null;
  const modes = modesOf(ai);
  const modeNow = modeValue(ai, opts.mode);
  const now = modes.find((m) => m.value === modeNow);
  return (
    <>
      <button type="button" className={`ai-meter${now?.danger ? ' danger' : ''}`} aria-label={t('mobile.aiHome.modeAria', { name: modeLabel(ai, opts.mode) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <Icon.Shield size={13} /><span>{modeLabel(ai, opts.mode)}</span><Icon.Down size={12} />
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

/** 오른쪽 플랫폼 칩(자물쇠): 시트에는 지금 플랫폼 하나 + 안내, 그 아래 모델·추론 강도 */
export function TaskPlatformChip({ room, ai, task }) {
  const { t } = useT();
  const ais = useMacAis(room);
  const [open, setOpen] = useState(false);
  const { opts, save } = task;
  const name = aiLabelOf(ai) || ai;
  return (
    <>
      <AiChip icon={ai} name={name} detail={modelText(ais, ai, opts)} locked open={open} onOpen={() => setOpen(true)} />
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

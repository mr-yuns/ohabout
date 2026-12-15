// 에이전트 작업 화면 입력칸 아래 칩 두 개(Mac 작업 화면 입력칸 아래 AiMeter 의 [모델 ⌄] · [승인 방식 ⌄]와 같은 자리·같은 말).
//   모델 칩: 그 작업의 모델·추론 강도를 켜진 Mac 의 같은 칸에 저장해요(원격 solo.options, Mac 은 ai:setOptions { key } 와 같은 칸). 다음 요청부터 써요.
//   승인 방식 칩: 지금 방식을 보여 주기만 해요. 폰에서는 보호를 낮추지 않도록 바꾸기는 Mac 에서 해요(시트에 목록과 까닭).
// 옛 Mac(요청을 모름)이거나 Mac 이 꺼져 있으면 칩을 그리지 않아요.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { CLAUDE_MODES, CODEX_MODES, ACP_MODES, EFFORT_LABEL } from '../../../app/electron/aiOptions.mjs';
import { followLabel } from '../../../app/electron/agentPlatforms.mjs';
import { Choice, Icon, Sheet, errorText, haptic } from './parts.jsx';
import { ModelSheet, useMacAis } from './ModelSheet.jsx';
import { useMacs } from './AiParts.jsx';

const modesOf = (ai) => (ai === 'claude' ? CLAUDE_MODES : ai === 'codex' ? CODEX_MODES : ACP_MODES);

/** 그 작업의 모델·추론 강도·승인 방식(읽기) + 저장. opts: null(읽는 중·못 씀) | { model, effort, mode } */
export function useTaskOptions(room, key, toast) {
  const { t } = useT();
  const remote = room.remote;
  const { mac, off } = useMacs(remote);
  const sid = !off && mac?.sid ? mac.sid : '';
  const [opts, setOpts] = useState(null);
  useEffect(() => {
    setOpts(null);
    if (!sid || !key || typeof remote?.taskOptions !== 'function') return undefined;
    let live = true;
    remote.taskOptions(key).then((v) => { if (live) setOpts({ model: v?.model || '', effort: v?.effort || '', mode: typeof v?.mode === 'string' ? v.mode : null }); }, () => { if (live) setOpts(null); });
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
  return { opts, save };
}

/**
 * 지금 승인 방식의 이름(모르면 ''). 목록에 없는 값(Cursor 의 'default' 처럼 에이전트가 쓰는 이름)은 원문 대신 '기본 설정'
 * (Mac 작업 화면과 같은 글, app/electron/agentPlatforms.mjs followLabel, U-125).
 */
export function modeLabel(ai, mode) {
  if (mode === null || mode === undefined) return '';
  return modesOf(ai).find((m) => m.value === mode)?.label || followLabel();
}

export function TaskMeter({ room, ai, task }) {
  const { t } = useT();
  const ais = useMacAis(room);
  const [open, setOpen] = useState('');
  const { opts, save } = task;
  if (!opts) return null;
  const models = (Array.isArray(ais) ? ais.find((a) => a.id === ai)?.choices : null) || [];
  const modelName = opts.model ? models.find((m) => m.id === opts.model)?.name || opts.model : t('ai.chat.defaultModel');
  const modelText = opts.effort ? `${modelName} · ${EFFORT_LABEL[opts.effort] || opts.effort}` : modelName;
  const modes = modesOf(ai);
  const now = modes.find((m) => m.value === opts.mode);
  return (
    <>
      <button type="button" className="ai-meter" aria-label={t('mobile.aiHome.modelAria', { name: modelText })} onClick={() => { haptic('tap'); setOpen('model'); }}>
        <span>{modelText}</span><Icon.Down size={12} />
      </button>
      {opts.mode !== null ? (
        <button type="button" className={`ai-meter${now?.danger ? ' danger' : ''}`} aria-label={t('mobile.aiHome.modeAria', { name: modeLabel(ai, opts.mode) })} onClick={() => { haptic('tap'); setOpen('mode'); }}>
          <Icon.Shield size={13} /><span>{modeLabel(ai, opts.mode)}</span><Icon.Down size={12} />
        </button>
      ) : null}
      <ModelSheet open={open === 'model'} bot={{ platform: ai, settings: { platform: ai, model: opts.model, effort: opts.effort } }} ais={ais} save={save} onClose={() => setOpen('')} />
      <Sheet open={open === 'mode'} onClose={() => setOpen('')} title={t('ai.chat.mode')}>
        <div className="pick-sheet-list">
          {modes.map((m) => <Choice key={m.value || 'follow'} name="task-mode" checked={m.value === opts.mode} disabled={m.value !== opts.mode} label={m.label} hint={m.desc} onChange={() => {}} />)}
        </div>
        <p className="pick-sheet-note">{t('mobile.aiHome.modeMacOnly')}</p>
      </Sheet>
    </>
  );
}

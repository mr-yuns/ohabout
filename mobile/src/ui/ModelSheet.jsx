// 켜진 Mac 의 모델·추론 강도 고르기 시트(봇 설정 BotSetup.jsx, 에이전트 작업 AiTaskMeter.jsx).
// 플랫폼·모델 목록은 켜진 Mac 이 알려 줘요(remote.info).
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { aiLabelOf } from '@app/lib/format.js';
import { EFFORT_LABEL } from '../../../app/electron/aiOptions.mjs';
import { Choice, Sheet, Spinner } from './parts.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';

const effortName = (v, t) => (v ? EFFORT_LABEL[v] || v : t('bots.setup.settings.default'));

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

/** 모델 + 추론 강도 시트(그 모델이 단계를 알 때만 추론 강도 묶음) */
export function ModelSheet({ open, bot, ais, save, onClose }) {
  const { t } = useT();
  const s = bot.settings || {};
  const plat = s.platform || bot.platform || '';
  const ai = Array.isArray(ais) ? ais.find((a) => a.id === plat) : null;
  const models = ai?.choices || [];
  const cur = s.model || '';
  const shown = cur ? models.find((m) => m.id === cur) : models[0];
  const efforts = Array.isArray(shown?.efforts) ? shown.efforts : [];
  const pickModel = async (id) => {
    if (id === cur) return;
    const next = id ? models.find((m) => m.id === id) : models[0];
    const keep = (next?.efforts || []).includes(s.effort || '');
    await save({ model: id, ...(keep ? {} : { effort: '' }) }, t('bots.chips.modelSaved', { name: id ? next?.name || id : t('ai.chat.defaultModel') }));
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.model')}>
      <div className="pick-sheet-list">
        <Choice name="mac-model" checked={!cur} label={t('ai.chat.defaultModel')} onChange={() => pickModel('')} />
        {models.map((m) => <Choice key={m.id} name="mac-model" checked={cur === m.id} label={m.name || m.id} onChange={() => pickModel(m.id)} />)}
        {cur && !models.some((m) => m.id === cur) ? <Choice name="mac-model" checked label={cur} onChange={() => {}} /> : null}
      </div>
      {efforts.length ? (
        <>
          <h3 className="pick-sheet-h">{t('bots.setup.row.effort')}</h3>
          <div className="pick-sheet-list">
            <Choice name="mac-effort" checked={!s.effort} label={t('ai.chat.default')} hint={shown?.defaultEffort ? effortName(shown.defaultEffort, t) : ''} onChange={() => save({ effort: '' }, t('bots.chips.effortSaved', { name: t('ai.chat.default') }))} />
            {efforts.map((e) => <Choice key={e} name="mac-effort" checked={s.effort === e} label={effortName(e, t)} onChange={() => save({ effort: e }, t('bots.chips.effortSaved', { name: effortName(e, t) }))} />)}
          </div>
        </>
      ) : ai && models.length ? <p className="pick-sheet-note">{t('bots.chips.noEffort', { name: aiLabelOf(plat) || plat })}</p> : null}
      {ais === null ? <p className="pick-sheet-note"><Spinner small /> {t('common.loading')}</p> : null}
      {ais === 'off' ? <p className="pick-sheet-note">{t('mobile.svc.chipsMacOff')}</p> : null}
    </Sheet>
  );
}

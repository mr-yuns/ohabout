import React, { useState } from 'react';
import { BusyButton, Confirm, Icon, Seg, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { autoScheduleText, hourText, upkeepLine } from '../lib/svcText.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { ORIGIN_TAG, agoText, localZone, nextText } from '../lib/serviceBots.js';
import {
  LOOK_DEFAULT, LOOK_EVERY, UPKEEP_TIMES, autoTrigger, lookAroundForm, lookCheckedText, lookAroundSchedule, openSuggestions,
  suggestionAsk, upkeepForm, upkeepRevertible, upkeepSchedule,
} from '../../core/serviceBotAuto.mjs';
import { useT } from '../lib/i18n.jsx';

// 둘러보기·기억 정리(서비스 봇 설계안 9절 PR 13)의 Mac 화면 부품.
//   AutoRows        설정 탭 "자동" 묶음: 둘러보기·기억 정리 켬/끔과 주기(서버 예약 트리거 kind lookaround·upkeep, 처음 켤 때 만듦)
//   UpkeepCard      기억 탭 "기억 정리 기록": 켬/끔 + 정리 기록(한 줄 요약·[바뀐 곳]·가장 최근 것 [되돌리기])
//   SuggestionRows  홈 탭 "내 확인 필요"의 둘러보기 제안: [넘기기]·[시키기](봇 대화로 보냄 = 주인이 시킨 일)
//   AutoRunDetail   홈 "최근 끝난 실행"을 펼쳤을 때: 제안 목록·바뀐 곳·[되돌리기]

/** 스스로 하는 일 트리거 켜기·끄기·주기 바꾸기(없으면 만들어요). 템플릿 봇은 처음에 멈춘 채로 만들어져 있어요. */
export function useAuto(bot, svc, onToast) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const triggers = svc.triggers[bot.id] || [];
  const save = (kind, { state, schedule }) => run(kind, async () => {
    const trg = autoTrigger(triggers, kind);
    try {
      if (trg) await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${trg.id}`, { ...(state ? { state } : {}), ...(schedule ? { schedule } : {}) });
      else await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind, state: state || 'on', schedule: schedule || (kind === 'lookaround' ? lookAroundSchedule(LOOK_DEFAULT, localZone()) : upkeepSchedule({}, localZone())) });
      await svc.loadBot(bot.id);
      if (state) onToast(t(state === 'on' ? (kind === 'lookaround' ? 'bots.svcAuto.lookOn' : 'bots.svcAuto.upOn') : (kind === 'lookaround' ? 'bots.svcAuto.lookOff' : 'bots.svcAuto.upOff')));
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  return { busy, look: autoTrigger(triggers, 'lookaround'), upkeep: autoTrigger(triggers, 'upkeep'), save };
}

const hours = () => Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: tNow('bots.svcAuto.hourN', { h }) }));

/** 설정 탭 "자동" 묶음의 두 줄(Row 는 설정 탭의 줄 부품) */
export function AutoRows({ bot, svc, onToast, Row, now = Date.now() }) {
  const { t } = useT();
  const a = useAuto(bot, svc, onToast);
  const lookOn = a.look?.state === 'on';
  const upOn = a.upkeep?.state === 'on';
  const lf = lookAroundForm(a.look?.schedule);
  const uf = upkeepForm(a.upkeep?.schedule);
  const hoursList = hours();
  const setLook = (patch) => a.save('lookaround', { schedule: lookAroundSchedule({ ...lf, ...patch }, a.look?.schedule?.tz || localZone()) });
  const off = (x) => (x && x.state !== 'on' && ORIGIN_TAG[x.origin] ? <span className="svc-chip">{ORIGIN_TAG[x.origin]}</span> : null);
  const next = (x) => (x?.state === 'on' && x.nextAt && bot.state === 'on' ? <small className="svc-mut">{t('bots.svcAuto.next', { when: nextText(x.nextAt, now) })}</small> : null);
  return (
    <>
      <Row title={t('bots.svcAuto.look')} sub={t('bots.svcAuto.lookSub')} wide>
        <div className="svc-auto-line">
          <Toggle checked={lookOn} label={t('bots.svcAuto.look')} disabled={!!a.busy} onChange={(v) => a.save('lookaround', { state: v ? 'on' : 'paused' })} />
          <span>{autoScheduleText('lookaround', a.look?.schedule || lookAroundSchedule(LOOK_DEFAULT, localZone()))} {t('bots.svcAuto.lookBody')}</span>
          {off(a.look)}{next(a.look)}
        </div>
        {lookOn && (
          <div className="svc-auto-sched">
            <Seg value={lf.days} onChange={(v) => setLook({ days: v })} scratch aria-label={t('bots.svcAuto.lookDays')} options={[{ value: 'weekdays', label: t('bots.svcAuto.weekdays') }, { value: 'daily', label: t('bots.svcAuto.daily') }]} />
            <Select size="sm" value={String(lf.from)} aria-label={t('bots.svcAuto.lookFrom')} onChange={(v) => setLook({ from: Number(v), to: Math.max(Number(v), lf.to) })} options={hoursList} />
            <span className="svc-mut">~</span>
            <Select size="sm" value={String(lf.to)} aria-label={t('bots.svcAuto.lookTo')} onChange={(v) => setLook({ to: Number(v) })} options={hoursList.filter((h) => Number(h.value) >= lf.from)} />
            <Select size="sm" value={String(lf.every)} aria-label={t('bots.svcAuto.lookEvery')} onChange={(v) => setLook({ every: Number(v) })} options={LOOK_EVERY.map((n) => ({ value: String(n), label: t('bots.svcAuto.everyN', { n, def: n === 4 }) }))} />
            <small className="svc-mut">{t('bots.svcAuto.tzNote', { tz: a.look?.schedule?.tz || localZone() })}</small>
          </div>
        )}
      </Row>
      <Row title={t('bots.svcAuto.up')} sub={t('bots.svcAuto.upSub')} wide>
        <div className="svc-auto-line">
          <Toggle checked={upOn} label={t('bots.svcAuto.up')} disabled={!!a.busy} onChange={(v) => a.save('upkeep', { state: v ? 'on' : 'paused' })} />
          <span>{autoScheduleText('upkeep', a.upkeep?.schedule || upkeepSchedule({}, localZone()))} {t('bots.svcAuto.upBody')}</span>
          {off(a.upkeep)}{next(a.upkeep)}
        </div>
        {upOn && (
          <div className="svc-auto-sched">
            <Select size="sm" value={uf.time} aria-label={t('bots.svcAuto.upTime')} onChange={(v) => a.save('upkeep', { schedule: upkeepSchedule({ time: v }, a.upkeep?.schedule?.tz || localZone()) })}
              options={[...new Set([...UPKEEP_TIMES, uf.time])].map((tm) => { const [h, m] = tm.split(':').map(Number); return { value: tm, label: `${hourText(h, m)}${tm === '03:00' ? t('bots.svcAuto.defSuffix') : ''}` }; })} />
            <small className="svc-mut">{t('bots.svcAuto.upSkip')}</small>
          </div>
        )}
      </Row>
    </>
  );
}

/** 바뀐 곳(앞에만 있던 줄 −, 새 줄 +) */
export function UpkeepDiff({ u }) {
  const { t } = useT();
  if (!u?.lines?.length) return <small className="svc-mut">{t('bots.svcAuto.diffNone')}</small>;
  const more = (u.added || 0) + (u.removed || 0) - u.lines.length;
  return (
    <div className="svc-diff" role="list" aria-label={t('bots.svcAuto.diffAria')}>
      {u.lines.map((l, i) => <div key={i} role="listitem" className={l.t === '+' ? 'add' : 'del'}><span aria-hidden="true">{l.t === '+' ? '+' : '−'}</span>{l.s}</div>)}
      {more > 0 && <small className="svc-mut">{t('bots.svcAuto.diffMore', { n: more })}</small>}
    </div>
  );
}

/** 기억 정리 [되돌리기]: 정리 뒤에 기억이 더 바뀌었으면 한 번 더 물어요. */
export function useRevertUpkeep(bot, svc, onToast, onDone = () => {}) {
  const { t } = useT();
  const [ask, setAsk] = useState(null);
  const [busy, run] = useBusy();
  const go = (r, force = false) => run(`rev:${r.id}`, async () => {
    try {
      await window.room.svcBotRevertUpkeep(bot.id, r.id, { force });
      await svc.loadBot(bot.id);
      onDone();
      onToast(t('bots.svcAuto.reverted'));
    } catch (e) {
      if (e.code === 'changed_since') setAsk(r);
      else onToast(e.message, null, 'error');
    }
  });
  const confirm = ask && (
    <Confirm title={t('bots.svcAuto.revertAsk')} confirmLabel={t('bots.svcAuto.revertBtn')} danger
      onClose={() => setAsk(null)} onConfirm={async () => { const r = ask; setAsk(null); await go(r, true); }} />
  );
  return { busy, revert: (r) => go(r), confirm };
}

/** 기억 탭 "기억 정리 기록" 카드(목업 11 아래) */
export function UpkeepCard({ bot, svc, onToast, onReload, now = Date.now() }) {
  const { t } = useT();
  const a = useAuto(bot, svc, onToast);
  const runs = svc.runs[bot.id] || [];
  const list = runs.filter((r) => r.kind === 'upkeep' && ['done', 'failed'].includes(r.state)).slice(0, 10);
  const [open, setOpen] = useState(null);
  const rv = useRevertUpkeep(bot, svc, onToast, onReload);
  const on = a.upkeep?.state === 'on';
  return (
    <div className="svc-file">
      <div className="svc-file-h">
        <Icon.Refresh size={16} />
        <div><b className="plain">{t('bots.svcAuto.upHistory')}</b><small>{autoScheduleText('upkeep', a.upkeep?.schedule || upkeepSchedule({}, localZone()))} {t('bots.svcAuto.upBody2')}{on && a.upkeep?.nextAt ? ` · ${t('bots.svcAuto.next', { when: nextText(a.upkeep.nextAt, now) })}` : ''}</small></div>
        <span className="grow" />
        <Toggle checked={on} label={t('bots.svcAuto.up')} disabled={!!a.busy} onChange={(v) => a.save('upkeep', { state: v ? 'on' : 'paused' })} />
      </div>
      {!list.length && <p className="svc-upkeep-empty svc-mut">{t(on ? 'bots.svcAuto.upEmptyOn' : 'bots.svcAuto.upEmptyOff')}</p>}
      {list.map((r) => {
        const u = r.summary?.upkeep;
        const can = upkeepRevertible(r, runs);
        return (
          <React.Fragment key={r.id}>
            <div className="svc-upkeep-row">
              <span className="svc-upkeep-at">{agoText(r.endedAt || r.createdAt, now)}</span>
              <span className="svc-upkeep-text">{upkeepLine(r) || t('bots.svcAuto.cleaned')}{r.marks?.reverted && <span className="svc-chip">{t('bots.svcAuto.markReverted')}</span>}</span>
              {u?.changed && <button type="button" className="link-btn" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{t('bots.svcAuto.changedPlaces')}</button>}
              {can && <BusyButton className="btn sm" busy={rv.busy === `rev:${r.id}`} busyText={t('bots.svcAuto.reverting')} disabled={!!rv.busy} onClick={() => rv.revert(r)}><Icon.Undo size={12} />{t('bots.svcAuto.revertBtn')}</BusyButton>}
            </div>
            {open === r.id && <div className="svc-upkeep-diff"><UpkeepDiff u={u} /></div>}
          </React.Fragment>
        );
      })}
      {rv.confirm}
    </div>
  );
}

/**
 * 둘러보기 제안 하나에 답하기: 'dismissed'([넘기기]) · 'asked'([시키기] = 그 제안을 봇 대화로 보냄, 주인이 시킨 일).
 * 봇 홈 탭(useSuggestions)과 막대의 홈(HomeSvc.jsx)이 이 함수 하나로 보내요. 보내는 글은 core/serviceBotAuto.mjs suggestionAsk.
 */
export async function actSuggestion(botId, s, action, svc) {
  if (action === 'asked') await window.room.svcBotAsk(botId, suggestionAsk(s));
  await window.room.api('POST', `/api/svc-bots/runs/${s.runId}/marks`, { key: `s${s.index}`, value: action });
  await svc.loadBot(botId);
}
export const suggestAsked = () => tNow('bots.svcAuto.asked');

/** 홈 탭 "내 확인 필요"의 둘러보기 제안 줄들 → { count, rows } */
export function useSuggestions(bot, svc, onToast, now = Date.now()) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const list = openSuggestions(svc.runs[bot.id] || [], { now });
  const dismiss = (s) => run(`s:${s.runId}:${s.index}`, async () => {
    try { await actSuggestion(bot.id, s, 'dismissed', svc); } catch (e) { onToast(e.message, null, 'error'); }
  });
  // [시키기]: 바깥 자료로 만든 제안을 출처 표시와 함께 봇 대화로 보내요.
  const ask = (s) => run(`s:${s.runId}:${s.index}`, async () => {
    try {
      if (!await svc.approveService(bot.id)) return;
      await actSuggestion(bot.id, s, 'asked', svc);
      onToast(suggestAsked());
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const rows = list.map((s) => (
    <div key={`${s.runId}:${s.index}`} className="svc-ask">
      <span className="svc-ask-icon gray"><Icon.Sparkle size={15} /></span>
      <div className="svc-ask-text">
        <b>{t('bots.svcAuto.sugTitle', { title: s.title })}</b>
        <small>{[s.body.split('\n')[0], agoText(s.at, now)].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="svc-ask-btns">
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => dismiss(s)}>{t('bots.svcAuto.skip')}</button>
        <button type="button" className="btn sm primary" disabled={!!busy} onClick={() => ask(s)}>{t('bots.svcAuto.assign')}</button>
      </div>
    </div>
  ));
  return { count: list.length, rows };
}

/** 홈 "최근 끝난 실행"을 펼쳤을 때 둘러보기·기억 정리 자세히 */
export function AutoRunDetail({ bot, svc, r, onToast }) {
  const { t } = useT();
  const rv = useRevertUpkeep(bot, svc, onToast);
  const runs = svc.runs[bot.id] || [];
  if (r.kind === 'lookaround') {
    const look = r.summary?.look;
    return (
      <>
        {look?.checked?.length > 0 && <small className="svc-mut">{t('bots.svcAuto.checked', { list: look.checked.map((x) => lookCheckedText(x, t)).join(', ') })}</small>}
        {(look?.suggestions || []).length > 0 && (
          <ol className="svc-suggest">
            {look.suggestions.map((s, i) => <li key={i}><b>{s.title}</b>{r.marks?.[`s${i}`] && <span className="svc-chip">{r.marks[`s${i}`] === 'asked' ? t('bots.svcAuto.markAsked') : t('bots.svcAuto.markSkipped')}</span>}{s.body && <p>{s.body}</p>}</li>)}
          </ol>
        )}
      </>
    );
  }
  if (r.kind !== 'upkeep' || !r.summary?.upkeep?.changed) return null;
  const can = upkeepRevertible(r, runs);
  return (
    <>
      <UpkeepDiff u={r.summary.upkeep} />
      {can && <div><BusyButton className="btn sm" busy={!!rv.busy} busyText={t('bots.svcAuto.reverting')} disabled={!!rv.busy || bot.thisMac === false} title={bot.thisMac === false ? t('bots.svcAuto.onlyThisMac') : undefined} onClick={() => rv.revert(r)}><Icon.Undo size={12} />{t('bots.svcAuto.upRevertBtn')}</BusyButton></div>}
      {r.marks?.reverted && <small className="svc-mut">{t('bots.svcAuto.upWasReverted')}</small>}
      {rv.confirm}
    </>
  );
}

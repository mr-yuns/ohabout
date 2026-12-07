import React, { useState } from 'react';
import { BusyButton, Confirm, Icon, Seg, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { ORIGIN_TAG, agoText, localZone, nextText } from '../lib/serviceBots.js';
import {
  LOOK_DEFAULT, LOOK_EVERY, UPKEEP_TIMES, autoScheduleText, autoTrigger, hourText, lookAroundForm, lookAroundSchedule, openSuggestions,
  suggestionAsk, upkeepForm, upkeepLine, upkeepRevertible, upkeepSchedule,
} from '../../core/serviceBotAuto.mjs';

// 둘러보기·기억 정리(서비스 봇 설계안 9절 PR 13)의 Mac 화면 부품.
//   AutoRows        설정 탭 "자동" 묶음: 둘러보기·기억 정리 켬/끔과 주기(서버 예약 트리거 kind lookaround·upkeep, 처음 켤 때 만듦)
//   UpkeepCard      기억 탭 "기억 정리 기록": 켬/끔 + 정리 기록(한 줄 요약·[바뀐 곳]·가장 최근 것 [되돌리기])
//   SuggestionRows  홈 탭 "내 확인 필요"의 둘러보기 제안: [넘기기]·[시키기](봇 대화로 보냄 = 주인이 시킨 일)
//   AutoRunDetail   홈 "최근 끝난 실행"을 펼쳤을 때: 제안 목록·바뀐 곳·[되돌리기]

/** 스스로 하는 일 트리거 켜기·끄기·주기 바꾸기(없으면 만들어요). 템플릿 봇은 처음에 멈춘 채로 만들어져 있어요. */
export function useAuto(bot, svc, onToast) {
  const [busy, run] = useBusy();
  const triggers = svc.triggers[bot.id] || [];
  const save = (kind, { state, schedule }) => run(kind, async () => {
    const t = autoTrigger(triggers, kind);
    try {
      if (t) await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${t.id}`, { ...(state ? { state } : {}), ...(schedule ? { schedule } : {}) });
      else await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind, state: state || 'on', schedule: schedule || (kind === 'lookaround' ? lookAroundSchedule(LOOK_DEFAULT, localZone()) : upkeepSchedule({}, localZone())) });
      await svc.loadBot(bot.id);
      if (state) onToast(state === 'on' ? (kind === 'lookaround' ? '둘러보기를 켰어요. 읽기만 하고 제안만 남겨요.' : '기억 정리를 켰어요.') : (kind === 'lookaround' ? '둘러보기를 껐어요.' : '기억 정리를 껐어요.'));
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  return { busy, look: autoTrigger(triggers, 'lookaround'), upkeep: autoTrigger(triggers, 'upkeep'), save };
}

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h}시` }));

/** 설정 탭 "자동" 묶음의 두 줄(Row 는 설정 탭의 줄 부품) */
export function AutoRows({ bot, svc, onToast, Row, now = Date.now() }) {
  const a = useAuto(bot, svc, onToast);
  const lookOn = a.look?.state === 'on';
  const upOn = a.upkeep?.state === 'on';
  const lf = lookAroundForm(a.look?.schedule);
  const uf = upkeepForm(a.upkeep?.schedule);
  const setLook = (patch) => a.save('lookaround', { schedule: lookAroundSchedule({ ...lf, ...patch }, a.look?.schedule?.tz || localZone()) });
  const off = (t) => (t && t.state !== 'on' && ORIGIN_TAG[t.origin] ? <span className="svc-chip">{ORIGIN_TAG[t.origin]}</span> : null);
  const next = (t) => (t?.state === 'on' && t.nextAt && bot.state === 'on' ? <small className="svc-mut">다음 {nextText(t.nextAt, now)}</small> : null);
  return (
    <>
      <Row title="둘러보기" sub="읽기만 해요 · 바꾸는 일은 내가 시켜야 해요" wide>
        <div className="svc-auto-line">
          <Toggle checked={lookOn} label="둘러보기" disabled={!!a.busy} onChange={(v) => a.save('lookaround', { state: v ? 'on' : 'paused' })} />
          <span>{autoScheduleText('lookaround', a.look?.schedule || lookAroundSchedule(LOOK_DEFAULT, localZone()))} 연결·저장소를 읽기 전용으로 살피고 제안만 내 확인 필요에 남겨요</span>
          {off(a.look)}{next(a.look)}
        </div>
        {lookOn && (
          <div className="svc-auto-sched">
            <Seg value={lf.days} onChange={(v) => setLook({ days: v })} scratch aria-label="둘러보기 요일" options={[{ value: 'weekdays', label: '평일' }, { value: 'daily', label: '매일' }]} />
            <Select size="sm" value={String(lf.from)} aria-label="둘러보기 시작 시각" onChange={(v) => setLook({ from: Number(v), to: Math.max(Number(v), lf.to) })} options={HOURS} />
            <span className="svc-mut">~</span>
            <Select size="sm" value={String(lf.to)} aria-label="둘러보기 끝 시각" onChange={(v) => setLook({ to: Number(v) })} options={HOURS.filter((h) => Number(h.value) >= lf.from)} />
            <Select size="sm" value={String(lf.every)} aria-label="둘러보기 주기" onChange={(v) => setLook({ every: Number(v) })} options={LOOK_EVERY.map((n) => ({ value: String(n), label: `${n}시간마다${n === 4 ? ' (기본)' : ''}` }))} />
            <small className="svc-mut">{a.look?.schedule?.tz || localZone()} 기준 · 주인 Mac이 꺼져 있던 회차는 기록만 남기고 쌓지 않아요</small>
          </div>
        )}
      </Row>
      <Row title="기억 정리" sub="SOUL.md 는 그대로 둬요" wide>
        <div className="svc-auto-line">
          <Toggle checked={upOn} label="기억 정리" disabled={!!a.busy} onChange={(v) => a.save('upkeep', { state: v ? 'on' : 'paused' })} />
          <span>{autoScheduleText('upkeep', a.upkeep?.schedule || upkeepSchedule({}, localZone()))} 도구 없이 MEMORY.md 를 정리해요 · 기억 탭에서 되돌릴 수 있어요</span>
          {off(a.upkeep)}{next(a.upkeep)}
        </div>
        {upOn && (
          <div className="svc-auto-sched">
            <Select size="sm" value={uf.time} aria-label="기억 정리 시각" onChange={(v) => a.save('upkeep', { schedule: upkeepSchedule({ time: v }, a.upkeep?.schedule?.tz || localZone()) })}
              options={[...new Set([...UPKEEP_TIMES, uf.time])].map((t) => { const [h, m] = t.split(':').map(Number); return { value: t, label: `${hourText(h, m)}${t === '03:00' ? ' (기본)' : ''}` }; })} />
            <small className="svc-mut">새 실행이 없던 날은 건너뛰어요</small>
          </div>
        )}
      </Row>
    </>
  );
}

/** 바뀐 곳(앞에만 있던 줄 −, 새 줄 +) */
export function UpkeepDiff({ u }) {
  if (!u?.lines?.length) return <small className="svc-mut">남은 바뀐 곳이 없어요.</small>;
  const more = (u.added || 0) + (u.removed || 0) - u.lines.length;
  return (
    <div className="svc-diff" role="list" aria-label="바뀐 곳">
      {u.lines.map((l, i) => <div key={i} role="listitem" className={l.t === '+' ? 'add' : 'del'}><span aria-hidden="true">{l.t === '+' ? '+' : '−'}</span>{l.s}</div>)}
      {more > 0 && <small className="svc-mut">그 밖에 {more}줄이 더 바뀌었어요.</small>}
    </div>
  );
}

/** 기억 정리 [되돌리기]: 정리 뒤에 기억이 더 바뀌었으면 한 번 더 물어요. */
export function useRevertUpkeep(bot, svc, onToast, onDone = () => {}) {
  const [ask, setAsk] = useState(null);
  const [busy, run] = useBusy();
  const go = (r, force = false) => run(`rev:${r.id}`, async () => {
    try {
      await window.room.svcBotRevertUpkeep(bot.id, r.id, { force });
      await svc.loadBot(bot.id);
      onDone();
      onToast('기억 정리 전으로 되돌렸어요.');
    } catch (e) {
      if (e.code === 'changed_since') setAsk(r);
      else onToast(e.message, null, 'error');
    }
  });
  const confirm = ask && (
    <Confirm title="정리 뒤에 더한 기억도 함께 사라져요. 되돌릴까요?" confirmLabel="되돌리기" danger
      onClose={() => setAsk(null)} onConfirm={async () => { const r = ask; setAsk(null); await go(r, true); }} />
  );
  return { busy, revert: (r) => go(r), confirm };
}

/** 기억 탭 "기억 정리 기록" 카드(목업 11 아래) */
export function UpkeepCard({ bot, svc, onToast, onReload, now = Date.now() }) {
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
        <div><b className="plain">기억 정리 기록</b><small>{autoScheduleText('upkeep', a.upkeep?.schedule || upkeepSchedule({}, localZone()))} 도구 없이 MEMORY.md를 정리해요{on && a.upkeep?.nextAt ? ` · 다음 ${nextText(a.upkeep.nextAt, now)}` : ''}</small></div>
        <span className="grow" />
        <Toggle checked={on} label="기억 정리" disabled={!!a.busy} onChange={(v) => a.save('upkeep', { state: v ? 'on' : 'paused' })} />
      </div>
      {!list.length && <p className="svc-upkeep-empty svc-mut">{on ? '아직 정리한 적이 없어요. 새 실행이 있던 날 밤에 정리해요.' : '꺼 두었어요. 켜면 새 실행이 있던 날 밤에 정리해요.'}</p>}
      {list.map((r) => {
        const u = r.summary?.upkeep;
        const can = upkeepRevertible(r, runs);
        return (
          <React.Fragment key={r.id}>
            <div className="svc-upkeep-row">
              <span className="svc-upkeep-at">{agoText(r.endedAt || r.createdAt, now)}</span>
              <span className="svc-upkeep-text">{upkeepLine(r) || '정리했어요'}{r.marks?.reverted && <span className="svc-chip">되돌림</span>}</span>
              {u?.changed && <button type="button" className="link-btn" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>바뀐 곳</button>}
              {can && <BusyButton className="btn sm" busy={rv.busy === `rev:${r.id}`} busyText="되돌리는 중" disabled={!!rv.busy} onClick={() => rv.revert(r)}><Icon.Undo size={12} />되돌리기</BusyButton>}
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
export const SUGGEST_ASKED = '봇에게 시켰어요. 진행은 봇 홈에서 볼 수 있어요.';

/** 홈 탭 "내 확인 필요"의 둘러보기 제안 줄들 → { count, rows } */
export function useSuggestions(bot, svc, onToast, now = Date.now()) {
  const [busy, run] = useBusy();
  const list = openSuggestions(svc.runs[bot.id] || [], { now });
  const dismiss = (s) => run(`s:${s.runId}:${s.index}`, async () => {
    try { await actSuggestion(bot.id, s, 'dismissed', svc); } catch (e) { onToast(e.message, null, 'error'); }
  });
  // [시키기]: 바깥 자료로 만든 제안을 출처 표시와 함께 봇 대화로 보내요.
  const ask = (s) => run(`s:${s.runId}:${s.index}`, async () => {
    try {
      await actSuggestion(bot.id, s, 'asked', svc);
      onToast(SUGGEST_ASKED);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const rows = list.map((s) => (
    <div key={`${s.runId}:${s.index}`} className="svc-ask">
      <span className="svc-ask-icon gray"><Icon.Sparkle size={15} /></span>
      <div className="svc-ask-text">
        <b>둘러보기 제안 · {s.title}</b>
        <small>{[s.body.split('\n')[0], agoText(s.at, now)].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="svc-ask-btns">
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => dismiss(s)}>넘기기</button>
        <button type="button" className="btn sm primary" disabled={!!busy} onClick={() => ask(s)}>시키기</button>
      </div>
    </div>
  ));
  return { count: list.length, rows };
}

/** 홈 "최근 끝난 실행"을 펼쳤을 때 둘러보기·기억 정리 자세히 */
export function AutoRunDetail({ bot, svc, r, onToast }) {
  const rv = useRevertUpkeep(bot, svc, onToast);
  const runs = svc.runs[bot.id] || [];
  if (r.kind === 'lookaround') {
    const look = r.summary?.look;
    return (
      <>
        {look?.checked?.length > 0 && <small className="svc-mut">살펴본 곳: {look.checked.join(', ')}</small>}
        {(look?.suggestions || []).length > 0 && (
          <ol className="svc-suggest">
            {look.suggestions.map((s, i) => <li key={i}><b>{s.title}</b>{r.marks?.[`s${i}`] && <span className="svc-chip">{r.marks[`s${i}`] === 'asked' ? '시킴' : '넘김'}</span>}{s.body && <p>{s.body}</p>}</li>)}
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
      {can && <div><BusyButton className="btn sm" busy={!!rv.busy} busyText="되돌리는 중" disabled={!!rv.busy || bot.thisMac === false} title={bot.thisMac === false ? '봇 폴더는 실행 Mac에만 있어요' : undefined} onClick={() => rv.revert(r)}><Icon.Undo size={12} />기억 정리 되돌리기</BusyButton></div>}
      {r.marks?.reverted && <small className="svc-mut">이 정리는 되돌렸어요.</small>}
      {rv.confirm}
    </>
  );
}

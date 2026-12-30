// 첫 화면(ListRoot.jsx)이 쓰는 조각: 워크스페이스 고르개(SpaceSwitcher)·시작 목록(StartCard), 그리고 머리 ⋯ 의 '오늘 끝난 작업' 화면(HomeDone)과 내 Mac 의 작업 목록(useTasks).
import { START_HINTS } from '@core/onboarding.mjs';
import React, { useContext, useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Empty, Header, Icon, LoadFail, Skeleton, haptic, usePull } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { useMacs } from './AiParts.jsx';
import { TaskRow, keepTasks, seenTasks } from './HomeAi.jsx';
import { waitKind } from '@app/lib/soloList.js';
import { doneRows } from '@app/lib/homeBoard.js';
import { startAchieved } from '@app/lib/startList.js';
import { useTaskActions } from './RowActions.jsx';
import { SlimContext } from './slimRow.jsx';
import { macWhy } from './macWhy.js';
import { mayCreateSpace, showSwitcher, spaceLabel } from './workspace.js';
import { SpaceSwitch } from './Workspace.jsx';
import './tasks.css';
import './home.css';

const TASKS_AGAIN_MS = 15e3; // 작업 목록을 못 받았을 때 저절로 다시 받는 간격

/** 그 Mac 의 작업을 아는지. 줄이 하나도 없는데 Mac 이 읽지 못한 플랫폼이 있으면(failed·waiting) 없는 것이 아니라 모르는 것 */
const tasksKnown = (room, sid) => { const list = seenTasks(room, sid); return !!list && (list.length > 0 || !(list.failed || list.waiting)); };

/**
 * 내 Mac 의 에이전트 작업 목록(에이전트 탭과 같은 기억을 함께 씀). 홈·알림 화면을 보고 있을 때만 다시 받아요.
 * onFail: 목록을 한 번도 못 받은 채 실패하면 { retry }, 받으면 null(홈이 회색 자리로 끝없이 기다리지 않게). Mac 이 한 플랫폼만 읽지 못했어도 저절로 다시 물어요.
 */
export function useTasks(room, active, onFail = null, againMs = TASKS_AGAIN_MS) {
  const remote = room.remote;
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [rows, setRows] = useState(() => seenTasks(room, sid));
  useEffect(() => {
    setRows(seenTasks(room, sid));
    onFail?.(null);
    if (!active || !sid || off || typeof remote?.solo?.list !== 'function') return undefined;
    let live = true; let timer = 0;
    const load = (again) => { clearTimeout(timer); return remote.solo.list(again === true).then((list) => {
      if (!live || remote.mac?.sid !== sid) return;
      clearTimeout(timer);
      setRows(list);
      keepTasks(room, sid, list);
      if (list.failed) timer = setTimeout(load, againMs);
      onFail?.(list.failed && !tasksKnown(room, sid) ? { retry: () => load(true) } : null);
    }, (e) => { // 받지 못하면 기억해 둔 목록을 그대로 두고, 조금 뒤 조용히 다시 받아요
      console.error('[home] agent tasks failed', e?.code || e?.message || e);
      if (!live) return;
      clearTimeout(timer);
      timer = setTimeout(load, againMs);
      if (!tasksKnown(room, sid)) onFail?.({ retry: () => load(true) }); // 다시 받는 동안 실패 줄을 지우지 않아요(↻ 만 돎)
    }); };
    load();
    // Mac 의 작업 목록이 바뀌면(새 답변·다른 기기에서 읽음) 다시 받아요.
    remote.on?.('solo', load);
    return () => { live = false; clearTimeout(timer); remote.off?.('solo', load); };
  }, [room, remote, sid, off, gen, active]);
  return sid && !off ? rows || [] : [];
}

/** 오늘 끝난 작업(머리 ⋯): 가장 최근 것부터 */
export function HomeDone({ c, onOpenTask }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const done = doneToday(c.alertTasks || [], waitingTasks(approvals?.list));
  const { remote } = c.room;
  const { mac, off } = useMacs(remote);
  const known = tasksKnown(c.room, mac?.sid); // 목록을 받은 적이 있어야 '없다'고 말해요
  const { bind, indicator } = usePull(c.pullAll);
  const acts = useTaskActions({ remote: c.room.remote, toast: c.toast, onOpen: onOpenTask });
  return (
    <div className="screen task-screen">
      <Header title={t('home.board.cardDone')} onBack={c.back} />
      <div className="scroll list-scroll" {...bind}>
        {indicator}
        {done.length ? <SlimContext.Provider value><section className="task-group slim-group"><ul>{done.map((row) => <TaskRow key={row.key} row={row} actions={acts} onOpen={onOpenTask} />)}</ul></section></SlimContext.Provider>
          : known ? <Empty icon="CheckAll" title={t('home.board.doneNoneTitle')} />
            : !mac || off ? <Empty icon="Laptop" title={t(c.conn?.notice ? 'mobile.mac.unknown' : macWhy(remote))} />
              : c.tasksFail ? <LoadFail className="whole" onRetry={c.tasksFail.retry} /> : <Skeleton rows={4} kind="agents" />}
      </div>
      {acts.elements}
    </div>
  );
}

/**
 * 채팅 탭 머리의 워크스페이스 이름 ▾(채널·DM 이 고른 워크스페이스를 따라요). 고를 워크스페이스가 하나뿐이고 만들 수도 없으면 그리지 않아요.
 */
export function SpaceSwitcher({ c }) {
  const { t } = useT();
  // 목록을 아직(또는 끊겨서) 받지 못함: 이 기기가 아는 마지막 이름만. 고를 목록이 없어 누를 수 없어요(Mac 위 막대와 같음).
  if (!c.space && c.spaceNote) return <span className="big-sub-btn"><span className="ws-name">{spaceLabel(c.spaceNote)}</span></span>;
  const canCreate = mayCreateSpace(c);
  if (!(showSwitcher(c.spaces) || canCreate) || !c.space) return null;
  const created = async (_space, failures) => {
    await c.refreshAll();
    if (failures.length) c.toast(t('mobile.home.spaceCreatedPartial', { n: failures.length }), 'bad');
  };
  return <SpaceSwitch spaces={c.spaces} space={c.space} rooms={c.rooms} onSelect={c.setSpace} canCreate={canCreate} user={c.org?.me?.orgAdmin ? { ...c.user, orgAdmin: true } : c.user} api={(method, path, body) => c.room.api(method, path, body)} onCreated={created} />;
}

// 오늘 끝난 작업(Mac 홈과 같은 함수): 보관하지 않았고, 보낸 적 있고, 승인·답을 기다리거나 실패하지 않았고, 일하는 중이 아니고, 마지막 활동이 오늘. 가장 최근 것이 앞.
export function doneToday(rows = [], waiting = new Map(), now = new Date()) {
  return doneRows({ rows, waiting, now });
}

// 승인을 기다리는 작업(작업 키 → 까닭). 서비스 봇의 확인은 에이전트 탭의 서비스 봇 쪽에서 세요.
function waitingTasks(list = []) {
  const waiting = new Map();
  for (const a of list || []) if (a?.scope?.kind === 'solo' && a.scope.key && !waiting.has(a.scope.key)) waiting.set(a.scope.key, waitKind(a));
  return waiting;
}

/**
 * 시작 목록에서 이미 한 일(번호는 @app/lib/startList.js: 0 채널 · 1 초대 · 2 @봇 · 3 맡기기). Mac 과 같은 계산에, 에이전트 작업이 하나라도 있으면 맡기기도.
 * 이룬 것은 이 폰에 적어 둬요: 봇의 답은 마지막 글이 바뀌면 다시 알 수 없어서 한 일이 "해 보기"로 돌아가지 않게.
 */
export function useStartDone(c, hasTask) {
  const pref = `homeStartDone:${c.user?.id || c.me?.id || 0}`;
  const kept = (c.room.prefs?.get(pref) || '').split(',').filter(Boolean).map(Number);
  const done = [...new Set([...kept, ...startAchieved({ rooms: c.rooms || [] }), ...(hasTask ? [3] : [])])].sort();
  const text = done.join(',');
  useEffect(() => { if (text) c.room.prefs?.set(pref, text); }, [c.room, pref, text]);
  return done;
}

// 처음 쓰는 사람에게 채널 목록 위에 보이는 시작 목록(U-100, Mac 시작 목록과 같은 항목·같은 글 onboarding.startList). done: 이미 한 일은 '해 보기' 대신 체크(S2A-86)
export function StartCard({ c, done, onNewTask }) {
  const { t } = useT();
  // 초대할 수 있는 채널(참여 중이고 보관하지 않은 채널, 서버와 lib/roomActions.js 의 초대와 같은 조건)만 골라요
  const firstChannel = (c.rooms || []).find((r) => r.joined && !r.dm && !r.archived);
  // 채널이 아직 없으면 왜 새 채널 화면이 열리는지 함께 알려요(PA2-15)
  const needChannel = () => { c.go('groupPick'); c.toast(t('nav.app.channelFirst'), 'info'); };
  const items = [
    [3, 'delegate', onNewTask],
    [0, 'channel', () => c.go('groupPick')],
    [1, 'invite', () => (firstChannel ? c.openRoom(firstChannel.id, { invite: true }) : needChannel())],
    [2, 'mention', () => (firstChannel ? (c.openRoom(firstChannel.id), c.toast(t('nav.app.tryMention'), 'info')) : needChannel())],
  ];
  return (
    <section className="task-group home-group home-start">
      <h2><span className="home-group-t">{t('onboarding.startList.title')}</span></h2>
      <div className="home-card">
        <ul>
          {items.map(([i, id, run]) => (
            <li key={id}>
              <button type="button" className={`home-ask-main home-ask-q home-start-row${done.includes(i) ? ' done' : ''}`} onClick={() => { haptic('tap'); run(); }}>
                <span className="task-text"><strong>{t(`onboarding.startList.${id}.n`)}</strong>{START_HINTS.includes(id) ? <small>{t(`onboarding.startList.${id}.d`)}</small> : null}</span>
                {done.includes(i) ? <span className="home-start-ok" role="img" aria-label={t('onboarding.startList.done')}><Icon.Check size={16} /></span> : <><span className="home-start-go">{t('onboarding.startList.tryIt')}</span><Icon.Right size={14} /></>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

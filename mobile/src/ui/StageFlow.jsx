// 진행 단계 화면(채널 정보의 [진행 단계 ›], 담당 부탁 알림): Mac 진행 단계와 같은 차례 — 나에게 온 부탁 → 끝난 단계 한 줄 → 지금 단계(담당자·사람·할 일·앞 단계에서 받은 것) → 다음 단계 한 줄 → 내 에이전트의 제안.
// 단계는 모두에게 함께 바뀌므로 줄을 눌러서는 바뀌지 않아요. 아래 [다음 단계로 넘기기]와 오른쪽 위 ⋯ 의 [다른 단계로 바꾸기]만 바꾸고, 둘 다 한 번 물어요.
// 할 일을 누르면 그 할 일의 시트(StageTask.jsx), 목록 끝에 [할 일 추가]·[에이전트에게 말하기]. 드문 일(할 일 없음 표시·넘겨받기)은 오른쪽 위 ⋯ 에 있어요.
// 할 일의 동그라미: 사람이 적은 할 일은 누르는 체크(실선), 에이전트가 만든 할 일(byAi)은 진행 표시(점선·점·회색 체크)라 눌리지 않아요(D-19).
// 일은 내 Mac 의 작업 공간에서 돌아요. Mac 이 꺼져 있거나 작업 공간을 아직 열지 않았으면 [시작]은 작업 공간 화면으로 가요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { TASK_STATUS, advanceAsk, advanceView, canDeclineTask, canRecallTask, canStartWithAi, claimView, isOpenTask, judgeInfos, personLine, rolesText, stageHint, stageTasks, taskCounts } from '@app/lib/flow.js';
import { num, outcomeLabel, whenText } from '@app/lib/format.js';
import { lockedText } from '@app/lib/locked.js';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import { canActOnStage, roleLabel, roomStages, stageLabelOf, stageRoles } from '@app/lib/stages.js';
import { handoffSummary, nextOwnerChoices, nominateBody, pastOwnerName, useAssign } from '@app/lib/stageAssignment.js';
import { toggleCheck } from '@app/lib/taskCheck.js';
import { quoteWho } from '@core/quotes.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { queuedStarts, flowStartText, startHeld } from '@core/flowStart.mjs';
import { Avatar, Busy, Choice, ConfirmSheet, Icon, IconButton, NavRow, PushedScreen, Sheet, SheetFooter, Switch, WorkSpin, errorText, haptic, useSheetPage } from './parts.jsx';
import { readMacOnce } from './macRead.js';
import { TaskSheet, taskOpens } from './StageTask.jsx';
import FlowChecks, { FlowConditions, useFlowChecks } from './FlowChecks.jsx';
import { macWhy } from './macWhy.js';
import './stageFlow.css';

const FACES = 4; // 사람 줄에 보일 얼굴 수
const TO_WORK = new Set(['ws_choose', 'no_folder', 'offline']); // 작업 공간 화면에서 이어서 정할 것(옛 대화 고르기·폴더)
const nameOf = (s, t) => stageLabelOf(s, t).trim() || t('presets.editor.noName');

/** 끝난 단계·다음 단계 묶음: 한 줄로 접어 두고, 누르면 단계마다 번호·이름·담당 역할(끝난 단계는 그때의 담당자). 끝난 단계는 한 번 더 누르면 그때의 할 일(넘긴 글을 여기서 읽어요) */
function StageGroup({ items, title, members, tasks = null, row = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <div className={`sf-group${open ? ' open' : ''}`}>
      <button type="button" className="sf-group-head" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(!open); }}>
        {tasks ? <Icon.Check size={16} /> : null}<span>{title}</span><Icon.Down size={14} />
      </button>
      {open ? <ol>{items.map(({ stage, index }) => <StageLine key={stage.id || index} stage={stage} n={index + 1} members={members} past={!!tasks} tasks={tasks ? stageTasks(tasks, stage.id) : []} row={row} />)}</ol> : null}
    </div>
  );
}

function StageLine({ stage, n, members, past, tasks, row }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const owner = past ? pastOwnerName(stage, members, t) : '';
  // 역할을 정한 단계만 적어요(정하지 않은 단계마다 같은 말이 되풀이되지 않게)
  const sub = [stageRoles(stage).map((r) => roleLabel(r, t)).join(', '), owner && t('flow.assignment.pastOwner', { name: owner })].filter(Boolean).join(' · ');
  const line = <><span className="sf-n" aria-hidden="true">{n}</span><span className="nav-text"><span className="sf-name">{nameOf(stage, t)}</span>{sub ? <span className="nav-sub">{sub}</span> : null}</span></>;
  if (!tasks.length) return <li><div className="sf-line">{line}</div></li>;
  const { done, total } = taskCounts(tasks);
  return (
    <li className={open ? 'open' : ''}>
      <button type="button" className="sf-line" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(!open); }}>{line}<span className="sf-count">{`${num(done)}/${num(total)}`}</span><Icon.Down size={14} /></button>
      {open ? <ul className="sf-tasks">{tasks.map(row)}</ul> : null}
    </li>
  );
}

/** 안 함으로 둔 할 일: 한 줄로 접어 두고, 누르면 하나씩(내 것은 눌러서 되돌려요) */
function Skipped({ list, opens, onOpen }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <div className={`sf-skipped${open ? ' open' : ''}`}>
      <button type="button" className="sf-group-head" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(!open); }}><span>{t('flow.panel.stage.skipped', { n: list.length })}</span><Icon.Down size={14} /></button>
      {open ? list.map((x) => <NavRow key={x.id} title={lockedText(x) || x.title} static={!opens(x)} chevron={false} onClick={() => onOpen(x)} />) : null}
    </div>
  );
}

/** 이 채널에 연 작업 공간의 상태(내 Mac 이 켜져 있을 때): 도는 할 일·기다리는 [시작]·확인할 결과·자동 제안. → { ws, why: 읽지 못한 까닭, setWs } */
function useStageWork(remote, roomId, on) {
  const [state, setState] = useState({ ws: null, why: '' });
  const seq = useRef(0);
  const setWs = useCallback((ws) => { if (ws) { seq.current += 1; setState({ ws, why: '' }); } }, []);
  useEffect(() => {
    if (!on || !remote?.ws) return undefined;
    const read = async () => {
      const id = ++seq.current;
      if (!remote.mac) { setState({ ws: null, why: 'off' }); return; }
      try { const ws = await readMacOnce(remote, `ws.info:${roomId}`, () => remote.ws.info(roomId)); if (seq.current === id) setState({ ws: ws || null, why: '' }); }
      catch (e) { if (seq.current === id) setState({ ws: null, why: e?.code === 'offline' ? 'off' : errorText(e) }); }
    };
    void read();
    const off = remote.ws.on(roomId, setWs);
    remote.on('macs', read); // Mac 이 켜지거나 바뀌면 다시 읽어요
    return () => { seq.current += 1; off(); remote.off('macs', read); };
  }, [remote, roomId, on, setWs]);
  return { ...state, setWs };
}

/** 앞 단계에서 이어받은 것(이어받기로 맡은 담당자에게만): 판정·자료·공유한 결과. 누르면 그 메시지로 */
function Handed({ snap, onJump }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { decisions, artifacts, files, shared, prior } = handoffSummary(snap);
  const rows = [prior, { decisions, files, shared, artifacts }].filter(Boolean).flatMap((x) => [
    ...(x.decisions || []).map((d) => ({ key: `d${d.id}`, title: plainPreview(d.title), sub: [outcomeLabel(d.decisionKind, d.outcome, d.choice), d.answerEdited && t('chat.msg.answerEditedAfter')].filter(Boolean).join(' · '), go: () => onJump(d.requestId) })),
    ...(x.shared || []).map((s) => ({ key: `s${s.id}`, title: s.title, sub: [quoteWho(s.who, t, snap.members), whenText(s.at)].filter(Boolean).join(' · '), go: () => onJump(s.id) })),
    ...(x.files || []).map((f) => ({ key: `f${f.messageId}.${f.id}`, title: f.name, sub: [f.author, whenText(f.at)].filter(Boolean).join(' · '), go: () => onJump(f.messageId) })),
    ...(x.artifacts || []).map((a) => ({ key: `a${a.id}`, title: a.title, sub: '', go: a.url ? () => window.room.openExternal(a.url) : null })),
  ]);
  if (!rows.length) return null;
  return (
    <div className={`sf-handed${open ? ' open' : ''}`}>
      <button type="button" className="sf-group-head" aria-expanded={open} onClick={() => { haptic('tap'); setOpen(!open); }}><span>{t('flow.assignment.handed')}</span><b>{num(rows.length)}</b><Icon.Down size={14} /></button>
      {open ? rows.map((r) => <NavRow key={r.key} title={r.title} sub={r.sub} onClick={r.go} static={!r.go} />) : null}
    </div>
  );
}

/** 사람마다의 상태: 이름과 역할, 그 사람의 에이전트가 지금 하는 일(Mac 의 얼굴 줄을 펼친 것과 같은 내용) */
function PeopleSheet({ open, onClose, people, tasks, members }) {
  const { t } = useT();
  return (
    <Sheet open={open} onClose={onClose} title={t('mobile.stage.people')}>
      <ul className="sf-people-list">{people.map((p) => {
        const m = members.find((x) => x.userId === p.userId);
        const tag = [p.me && t('flow.panel.me'), p.role && roleLabel(p.role, t)].filter(Boolean).join(' · ');
        const why = p.state === 'pass' ? lockedText(p.pass) || p.pass?.note || '' : '';
        return <li key={p.userId}><Avatar id={p.userId} name={p.name} tone={m?.tone} photoV={m?.photoV} size="md" />
          <span className="nav-text"><span className="sf-person"><b>{p.name}</b>{tag ? <small>{tag}</small> : null}</span><span className="nav-sub">{personLine(p, tasks)}</span>{why ? <span className="nav-sub">{why}</span> : null}</span></li>;
      })}</ul>
    </Sheet>
  );
}

/** 단계를 옮기기 전에 묻는 시트. 다음 단계로 넘길 때는 그 단계를 맡을 사람도 함께 정할 수 있어요(Mac 의 넘기기 창과 같은 것).
    사람은 이 시트의 다음 화면에서 골라요(시트 위에 시트를 겹치지 않아요) */
function MoveSheet({ open, to, title, note, confirm, choices, members, user, onClose, onMove }) {
  const { t } = useT();
  const [who, setWho] = useState(0);
  const [carry, setCarry] = useState(true);
  const page = useSheetPage(open);
  useEffect(() => { if (open) { setWho(0); setCarry(true); } }, [open, to?.id]);
  const picked = choices.find((c) => c.value === who);
  const choose = (id) => { setWho(id); page.back(); };
  return (
    <Sheet open={open} onClose={onClose} {...page.head(title, t('flow.advance.nextOwner'))}>
      {page.on ? <div className="sf-people">
        <Choice name="stage-next" lead={<span className="sf-nobody"><Icon.People size={18} /></span>} label={t('flow.advance.nextNone')} checked={!who} onChange={() => choose(0)} />
        {choices.map((c) => {
          const m = members.find((x) => x.userId === c.value);
          return <Choice key={c.value} name="stage-next" lead={m ? <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} size="md" /> : null} label={c.label} hint={[c.hint, roleLabel(m?.role, t)].filter(Boolean).join(' · ')} checked={c.value === who} onChange={() => choose(c.value)} />;
        })}
      </div> : <>
        {note ? <p className="sheet-note confirm-note">{note}</p> : null}
        {choices.length ? <div className="sf-next">
          <NavRow title={t('flow.advance.nextOwner')} value={picked ? picked.label : t('flow.advance.nextNone')} onClick={page.open} />
          {picked && who !== user.id ? <Switch label={t('flow.assignment.carry')} checked={carry} onChange={setCarry} /> : null}
        </div> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
          <Busy className="btn lg primary" onClick={() => onMove(picked ? nominateBody(who, carry ? 'handoff' : 'fresh', user.id) : null)}>{confirm}</Busy>
        </div>
      </>}
    </Sheet>
  );
}

/**
 * snap: 채널의 자료(messages 포함). canWrite: 이 채널에 쓸 수 있는지. onRoom(방): 담당자를 바꾼 뒤의 방. onTasks·onPasses: 새 할 일·할 일 없음 목록.
 * active: 이 방 화면이 맨 위인지(위에 다른 화면이 오면 시트만 쉬어요)
 * onChange(단계 번호, { nominee, open }): 단계를 옮기기 → 됐는지, 다시 물어야 하면 { open: 남은 할 일 수 }. onEdit: 진행 단계 설정, onGuide: 봇 지침, onWorkspace: 작업 공간 화면(있을 때만 줄이 보여요)
 */
export default function StageFlow({ open, openTask: askedTask = null, active = true, onClose, snap, user, stageRoom, stage, room, canWrite, toast, onRoom, onTasks, onPasses, onReload, onJump, onChange, onGuide = null, onEdit = null, onWorkspace = null }) {
  const { t } = useT();
  const [more, setMore] = useState(false);
  const page = useSheetPage(more); // ⋯ 시트의 다음 화면(다른 단계로 바꾸기)
  const [to, setTo] = useState(null); // 옮길 단계(물음)
  const [moving, setMoving] = useState(false);
  const [again, setAgain] = useState(0); // 넘기는 사이 생긴 남은 할 일 수(그 수로 다시 물어요)
  const [picking, setPicking] = useState(false);
  const [who, setWho] = useState(0);
  const [carry, setCarry] = useState(true); // 앞 단계에서 한 일을 이어받을지(부탁할 때)
  const [take, setTake] = useState(null); // 부탁을 받아들일 때 이어받을지(null = 부탁한 사람이 권한 대로)
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [checking, setChecking] = useState([]); // 상태를 바꾸는 중인 할 일들(그동안 바뀐 모양으로 보여요)
  const checks = useRef(new Set()); // 할 일마다 한 번씩만
  const [sheet, setSheet] = useState({ id: 0, n: 0, open: false }); // 할 일 시트: id 가 'new' 면 새 할 일, n 은 열 때마다 새로
  // 글의 [할 일 상세 보기]로 열었으면 그 할 일 시트를 바로 열어요(Mac 진행 단계가 그 할 일을 펼치는 것과 같음)
  useEffect(() => { if (open && askedTask?.id) setSheet((s) => ({ id: askedTask.id, n: s.n + 1, open: true })); }, [open, askedTask]);
  const [starting, setStarting] = useState(0); // [시작]을 누른 할 일
  const [takeAsk, setTakeAsk] = useState(false);
  const [autoTo, setAutoTo] = useState(null); // 자동 제안을 바꾸는 중의 값
  const work = useStageWork(room.remote, stageRoom?.id, open && active && !!onWorkspace);
  const fc = useFlowChecks(room.remote, stageRoom?.id, open && active && !!onWorkspace, work.ws); // 확인할 것(Mac 확인 카드): 작업 공간 알림마다 다시 읽어요
  const assign = useAssign({ snap, stage, user, t, api: (...a) => room.api(...a), onRoom, onFail: (e) => { toast(errorText(e), 'bad'); void onReload(); } });
  // 묻는 동안 단계가 바뀌면 닫아요(옛 단계를 묻는 시트가 남지 않게)
  useEffect(() => { setMoving(false); setPicking(false); setTakeAsk(false); setTake(null); setMore(false); }, [stage?.id, stageRoom?.stageSeq]);
  useEffect(() => { setTake(null); }, [stage?.assignment?.revision]);
  const chosen = typeof sheet.id === 'number' ? (snap?.tasks || []).find((x) => x.id === sheet.id) || null : null;
  const lost = sheet.open && sheet.id > 0 && !chosen;
  useEffect(() => { if (lost) { setSheet((s) => ({ ...s, open: false })); toast(t('flow.panel.task.gone'), 'note'); } }, [lost]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!stageRoom || !stage) return null;

  const top = open && active; // 이 화면이 맨 위인지: 다른 화면이 위에 와도 이 화면은 그대로 두어 돌아오면 그 자리예요(RoomDetails 와 같음)
  const { view, submit } = assign;
  const path = `/api/rooms/${stageRoom.id}`;
  const stages = roomStages(stageRoom);
  const at = Math.max(0, stages.findIndex((s) => s.id === stage.id));
  const rows = stages.map((s, index) => ({ stage: s, index }));
  const [before, after] = [rows.slice(0, at), rows.slice(at + 1)];
  const next = after[0]?.stage || null;
  const members = snap.members || [];
  const member = (id) => members.find((m) => m.userId === id) || null;
  const tasks = stageTasks(snap.tasks, stage.id);
  const count = taskCounts(tasks);
  const finished = count.total > 0 && !count.open;
  const canMove = canWrite && !stageRoom.archived;
  const owner = view?.ownerId ? member(view.ownerId) : null;
  const asked = canMove && !!view?.mine;
  // 할 일을 더하고 바꿀 수 있는 사람(Mac 과 같음): 이 단계를 맡은 사람, 맡은 사람이 없거나 답이 없으면 구성원 누구나
  const ctx = { room: stageRoom, members, tasks: snap.tasks, passes: snap.passes, meId: user.id };
  const turn = advanceView(ctx);
  const canAct = canMove && (canActOnStage(stage, members, user.id) || turn.open);
  const claims = canMove ? claimView(stage, ctx) : null;
  const people = canMove ? judgeInfos(stage, ctx) : [];
  const me = canAct ? people.find((p) => p.me) : null;
  // 담당자 아래의 사람 줄: 누구를 기다리는지(Mac 과 같은 문장). 담당자 한 사람뿐이고 알릴 것이 없으면 되풀이하지 않아요
  const hint = people.length ? stageHint(stage, { ...ctx, people, view: turn }) : '';
  const solo = !hint && people.length === 1 && !people[0].off && people[0].userId === stage.assignment?.ownerId;
  const skipped = (snap.tasks || []).filter((x) => x && x.stageId === stage.id && x.status === 'dropped');
  const flow = work.ws?.flow || null;
  const text = flowStartText(t);

  // 한 할 일에서 내가 할 수 있는 일(기준은 Mac 의 할 일 줄과 같아요)
  const canOf = (x) => {
    const mine = canMove && x.ownerId === user.id && !x.locked;
    const given = canMove && canDeclineTask(x, user.id);
    const running = mine && flow?.running?.taskId === x.id;
    const queued = mine && !running && queuedStarts(flow).some((q) => q.taskId === x.id);
    const confirming = mine && flow?.confirming === x.id;
    const came = mine && !running ? (flow?.incoming || []).find((q) => q.taskId === x.id) || null : null; // 답이 왔거나 끊겨서 다시 온 것
    const repeats = mine && !running ? startHeld(flow, x.id, t) : null; // 걸어 둔 [시작]이 시작하지 않고 멈춤(되풀이가 남음·앱을 다시 켠 뒤 달라짐)
    const check = (flow?.results || []).some((r) => !r.publishPending && r.taskId === x.id); // 이 할 일에 먼저 확인할 결과
    const start = !!onWorkspace && mine && x.stageId === stage.id && canStartWithAi(x) && !given && !running && !queued && !confirming;
    return {
      running, queued, confirming, came, start, repeats,
      act: mine && !running, decline: given && !running, recall: canMove && canRecallTask(x, user.id),
      edit: mine && !x.byAi && !given && !running && ['todo', 'doing', 'waiting'].includes(x.status),
      check,
      result: mine && !running ? (flow?.results || []).find((r) => !r.publishPending && r.taskId === x.id) || null : null, // 이 할 일에 내가 확인할 것(Mac 의 확인 카드)
      // 줄 끝의 [시작]: 시작할 수 있는 것마다 보이고, 하나가 도는 동안에는 모두 숨겨요. 확인할 것이 있는 할 일에는 [확인하기]
      // 사람이 적은 할 일은 걸어 둔 [시작]이 시작하지 않고 멈췄을 때만 보여요
      go: (x.byAi || !!repeats) && start && !flow?.running && (check || x.status !== 'waiting' || !!came || !!repeats),
    };
  };
  const canCheck = (x, can) => can.act && !x.byAi && !can.decline && ['todo', 'doing', 'waiting', 'done'].includes(x.status);
  const patchTask = async (x, patch, revision = x.revision) => {
    const { tasks: list } = await room.api('PATCH', `${path}/tasks/${x.id}`, { ...patch, ...(Number.isSafeInteger(revision) ? { expectedRevision: revision } : {}) });
    if (Array.isArray(list)) onTasks(list);
    return list;
  };
  const addTask = async (item) => {
    const { tasks: list } = await room.api('POST', `${path}/tasks`, { items: [{ stageId: stage.id, ...item }] });
    if (Array.isArray(list)) onTasks(list);
  };
  // 동그라미: 한 번 눌러 끝내고, 다시 누르면 끝내기 전 상태로(@app/lib/taskCheck.js). 실패하면 원래 모양으로 돌아가고 까닭을 말해요
  const check = async (x) => {
    if (checks.current.has(x.id)) return;
    checks.current.add(x.id);
    setChecking([...checks.current]);
    try { onTasks(await toggleCheck(stageRoom.id, x, async (patch) => (await room.api('PATCH', `${path}/tasks/${x.id}`, patch)).tasks)); haptic('ok'); }
    catch (e) { toast(errorText(e), 'bad'); if (e?.code === 'task_changed') await onReload(); } finally { checks.current.delete(x.id); setChecking([...checks.current]); }
  };
  const start = async (x) => {
    if (starting) return;
    const card = canOf(x).check && (fc.checks?.results || []).find((r) => r.taskId === x.id); // 확인할 결과가 이 화면의 확인할 것에 있으면 그 카드로(Mac 의 [확인하기]와 같음)
    if (card) { document.querySelector(`[data-flow-result="${card.id}"]`)?.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() }); return; }
    if (canOf(x).check || !room.remote?.mac) { onWorkspace(); return; }
    setStarting(x.id);
    try {
      const now = work.ws || await room.remote.ws.info(stageRoom.id);
      if (!now?.has) { onWorkspace(); return; }
      const r = await room.remote.ws.flowStart(stageRoom.id, x.id);
      work.setWs(r?.workspace);
    } catch (e) { if (TO_WORK.has(e?.code)) onWorkspace(); else toast(errorText(e), 'bad'); } finally { setStarting(0); }
  };
  const unqueue = async (x) => { try { work.setWs(await room.remote.ws.flowUnqueue(stageRoom.id, x.id).then((r) => r?.workspace)); } catch (e) { toast(errorText(e), 'bad'); } };
  const stop = async () => { try { await room.remote.room.stop(stageRoom.id); haptic('ok'); } catch (e) { toast(errorText(e), 'bad'); } };
  const setAuto = async (on) => {
    if (autoTo !== null) return;
    setAutoTo(on);
    try { work.setWs(await room.remote.ws.flowAuto(stageRoom.id, on)); } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); } finally { setAutoTo(null); }
  };
  const pass = async (on) => {
    setMore(false);
    try { const { passes } = await room.api('POST', `${path}/stage/pass${on ? '' : '/cancel'}`, { stageId: stage.id, ...(on ? { note: '', byAi: false } : {}) }); if (Array.isArray(passes)) onPasses(passes); haptic('ok'); }
    catch (e) { toast(errorText(e), 'bad'); void onReload(); }
  };
  // 넘겨받기: 같은 역할의 다른 사람이 맡고 아직 시작하지 않은 할 일을 모두 내가(Mac 의 [넘겨받기]와 같은 일)
  const takeOver = async () => {
    const seq = (v) => Number(v?.stageSeq) || 0;
    try {
      for (const x of tasks.filter((q) => q.status === 'todo' && seq(q) === seq(stageRoom) && q.ownerId !== user.id && member(q.ownerId)?.name === claims?.take)) await patchTask(x, { ownerId: user.id });
      if (me?.state === 'pass') { const { passes } = await room.api('POST', `${path}/stage/pass/cancel`, { stageId: stage.id }); if (Array.isArray(passes)) onPasses(passes); }
      haptic('ok');
    } catch (e) { toast(errorText(e), 'bad'); await onReload(); } finally { setTakeAsk(false); }
  };
  const ask = (s) => { setTo(s); setAgain(0); setMoving(true); };
  const openTask = (id) => { haptic('tap'); setSheet((s) => ({ id, n: s.n + 1, open: true })); };
  const jump = (id) => { setSheet((s) => ({ ...s, open: false })); onJump(id); };

  const isNext = !!to && to.id === next?.id;
  const left = again || count.open;
  const moveText = (to ? isNext ? advanceAsk({ open: left, fromLabel: stage.label, toLabel: to.label }) : [t('mobile.stage.changeAsk', { stage: nameOf(to, t) }), count.open && tasks.some(isOpenTask) ? t('flow.judge.openTasks', { n: count.open }) : ''].filter(Boolean).join('\n') : '').split('\n');
  // 자동 제안 스위치: 값은 내 Mac 이 가지고 있어요. 바꿀 수 없으면 흐리게 두고 까닭을 말해요(켜도 스스로 제안하지 않는 채널과 폰에서 바꿀 수 없는 옛 Mac 에서는 보이지 않아요)
  const autoWhy = work.why ? (work.why === 'off' ? t(macWhy(room.remote)) : work.why) : '';
  const goon = take ?? view?.suggest !== 'fresh'; // 권한 것이 없으면 이어받아요
  const settle = (action, body) => async () => { if (await submit(action, body)) { haptic('ok'); setPicking(false); } };

  const taskRow = (x) => {
    const m = x.ownerId && x.ownerId !== user.id ? member(x.ownerId) : null; // 내 할 일에는 얼굴을 되풀이하지 않아요
    const can = canOf(x);
    const status = checking.includes(x.id) ? (x.status === 'done' ? 'todo' : 'done') : x.status;
    const title = lockedText(x) || x.title;
    const sub = can.queued ? text[flow.results?.length && !flow.running ? 'busyReview' : 'busy'] : can.result?.outcome === 'done' ? text.reviewHere : can.confirming ? text.confirming : can.repeats?.why || (can.came && text.why[can.came.why]) || (x.status === 'waiting' ? x.waitReason || TASK_STATUS.waiting : '') || (can.result ? text.checkHere : '');
    const line = <><span className="sf-task">{title}</span>{sub ? <span className="nav-sub">{sub}</span> : null}</>;
    const mark = can.running ? <WorkSpin size="md" /> : <span className="sf-mark" aria-hidden="true">{status === 'done' ? <Icon.Check size={13} sw={2.4} /> : null}</span>;
    const say = [x.byAi && t('flow.panel.task.byAgentTitle'), can.running ? t('flow.panel.task.working') : TASK_STATUS[x.status]].filter(Boolean).join(', ');
    return (
      <li key={x.id} className={`${status}${x.byAi ? ' byai' : ''}`}>
        {canCheck(x, can)
          ? <button type="button" className="sf-check" role="checkbox" aria-checked={status === 'done'} aria-label={t('flow.panel.task.doneLabel', { title })} aria-busy={checking.includes(x.id) || undefined} onClick={() => { haptic('select'); void check(x); }}>{mark}</button>
          : <span className="sf-check" role="img" aria-label={say}>{mark}</span>}
        {taskOpens(x, can) ? <button type="button" className="nav-text sf-open" aria-haspopup="dialog" onClick={() => openTask(x.id)}>{line}</button> : <span className="nav-text">{line}</span>}
        {can.queued ? <button type="button" className="btn sm sf-go" onClick={() => { haptic('tap'); void unqueue(x); }}>{text.unqueue}</button>
          : can.go ? <button type="button" className="btn sm sf-go" disabled={!!starting} aria-busy={starting === x.id || undefined} aria-label={`${title}: ${can.check ? text.checkButton : text.startButton}`} onClick={() => { haptic('tap'); void start(x); }}>{can.check ? text.checkButton : text.startButton}</button> : null}
        {m ? <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} size="xs" label={m.name} /> : null}
      </li>
    );
  };

  return (
    <>
      <PushedScreen open={open} title={t('room.dlg.stages')} onBack={onClose} className="stage-flow"
        right={canMove || onGuide || onEdit ? <IconButton icon="More" label={t('flow.panel.stage.more')} onClick={() => setMore(true)} /> : null}>
        {asked ? (
          <section className="sf-ask" aria-label={view.status}>
            <h2>{view.byId === user.id ? t('flow.assignment.self') : t('flow.assignment.askTitle', { name: view.name(view.byId), stage: nameOf(stage, t) })}</h2>
            {!assign.first ? <Switch label={t('flow.assignment.carry')} checked={goon} disabled={!!assign.busy} onChange={setTake} /> : null}
            <div className="btn-row"><Busy className="btn" onClick={settle('cancel')}>{t(view.byId !== user.id ? 'flow.assignment.decline' : 'flow.assignment.cancel')}</Busy>
              <Busy className="btn primary" onClick={settle('accept', { carry: goon })}>{t(view.byId !== user.id ? 'flow.assignment.accept' : 'flow.assignment.takeIt')}</Busy></div>
          </section>
        ) : null}
        {fc.checks ? <FlowChecks remote={room.remote} checks={fc.checks} room={stageRoom} members={members} tasks={snap.tasks} user={user} mates={claimView(stage, ctx).mates} brief={flow?.brief || null} toast={toast} onReload={fc.reload} onWs={work.setWs} onJump={onJump} /> : null}
        <StageGroup items={before} members={members} tasks={snap.tasks || []} row={taskRow} title={t(before.length > 1 ? 'flow.panel.doneRange' : 'flow.panel.doneOne', { first: 1, last: at })} />
        <section className="sf-now">
          <header><span className="sf-n now" aria-hidden="true">{at + 1}</span><h2>{nameOf(stage, t)}</h2>{count.total ? <span className="sf-count">{`${num(count.done)}/${num(count.total)}`}</span> : null}</header>
          {view && canMove ? (
            <button type="button" className="sf-owner" aria-haspopup="dialog" disabled={!view.choices.length} onClick={() => { haptic('tap'); setWho(0); setCarry(true); setPicking(true); }}>
              <span className="nav-text">{t('flow.assignment.label')}</span>
              {owner ? <><Avatar id={owner.userId} name={owner.name} tone={owner.tone} photoV={owner.photoV} size="xs" /><span>{view.name(owner.userId)}</span></>
                : <span>{view.nextId && !asked ? t('mobile.stage.waiting', { name: view.name(view.nextId) }) : t('flow.assignment.none')}</span>}
              <Icon.Right size={16} />
            </button>
          ) : stageRoles(stage).length ? <p className="sf-roles">{rolesText(stage, at === stages.length - 1)}</p> : null}
          {view?.canCancel && canMove && !asked ? <Busy className="link-btn sf-cancel" onClick={settle('cancel')}>{t('flow.assignment.cancel')}</Busy> : null}
          {people.length && !solo ? (
            <button type="button" className="sf-faces" aria-haspopup="dialog" onClick={() => { haptic('tap'); setPeopleOpen(true); }}>
              <span className="sf-face-row" aria-hidden="true">{people.slice(0, FACES).map((p) => { const m = member(p.userId); return <Avatar key={p.userId} id={p.userId} name={p.name} tone={m?.tone} photoV={m?.photoV} size="xs" />; })}{people.length > FACES ? <small>+{num(people.length - FACES)}</small> : null}</span>
              <span className="nav-text">{hint || people.map((p) => p.name).join(', ')}</span><Icon.Right size={16} />
            </button>
          ) : null}
          <FlowConditions remote={room.remote} roomId={stageRoom.id} checks={fc.checks} stageId={stage.id} canAct={canAct && !!onWorkspace} toast={toast} />
          {tasks.length ? <ul className="sf-tasks">{tasks.map(taskRow)}</ul> : <p className="sf-roles none">{t('flow.panel.stage.noTasks')}</p>}
          {/* 사람이 할 일을 더하는 길은 목록 끝 한 줄(Mac 과 같은 자리). 에이전트에게 할 일을 말하는 곳은 작업 공간이라 새 화면으로 가요 */}
          {canAct ? <button type="button" className="sf-more-row" aria-haspopup="dialog" onClick={() => openTask('new')}><Icon.Plus size={18} /><span>{t('flow.panel.addTask')}</span></button> : null}
          {canAct && onWorkspace ? <button type="button" className="sf-more-row" onClick={() => { haptic('tap'); onWorkspace(); }}><Icon.Bot size={18} /><span>{t('flow.panel.stage.talk')}</span><Icon.Right size={16} /></button> : null}
          <Skipped list={skipped} opens={(x) => taskOpens(x, canOf(x))} onOpen={(x) => openTask(x.id)} />
          {view && view.ownerId === user.id && view.mode === 'handoff' ? <Handed snap={snap} onJump={onJump} /> : null}
        </section>
        <StageGroup items={after} members={members} title={t('flow.panel.nextStages', { names: after.map((x) => nameOf(x.stage, t)).join(' · ') })} />
        {/* 내 에이전트의 제안: 채널에서 켜 둔 동안만(Mac 진행 단계 맨 아래와 같은 자리) */}
        {onWorkspace && stageRoom.flow && !stageRoom.archived && !flow?.autoIdle && (!flow || flow.autoEdit) ? <section className="sf-auto"><Switch label={text.autoLabel} hint={autoWhy} checked={!!(autoTo ?? flow?.auto)} disabled={!flow || !!autoWhy} onChange={setAuto} /></section> : null}
        {canAct && after.length ? <div className="sf-dock"><button type="button" className={`btn lg wide${finished && !asked ? ' primary' : ''}`} onClick={() => { haptic('tap'); ask(next); }}>{t('flow.panel.stage.next')}</button></div> : null}
      </PushedScreen>
      {/* 오른쪽 위 ⋯: 건너뛰거나 되돌아갈 때(시트 안의 다음 화면에서 고름), 드문 일, 진행 단계 설정, 봇 지침 */}
      <Sheet open={top && more} onClose={() => setMore(false)} {...page.head(t('room.dlg.stages'), t('mobile.stage.moveTitle'))}>
        {page.on ? stages.map((s, i) => <Choice key={s.id || i} name="stage-move" label={`${i + 1}. ${nameOf(s, t)}`} hint={s.id === stage.id ? t('presets.editor.now') : ''} checked={s.id === stage.id} onChange={() => { setMore(false); if (s.id !== stage.id) ask(s); }} />)
          : <div className="sf-more">
            {canMove ? <NavRow title={t('mobile.stage.moveTitle')} onClick={page.open} /> : null}
            {me?.state === 'pass' ? <NavRow title={t('flow.panel.stage.clearNone')} chevron={false} onClick={() => pass(false)} /> : me && !['tasks', 'claimed'].includes(me.state) ? <NavRow title={t('flow.panel.markNone')} chevron={false} onClick={() => pass(true)} /> : null}
            {canAct && claims?.take ? <NavRow title={t('flow.panel.stage.takeOver')} chevron={false} onClick={() => { setMore(false); setTakeAsk(true); }} /> : null}
            {onEdit ? <NavRow title={t('room.set.stagesTitle')} onClick={() => { setMore(false); onEdit(); }} /> : null}
            {onGuide ? <NavRow title={t('room.info.guide')} onClick={() => { setMore(false); onGuide(); }} /> : null}
          </div>}
      </Sheet>
      <MoveSheet open={top && moving && !!to} to={to} title={moveText[0]} note={moveText.slice(1).join('\n')} confirm={t(isNext ? 'flow.line.advance' : 'presets.editor.change')} members={members} user={user}
        choices={isNext && canAct ? nextOwnerChoices({ room: stageRoom, members, user }, t) : []}
        onClose={() => setMoving(false)} onMove={async (nominee) => { const r = await onChange(to.id, isNext && canAct ? { nominee, open: left } : null); if (r?.open) setAgain(r.open); else if (r) setMoving(false); }} />
      {sheet.n && (sheet.id === 'new' || chosen) ? <TaskSheet key={`${sheet.id}:${sheet.n}`} open={top && sheet.open} roomId={stageRoom.id} task={chosen} meId={user.id} can={chosen ? canOf(chosen) : {}} who={chosen?.ownerId && chosen.ownerId !== user.id ? member(chosen.ownerId)?.name || '' : ''}
        mates={claims?.mates || []} members={members} stageName={nameOf(stage, t)} onAdd={addTask} onPatch={patchTask} onReload={onReload} onStart={start} onStop={stop} onWorkspace={onWorkspace} onJump={jump} toast={toast} onClose={() => setSheet((s) => ({ ...s, open: false }))} /> : null}
      <PeopleSheet open={top && peopleOpen} onClose={() => setPeopleOpen(false)} people={people} tasks={snap.tasks} members={members} />
      <ConfirmSheet open={top && takeAsk} onClose={() => setTakeAsk(false)} title={t('flow.panel.stage.takeConfirm', { stage: nameOf(stage, t) })} confirm={t('flow.panel.stage.takeOver')} danger={false} onConfirm={takeOver} />
      {/* 담당자: 한 사람을 고르고 [부탁하기]. 이어받을지는 스위치 하나 */}
      <Sheet open={top && picking} onClose={() => setPicking(false)} title={t('flow.assignment.whoTitle', { stage: nameOf(stage, t) })}>
        {view ? <div className="sf-people">{view.choices.map((m) => <Choice key={m.userId} name="stage-owner" lead={<Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} size="md" />} label={view.name(m.userId)}
          hint={[m.userId === user.id && t('flow.panel.me'), roleLabel(m.role, t)].filter(Boolean).join(' · ')} checked={who === m.userId} onChange={() => setWho(m.userId)} />)}</div> : null}
        <SheetFooter>
          {who && !assign.first ? <div className="sf-way"><Switch label={t('flow.assignment.carry')} checked={carry} onChange={setCarry} /></div> : null}
          <Busy className="btn primary lg wide" disabled={!who} onClick={settle('nominate', { targetId: who, carry })}>{t(who === user.id ? 'flow.assignment.takeIt' : 'mobile.stage.askIt')}</Busy>
        </SheetFooter>
      </Sheet>
    </>
  );
}

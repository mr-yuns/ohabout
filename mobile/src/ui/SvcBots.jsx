// 폰의 서비스 봇(D-38): 에이전트 탭의 '서비스 봇' 쪽(목록)과 봇 하나의 화면(대화·실행 기록·자동 실행).
// 일은 내 Mac 이 하고 폰은 보고·시키고·멈추고·승인해요(app/electron/remoteSvc.mjs). 만들기·연결·설정·지우기는 Mac 에서만 해요.
//   · 봇의 승인 요청은 에이전트 작업과 같은 카드(AiDock)로 입력칸 위에 모여요(끝까지 본 뒤 승인).
//   · 지시는 번호(askId)를 붙여 보내요: 답만 끊긴 것을 ↻ 로 다시 보내도 봇은 한 번만 일해요.
//   · Mac 이 꺼지면 마지막으로 받은 것을 그대로 읽을 수 있어요(Mac 줄·띠 하나로만 알려요).
import { SlimLine, TaskState } from './slimRow.jsx';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { clock, dayLabel, sameDay, shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { toWire } from '@app/lib/listInput.js';
import { useListInput } from '@app/lib/useListInput.js';
import { Markdown } from '@app/lib/markdown.jsx';
import { usePressGuard } from '@app/lib/pressGuard.js';
import { awayFromBottom } from '@app/lib/toBottom.js';
import { holdTop, stillPut } from './followGrowth.js';
import { keepPlace, markHeight } from './roomWindow.js';
import { glideEnd, glidesDown, stopped, toEnd, wantsOlder } from './setTop.js';
import { svcRunBlock, talkOrder } from '@app/lib/serviceBots.js';
import { SVC_ASK_MAX } from '@core/serviceBotInbox.mjs';
import { showUnseen } from '@core/askParts.mjs';
import { AiDock, DockProvider, useDock } from './AiSteps.jsx';
import { aiDraft } from './aiDraft.js';
import { REWATCH_MS, svcAsks } from './aiState.js';
import { modalOpen } from './backTargets.js';
import { MacBanner, MacSheet, useLiveNote, useMacs, useSeeing } from './AiParts.jsx';
import { useSlash } from './SlashPicks.jsx';
import { SaidText } from '@app/components/ComposerToken.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { readMacOnce } from './macRead.js';
import { writeArea } from './focusZoom.js';
import { Empty, ErrorState, FailRow, Header, Icon, LoadFail, LoadingLine, RetryButton, Section, Sheet, Skeleton, Spinner, composerMax, errorText, haptic, useAutoGrow, usePull } from './parts.jsx';
import SendState, { SendNote } from './SendState.jsx';
import { SvcFace, forgetSvcPhotos } from './SvcMessage.jsx';
import { HeadMenu, TabUsage } from './TabUsage.jsx';
import { LIVE, afterFail, answerLost, botGone, botRow, botWaitCount, lastRunId, mergeRuns, noteOf, nowAgain, pendingSends, runItem, sendFail, settle, statusText, todoRows, triggerRows } from './svcBots.js';
import { Fence } from './Fence.jsx';
import './composer.css';
import './tasks.css';
import './svcMessage.css'; // 결과 칩(.svc-chips)은 채널 카드와 같은 모양
import './svcBots.css';

/** 이 서버가 서비스 봇을 켰는지(꺼져 있으면 폰 어디에도 보이지 않아요) */
export const svcOn = (room) => room?.user?.features?.serviceBots === true;

// 다시 들어왔을 때 보던 것을 바로 그리고, Mac 이 꺼진 동안 읽을 수 있게 둬요. 로그인 차례·Mac 마다 따로
const lists = new Map(); // `${epoch}:${sid}` → { bots, at }
const opened = new Map(); // `${epoch}:${sid}:${봇}` → { bot, runs, more, active, triggers, at }
const going = new Set(); // 지금 보내는 중인 지시의 번호
/** 로그아웃: 앞 계정의 봇·대화·사진을 메모리에 남기지 않아요 */
export function forgetSvcBots() { lists.clear(); opened.clear(); going.clear(); forgetSvcPhotos(); }
const keyOf = (room, sid) => `${room.epoch ?? 0}:${sid}`;
const newest = (map, room, tail = '') => [...map].filter(([k]) => k.startsWith(`${room.epoch ?? 0}:`) && k.endsWith(tail)).sort((a, b) => b[1].at - a[1].at)[0]?.[1] || null;
const isOld = (e) => e?.code === 'bad_op';

// ---------- 목록

/** 봇 목록 자료. active: 이 쪽을 보고 있는지(볼 때만 받아요) */
export function useSvcList({ room, mac, offline, gen, active }) {
  const { remote } = room;
  const sid = mac?.sid || '';
  const key = keyOf(room, sid);
  const [bots, setBots] = useState(() => lists.get(key)?.bots || null);
  const [problem, setProblem] = useState(null);
  const [loading, setLoading] = useState(false);
  const turn = useRef(0);
  const put = useCallback((next) => { lists.set(key, { bots: next, at: Date.now() }); setBots(next); }, [key]);
  const load = useCallback(async (strict = false) => {
    if (!remote.mac?.sid || remote.mac.sid !== sid) { if (strict) throw Object.assign(new Error('offline'), { code: 'offline' }); return; }
    const n = ++turn.current;
    setLoading(true);
    try {
      const next = await readMacOnce(remote, 'svcBots.list', () => remote.svcBots.list());
      if (n === turn.current) { put(next); setProblem(null); }
    } catch (e) {
      if (n === turn.current) setProblem(e);
      if (strict) throw e;
    } finally { if (n === turn.current) setLoading(false); }
  }, [remote, sid, put]);
  useEffect(() => { setBots(lists.get(key)?.bots || null); setProblem(null); setLoading(false); return () => { turn.current++; }; }, [key]);
  useEffect(() => { if (active && !offline) void load(); }, [active, offline, load, gen]);
  useEffect(() => {
    if (!active || offline) return undefined;
    const again = () => { void load(); };
    const onSvc = ({ active: runs = [], changed } = {}) => {
      const now = lists.get(key)?.bots;
      if (now) put(now.map((b) => ({ ...b, active: runs.filter((a) => a.botId === b.id) })));
      if (changed) again();
    };
    room.on('foreground', again);
    remote.on('svcBots', onSvc);
    const timer = setInterval(again, REWATCH_MS); // Mac 은 화면을 연 폰에만, 30분 동안 알려 줘요
    return () => { room.off('foreground', again); remote.off('svcBots', onSvc); clearInterval(timer); };
  }, [room, remote, active, offline, load, key, put]);
  // Mac 이 꺼졌는데 이 로그인에서 받아 둔 목록이 없으면 이름과 켜짐·멈춤만 방 서버에서(마지막 일은 Mac 만 알아요)
  const kept = offline ? newest(lists, room)?.bots || null : null;
  const [plain, setPlain] = useState(null);
  useEffect(() => {
    if (!active || !offline || kept) return undefined;
    let alive = true;
    room.api('GET', '/api/svc-bots').then((r) => {
      if (alive) setPlain((r?.bots || []).map((b) => ({ id: b.id, name: b.name, photoV: b.photoV || 0, state: b.state === 'paused' ? 'paused' : 'on', places: (b.places || []).length, active: [], live: [], last: null, next: null })));
    }, () => {});
    return () => { alive = false; };
  }, [room, active, offline, !kept]); // eslint-disable-line react-hooks/exhaustive-deps
  return { bots: offline ? kept || plain : bots, problem: offline ? null : problem, loading, load };
}

/** 서비스 봇 탭의 숫자를 세어 알려요(화면 없음). 목록을 열지 않아도 줄에 보일 것과 같은 수예요 */
export function BotWaits({ room, asks, onCount }) {
  const { mac, off, gen } = useMacs(room.remote);
  const offline = !mac || off;
  const { bots } = useSvcList({ room, mac, offline, gen, active: true });
  const n = offline ? 0 : botWaitCount(bots, svcAsks(asks));
  useEffect(() => onCount(n), [n, onCount]);
  useEffect(() => () => onCount(0), [onCount]);
  return null;
}

export function BotRow({ bot, asks, still, onOpen, now }) {
  const { t } = useT();
  const { line, at, tail } = botRow(bot, { asks, still, now });
  const when = shortWhen(at);
  return (
    <li><SlimLine name={bot.name || t('mobile.svc.botFallback')} mark={<SvcFace bot={bot} size={40} bolt={false} />} when={when} sub={line || ''} note={tail && ['wait', 'failed', 'paused'].includes(tail.kind) ? tail : null}
      tail={tail?.kind === 'busy' ? <><Spinner small accent />{tail.text || null}</> : tail?.kind === 'wait' ? <TaskState kind="wait" /> : null} aria-label={[bot.name, line, when, tail?.label || tail?.text].filter(Boolean).join(', ')} onClick={() => { haptic('tap'); onOpen(bot); }} /></li>
  );
}

/** 에이전트 탭의 '서비스 봇' 쪽 내용(스크롤 안). list: useSvcList 의 값 */
export function SvcList({ list, offline, asks, onOpen }) {
  const { t } = useT();
  const { bots, problem, loading } = list;
  const now = Date.now();
  if (problem && isOld(problem)) return <p className="sec-empty" role="status">{t('mobile.mac.needsUpdate')}</p>;
  if (problem && (!bots || botGone(problem))) return <ErrorState error={problem} onRetry={() => list.load()} />;
  if (!bots) return offline || !loading ? null : <Skeleton rows={4} kind="agents" />;
  if (!bots.length) return <Empty icon="ServiceBot" title={t('bots.list.emptyTitle')}>{t('mobile.svcBots.makeOnMac')}</Empty>;
  return (
    <div className={offline ? 'task-offline' : ''}>
      <section className="task-group svc-group" aria-label={t('nav.lists.svcbot')}><ul>{bots.map((b) => <BotRow key={b.id} bot={b} asks={offline ? [] : svcAsks(asks, b.id)} still={offline} onOpen={onOpen} now={now} />)}</ul></section>
    </div>
  );
}

// ---------- 봇 화면

/** 긴 결과: 앞부분만 보이고 펼쳐요 */
function Answer({ text, fold, cut, me }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const shut = fold && !all;
  return (
    <>
      <div className={shut ? 'svcb-fold' : undefined}><Markdown text={text} names={[]} me={me?.name} /></div>
      {fold ? <button type="button" className="pm-more" aria-expanded={all} onClick={() => { haptic('select'); setAll(!all); }}>{t(all ? 'chat.msg.collapse' : 'mobile.svcBots.more')}<Icon.Chevron open={all} size={12} /></button> : null}
      {cut && !shut ? <p className="ai-tag-line">{t('bots.runs.cutElsewhere', { n: cut })}</p> : null}
    </>
  );
}

function RunRow({ x, me, ai = '', onAsk = null }) {
  const { t } = useT();
  const Glyph = Icon[x.icon] || Icon.Clock;
  const when = x.endedAt ? [clock(x.endedAt), x.took].filter(Boolean).join(' · ') : '';
  const said = x.cause || x.manual || x.live || x.bad || x.gone || x.text || x.out.note || x.out.chips.length || x.notes.length;
  return (
    <>
      {x.mine ? <div className="ai-row me"><div className="ai-mine"><time className="ai-when">{clock(x.at)}</time><div className="ai-bubble selectable"><span className="ai-bubble-text"><SaidText text={x.mine} ai={ai} /></span></div></div></div> : null}
      {said ? <div className="ai-row ai">
        <div className="ai-card">
          {x.cause ? <p className="svcb-cause"><Glyph size={13} /><span>{x.cause}</span></p> : x.manual ? <p className="svcb-cause"><Icon.Play size={13} /><span>{t('bots.svcChat.runNow', { time: clock(x.at) })}</span></p> : null}
          {x.live ? <p className={`svcb-live ${x.live.kind}`} role="status">{x.live.kind === 'busy' ? <Spinner small accent /> : x.live.kind === 'wait' ? <Icon.Shield size={14} /> : <Icon.Clock size={14} />}<span>{x.live.text}</span>{onAsk ? <button type="button" className="btn sm text" onClick={onAsk}>{t('ai.permit.view')}</button> : null}</p> : null}
          {x.bad ? <p className="ai-err selectable"><Icon.Info size={16} /><span>{x.bad.text}{x.bad.why ? <small className="svcb-why">{t('bots.homeTab.why', { why: x.bad.why })}</small> : null}</span></p> : null}
          {x.gone ? <p className="ai-stop-line">{x.gone}</p> : null}
          {x.text ? <Answer text={x.text} fold={x.fold} cut={x.cut} me={me} /> : null}
          {x.out.note ? <p className="ai-tag-line svcb-out selectable">{x.out.note}</p> : null}
          {x.out.chips.length ? <div className="svc-chips">{x.out.chips.map((c) => (c.url ? <a key={c.label} className="svc-chip acc" href={c.url} target="_blank" rel="noreferrer">{c.label}</a> : <span key={c.label} className="svc-chip">{c.label}</span>))}</div> : null}
          {x.notes.map((n) => <p key={n} className="ai-tag-line">{n}</p>)}
          {when && !x.live ? <span className="ai-meta svcb-when">{when}</span> : null}
        </div>
      </div> : null}
    </>
  );
}

function Triggers({ open, onClose, rows }) {
  const { t } = useT();
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.section.triggers')}>
      {rows.length ? (
        <Section>
          {rows.map((x) => (
            <div key={x.id} className={`svcb-auto${x.off ? ' off' : ''}`}>
              <b>{x.title}</b>
              <span>{x.job}</span>
              {x.when ? <span className="svcb-auto-when">{x.when}</span> : null}
            </div>
          ))}
        </Section>
      ) : <p className="sec-empty">{t('bots.autos.empty')}</p>}
    </Sheet>
  );
}

/** 바깥에서 온 부탁·하지 못한 일·바뀐 기억: Mac 봇 홈의 "확인할 것"과 같은 줄. onAct(줄, 단추) */
function TodoRow({ x, busy, onAct }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const Glyph = Icon[x.icon] || Icon.Plug;
  const long = x.more.length > 1 || (x.more[0] || '').trim() !== (x.said || '').trim();
  const left = x.diff ? x.diff.added + x.diff.removed - x.diff.lines.length : 0;
  return (
    <div className="svcb-todo">
      <p className="svcb-cause"><Glyph size={13} /><span>{x.title}</span>{x.at ? <time>{x.at}</time> : null}</p>
      {open ? <div className="svcb-said open selectable">{x.more.map((s, i) => <p key={i}>{s}</p>)}</div> : x.said ? <p className="svcb-said">{x.said}</p> : null}
      {x.diff ? (
        <div className="svcb-diff" role="list" aria-label={t('bots.svcAuto.diffAria')}>
          {x.diff.lines.map((l, i) => <div key={i} role="listitem" className={l.t === '+' ? 'add' : 'del'}><span aria-hidden="true">{l.t === '+' ? '+' : '−'}</span>{showUnseen(l.s)}</div>)}
          {left > 0 ? <small>{t('bots.svcAuto.diffMore', { n: left })}</small> : null}
        </div>
      ) : null}
      {x.notes.map((n) => <span key={n} className="svcb-auto-when">{n}</span>)}
      {x.more.length && long ? <button type="button" className="pm-more" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>{t(open ? 'chat.msg.collapse' : 'home.board.viewAll')}<Icon.Chevron open={open} size={12} /></button> : null}
      <div className="svcb-acts">
        {x.url ? <a className="link-btn" href={x.url} target="_blank" rel="noreferrer">{t('bots.ext.openOriginal')}</a> : null}
        <span className="grow" />
        {x.acts.map((a) => {
          const mine = busy === `${x.key}:${a.id}`;
          return a.again ? <RetryButton key={a.id} className="btn sm primary" disabled={!!busy && !mine} onClick={() => onAct(x, a.id)}>{t('home.svc.resend')}</RetryButton>
            : <button key={a.id} type="button" className={`btn sm${a.primary ? ' primary' : ''}`} disabled={!!busy} onClick={() => { haptic('tap'); void onAct(x, a.id); }}>{mine ? <Spinner small /> : a.label}</button>;
        })}
      </div>
    </div>
  );
}
function Todo({ open, onClose, rows, onAct }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const { bind } = usePressGuard(rows.map((x) => `${x.key}:${x.ask?.mark || x.mark || ''}`)); // 답한 줄이 빠지면 아래 줄이 그 자리로 올라와요
  const act = async (x, id) => { setBusy(`${x.key}:${id}`); try { await onAct(x, id); } finally { setBusy(''); } };
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.homeTab.today')}>
      <Section guard={bind}>{rows.map((x) => <TodoRow key={x.key} x={x} busy={busy} onAct={act} />)}</Section>
    </Sheet>
  );
}

/** 글만 보내는 입력칸(에이전트 작업의 입력칸과 같은 모양). 도는 중에 칸이 비어 있으면 보내기 자리가 멈추기 */
function BotComposer({ remote, botId, ai, draft, name, disabled, busy, onSend, onStop, toast }) {
  const { t } = useT();
  const { text } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const [stopping, setStopping] = useState(false);
  const input = useRef(null);
  const listRef = useListInput();
  const setInput = useCallback((el) => { input.current = el; listRef(el); }, [listRef]);
  useAutoGrow(input, text, composerMax);
  // "/" 목록: 그 봇의 실행이 실제로 쓰는 스킬·내 MCP 만(Mac 이 그것만 줘요, electron/serviceBots/slashItems.mjs)
  const slash = useSlash({ remote, ai, place: disabled || !ai ? null : { botId }, text, setText: (v) => draft.set('text', v), input });
  const over = toWire(text).trim().length > SVC_ASK_MAX;
  const typed = !!text.trim();
  const ready = !disabled && typed && !over;
  const submit = () => { if (!ready) return; haptic('tap'); const body = toWire(text).trim(); draft.set('text', ''); onSend(body); };
  const stop = async () => { haptic('tap'); setStopping(true); try { await onStop(); } catch (e) { toast(errorText(e), 'bad'); } finally { setStopping(false); } };
  const hint = t('mobile.aiHome.askPh', { name });
  return (
    <div className={`composer ai-composer${disabled ? ' off' : ''}`}>
      {slash.list}
      <div className="composer-card line" {...writeArea}>
        <div className={`composer-text ${slash.className}`}>{slash.layer}
          <textarea ref={setInput} className="composer-input" rows={1} disabled={disabled} placeholder={hint} aria-label={hint} enterKeyHint="enter" onChange={(e) => slash.change(e.target)} {...slash.field} />
        </div>
        <div className="composer-tools">
          <span className="grow" />
          <span className="ai-composer-end">
            {busy ? <button type="button" className={`composer-send stop${typed ? ' side' : ''}`} disabled={disabled || stopping} onClick={stop} aria-label={t('ai.chat.stop')}>{stopping ? <Spinner small /> : <span className="stop-square" aria-hidden="true" />}</button> : null}
            {busy && !typed ? null : <button type="button" className={`composer-send${ready ? ' ready' : ''}`} disabled={!ready} onMouseDown={(e) => e.preventDefault()} onClick={submit} aria-label={t('composer.send')}><Icon.Up size={17} sw={2.4} /></button>}
          </span>
        </div>
      </div>
      {over ? <p className="inline-error">{t('mobile.aiParts.tooLong', { n: SVC_ASK_MAX })}</p> : null}
    </div>
  );
}

const NONE = [];
const SEND_ASK_MS = 400; // 화면이 자리 잡은 뒤에 물어요
// 알림으로 연 화면을 알림에 맞춰 저절로 바꾸는 시간: 내 Mac 목록이 온 때부터(꺼진 앱이 켜지거나 다시 붙는 동안은 세지 않음). 그 뒤에는 Mac 이 켜져도 보던 화면 그대로예요
const LEAD_MS = 10e3;
const LEAD_END_MS = 60e3; // 목록이 끝내 늦어도 연 지 이만큼 지나면 그만둬요
// from: 폰 알림을 눌러 열었음 { runId, mac, autos }(ui/pushRoute.js)
export function SvcBotChat({ room, botId, name = '', from = null, active, me, rooms = NONE, toast, onBack }) {
  const { t } = useT();
  const { remote } = room;
  const { macs, mac, live, asking, off, gen } = useMacs(remote);
  const [macOpen, setMacOpen] = useState(false);
  const offline = !mac || off;
  const sid = mac?.sid || '';
  const key = `${keyOf(room, sid)}:${botId}`;
  const [got, setGot] = useState(() => opened.get(key) || null);
  const [problem, setProblem] = useState(null);
  const [consent, setConsent] = useState(NONE); // 자동 실행의 보내기 허용 가운데 물을 것(방금 받은 답만 믿고, 받아 둔 옛 답으로는 묻지 않아요)
  useSeeing(room, active && live && !off && got && !problem ? sid : '', { botId });
  const data = offline ? got || newest(opened, room, `:${botId}`) : got;
  const bot = data?.bot || newest(lists, room)?.bots.find((b) => b.id === botId) || null;
  const runs = data?.runs || NONE;
  const act = offline ? NONE : data?.active || NONE;
  const triggers = data?.triggers || NONE;
  const title = bot?.name || name || t('bots.serviceBot');

  const led = useRef(from ? { mac: from.mac || '', runId: from.runId || 0, autos: !!from.autos, picks: remote.picks, until: 0, end: Date.now() + LEAD_END_MS } : null); // 알림에 맞춰 할 일(아래 "알림을 눌러 열었으면")
  const turn = useRef(0);
  const put = useCallback((next) => { opened.set(key, { ...next, at: Date.now() }); setGot(opened.get(key)); }, [key]);
  const draft = useMemo(() => aiDraft(room, me?.id, `svc:${botId}`), [room, me?.id, botId]); // 쓰던 글과 보내지 못한 글(note.svc)은 화면을 나가도, 앱을 껐다 켜도 남아요
  const { note } = useSyncExternalStore(draft.subscribe, draft.snapshot, draft.snapshot);
  const sends = note?.svc || NONE;
  const setNote = useCallback((fn) => draft.set('note', (now) => noteOf({ ...now, ...fn(now || {}) })), [draft]);
  const setSends = useCallback((fn) => setNote((now) => ({ svc: fn(now.svc || NONE) })), [setNote]);

  const load = useCallback(async (strict = false) => {
    if (!remote.mac?.sid || remote.mac.sid !== sid) { if (strict) throw Object.assign(new Error('offline'), { code: 'offline' }); return; }
    const n = ++turn.current;
    try {
      const { consent: need, ...next } = await readMacOnce(remote, `svcBots.open:${botId}`, () => remote.svcBots.open(botId));
      if (n !== turn.current) return;
      setConsent(need?.length ? need : NONE);
      const was = opened.get(key);
      const fresh = mergeRuns(next.runs);
      // 앞서 더 받아 둔 옛 실행은 이번 쪽과 이어질 때만 함께 둬요(사이가 비면 빠진 실행이 없는 것처럼 보여요)
      const joined = was && fresh.length && was.runs.some((r) => r.id >= fresh[0].id) ? was.runs.filter((r) => r.id < fresh[0].id) : NONE;
      put({ ...next, runs: mergeRuns(joined, fresh), more: joined.length ? was.more : next.more });
      draft.set('note', (now) => settle(now, fresh, next.active));
      setProblem(null);
    } catch (e) {
      if (n === turn.current) {
        if (botGone(e)) { for (const k of [...opened.keys()]) if (k.startsWith(`${room.epoch ?? 0}:`) && k.endsWith(`:${botId}`)) opened.delete(k); setGot(null); }
        setProblem(e);
      }
      if (strict) throw e;
    }
  }, [room, remote, sid, key, botId, put, draft]);
  useEffect(() => { setGot(opened.get(key) || null); setProblem(null); return () => { turn.current++; }; }, [key]);
  useEffect(() => { if (active && !offline) void load(); }, [active, offline, load, gen]);
  useEffect(() => {
    if (!active || offline) return undefined;
    const again = () => { void load(); };
    const onSvc = ({ active: all = [], changed } = {}) => {
      const now = opened.get(key);
      if (now) put({ ...now, active: all.filter((a) => a.botId === botId) });
      if (changed) again();
    };
    room.on('foreground', again);
    remote.on('svcBots', onSvc);
    const timer = setInterval(again, REWATCH_MS);
    return () => { room.off('foreground', again); remote.off('svcBots', onSvc); clearInterval(timer); };
  }, [room, remote, active, offline, load, key, botId, put]);

  // 켜져 있지만 보내기를 정한 적 없는 자동 실행: 봇에게 시킬 때와 같은 창으로 물어요. 답하지 않고 닫으면 이 봇을 다시 열 때 물어요
  const askedSend = useRef(new Set()); // `플랫폼/채널`
  const sendAsk = useRef(null); // 지금 떠 있는 물음 { key, stop }
  useEffect(() => { // 묻는 사이 까닭이 없어지면(다른 기기에서 정함·봇의 AI 나 채널을 바꿈) 떠 있는 물음도 거둬요
    if (sendAsk.current && !consent.some((g) => `${g.provider}/${g.roomId}` === sendAsk.current.key)) sendAsk.current.stop.abort();
  }, [consent]);
  const askSend = async ({ botIds, ...grant }) => {
    if (sendAsk.current) return;
    const key = `${grant.provider}/${grant.roomId}`;
    const { epoch } = room;
    askedSend.current.add(key);
    const stop = new AbortController();
    sendAsk.current = { key, stop };
    let failed = null;
    const ok = await room.requestAiConsent?.([grant], { continueGame: true, sudden: true, signal: stop.signal, onFail: (e) => { failed = e; } }); // null: 답하지 않고 닫음 · undefined: 다른 것을 묻는 중
    sendAsk.current = null;
    if (room.epoch !== epoch) return;
    try {
      if (failed) throw failed;
      if (ok === undefined || (ok === null && stop.signal.aborted)) askedSend.current.delete(key);
      else if (ok === false && (await remote.svcBots.noSend(botId, grant))?.allowed) toast(t('mobile.svcBots.sentElsewhere'), 'info'); // 그사이 다른 기기에서 허용함: 지금 상태를 다시 읽어 보여요
      if (typeof ok === 'boolean') await load();
    } catch (e) { askedSend.current.delete(key); toast(errorText(e), 'bad'); }
  };
  useEffect(() => {
    const grant = consent.find((g) => !askedSend.current.has(`${g.provider}/${g.roomId}`));
    if (!grant || !active || offline) return undefined;
    const timer = setInterval(() => {
      if (modalOpen(document) || document.activeElement?.tagName === 'TEXTAREA') return; // 다른 창이 열려 있거나 쓰는 중이면 기다려요
      clearInterval(timer);
      void askSend(grant);
    }, SEND_ASK_MS);
    return () => clearInterval(timer);
  }, [consent, active, offline]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- 보내기·멈추기·[지금 하기]
  const mine = () => { led.current = null; }; // 이 화면에서 사람이 할 일을 시작했어요: 알림에 맞춰 저절로 바꾸지 않아요
  const deliver = async (x) => {
    mine();
    going.add(x.askId);
    setSends((list) => [...list.filter((y) => y.askId !== x.askId), { askId: x.askId, text: x.text, at: x.at, after: x.after }]);
    near.current = true;
    try {
      const r = await remote.svcBots.ask(botId, x.text, x.askId);
      setSends((list) => list.map((y) => (y.askId === x.askId ? { ...y, ...(r.runId ? { runId: r.runId } : { known: true }) } : y)));
      void load();
    } catch (e) {
      if (afterFail(e) === 'back') { // 동의 창에서 취소: 실패가 아니니 글을 입력칸에 되돌려요
        setSends((list) => list.filter((y) => y.askId !== x.askId));
        draft.set('text', (now) => (now.trim() ? `${x.text}\n\n${now}` : x.text));
        return;
      }
      haptic('bad');
      setSends((list) => list.map((y) => (y.askId === x.askId ? { ...y, failed: sendFail(e, errorText(e)), code: e?.code || '' } : y)));
      if (answerLost(e) || e?.code === 'no_platform') void load(); // 갔는데 답만 끊겼으면 실행 목록에 있어요(keepSends 가 말풍선을 거둠)
    } finally { going.delete(x.askId); }
  };
  const send = (text) => deliver({ askId: remote.svcBots.newId(), text, at: new Date().toISOString(), after: lastRunId(opened.get(key)?.runs, sends) });
  const runNow = async () => {
    mine();
    // 답만 끊긴 [지금 하기]는 같은 번호로 다시: 화면을 나갔다 와도 두 번 돌지 않아요
    const now = nowAgain(draft.state.note?.now) || { askId: remote.svcBots.newId(), at: Date.now(), after: lastRunId(opened.get(key)?.runs, sends) };
    setNote(() => ({ now }));
    near.current = true;
    const done = () => setNote((note) => (note.now?.askId === now.askId ? { now: undefined } : {})); // 늦게 온 답이 그사이 새로 누른 번호를 지우지 않게
    try { await remote.svcBots.runNow(botId, now.askId); done(); void load(); } catch (e) {
      if (answerLost(e)) void load(); else done();
      if (e?.code !== 'consent_declined') { haptic('bad'); toast(sendFail(e, errorText(e)), 'bad'); }
    }
  };
  const stop = async () => { mine(); if (act[0] && !await remote.svcBots.cancel(botId, act[0].runId)) await load(); };

  // ---- 그릴 것
  const approvals = useContext(ApprovalContext);
  const scope = useMemo(() => ({ kind: 'svc', botId }), [botId]);
  const dock = useDock(approvals, scope, NONE);
  // 알림을 눌러 열었으면 한 번씩: 확인을 들고 있는 Mac 으로 잠깐 바꾸고(화면을 나가면 되돌림, MobileApp.jsx), 알린 그 확인을 앞에 두고, 멈춘 되풀이면 자동 실행을 펴요.
  // 시간이 지났거나, 사람이 Mac 을 직접 고르거나 다른 화면을 열거나 이 화면에서 일을 시작했으면(mine) 더는 저절로 바꾸지 않아요. 올려 읽거나 빈 곳을 만진 것은 세지 않아요.
  // 시트가 열려 있는 동안에는 그 아래를 바꾸지 않고, 닫히면 다시 봐요(시트의 열림은 시트를 연 부품만 알아서 이 화면이 다시 그려지지 않음)
  const [, look] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const go = led.current;
    if (!go) return undefined;
    const now = Date.now();
    go.until = room.connected && macs.length ? go.until || now + LEAD_MS : 0;
    if (!active || remote.picks !== go.picks || now > go.end || (go.until && now > go.until)) { led.current = null; return undefined; }
    if (modalOpen(document)) {
      const shut = setInterval(() => { if (!modalOpen(document)) look(); }, 200);
      return () => clearInterval(shut);
    }
    const to = go.mac && (remote.sameMac?.(go.mac) || go.mac);
    if (to && macs.some((m) => m.sid === to && m.online)) {
      go.mac = '';
      if (sid !== to) remote.pickMac(to, { keep: false });
    }
    if (go.runId && dock.list.length) {
      const d = dock.list.find((x) => x.req.svcBot?.runId === go.runId);
      go.runId = 0;
      if (d) dock.setId(d.id);
    }
    if (go.autos && !offline && data) { go.autos = false; setShowAutos(true); }
    return undefined;
  });
  // 이 봇의 화면을 보고 있으면 알림 센터에 남은 이 봇의 알림을 지워요(들어올 때·앱이 앞에 올 때·확인이 늘거나 줄 때)
  useEffect(() => {
    if (!active) return undefined;
    const clear = () => { if (!room.backgrounded) room.badge?.clearBot?.(botId); };
    clear();
    room.on('foreground', clear);
    return () => room.off('foreground', clear);
  }, [room, active, botId, dock.list.length]);
  const asked = useMemo(() => Object.fromEntries(sends.filter((x) => x.runId).map((x) => [x.runId, x.text])), [sends]);
  const roomTitle = useCallback((id) => rooms.find((r) => r.id === id)?.title || '', [rooms]);
  const carded = useMemo(() => new Set(svcAsks(approvals.list, botId).map((a) => a.svcBot.runId)), [approvals.list, botId]);
  const talk = useMemo(() => talkOrder(runs), [runs]);
  const items = useMemo(() => talk.map((r, i) => runItem(r, {
    bot: { ...bot, thisMac: bot?.thisMac }, active: act, triggers, asked, roomTitle, latest: i === talk.length - 1, carded: carded.has(r.id), autoAsks: consent,
    ahead: runs.some((y) => y.id < r.id && ['running', 'needs_owner'].includes(y.state)),
  })).filter((x) => !offline || !x.live), [talk, runs, bot, act, triggers, asked, roomTitle, offline, carded, consent]);
  const waiting = pendingSends(sends, runs, going);
  const autos = triggerRows(triggers, title);
  const [showAutos, setShowAutos] = useState(false);
  const todo = useMemo(() => (offline ? NONE : todoRows(data?.todo, { botName: bot?.name || '', roomTitle, answers: data?.todo?.answers !== false })), [data?.todo, bot?.name, roomTitle, offline]);
  const [showTodo, setShowTodo] = useState(false);
  useEffect(() => { if (!todo.length) setShowTodo(false); }, [todo.length]);
  const answerTodo = async (x, id) => {
    mine();
    try {
      if (x.kind === 'ext') await remote.svcBots.extAct(x.key, id, x.ask.mark);
      else if (x.kind === 'missed') await remote.svcBots.retry(botId, x.key);
      else await remote.svcBots.memoryOk(botId, x.mark);
    } catch (e) { if (e?.code !== 'consent_declined') { haptic('bad'); toast(errorText(e), 'bad'); } }
    await load(); // 그사이 다른 기기에서 답했거나 바뀌었으면 지금 모습으로
  };
  const blocked = bot ? svcRunBlock({ thisMac: bot.thisMac, hostDevice: bot.hasHost }) : '';
  const old = isOld(problem);
  const gone = botGone(problem);
  const lastEnd = talk.findLast((r) => !LIVE.includes(r.state));
  const liveNote = useLiveNote(key, act.length > 0, !data || offline, lastEnd ? { id: lastEnd.id, type: lastEnd.state === 'done' ? 'ai' : 'error', stopped: lastEnd.state === 'cancelled', text: items.find((x) => x.id === lastEnd.id)?.text || '' } : null);

  // ---- 스크롤: 맨 아래를 보고 있으면 따라가고, 위로 올려 읽는 동안에는 그대로
  const scroller = useRef(null);
  const near = useRef(true);
  const keepFrom = useRef(null);
  const [away, setAway] = useState(false);
  const [older, setOlder] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (keepFrom.current !== null) { keepPlace(el, keepFrom.current); keepFrom.current = null; return; }
    if (near.current) toEnd(el);
  }, [items, sends, dock.current?.id]);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const ro = new ResizeObserver(() => { holdTop(el); if (near.current) toEnd(el); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const loadOlder = async () => {
    if (older || offline || !data?.more || !runs.length) return;
    setOlder(true);
    const el = scroller.current;
    try {
      const page = await remote.svcBots.open(botId, runs[0].id);
      await stopped(el);
      const now = opened.get(key);
      if (!now) return;
      keepFrom.current = el && markHeight(el);
      put({ ...now, runs: mergeRuns(page.runs, now.runs), more: page.more });
      draft.set('note', (x) => settle(x, page.runs));
    } catch (e) { toast(errorText(e), 'bad'); } finally { setOlder(false); }
  };
  const onScroll = (e) => {
    const el = e.currentTarget;
    if (!stillPut(el)) near.current = glidesDown(el) || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAway(awayFromBottom(el));
    if (wantsOlder(el)) void loadOlder();
  };
  const toBottom = () => { haptic('tap'); near.current = true; if (scroller.current) glideEnd(scroller.current); };
  const pull = usePull(() => Promise.all([load(true), approvals.refresh?.()]), { edge: 'bottom' });

  let day = null;
  return (
    <DockProvider value={dock.ctx}>
      <div className="screen ai-screen svcb-screen">
        <Header title={title} sub={offline || !data ? '' : statusText({ ...data.bot, asks: todo.filter((x) => x.kind !== 'missed' && x.ask?.state !== 'expired').length, active: act, live: runs.filter((r) => LIVE.includes(r.state)), last: runs.at(-1) || null }, dock.list)} onBack={onBack} right={<>
          <TabUsage room={room} active={active} />
          <HeadMenu title={title} items={[
            { id: 'now', icon: 'Play', label: 'bots.action.runNow', disabled: offline || !data || !!blocked, hint: blocked ? 'bots.action.needMac' : '', run: () => { void runNow(); } },
            macs.length > 1 ? { id: 'mac', icon: 'Laptop', label: 'mobile.aiParts.sendMac', run: () => setMacOpen(true) } : null,
            { id: 'autos', icon: 'Clock', label: 'bots.section.triggers', disabled: !data, run: () => setShowAutos(true) },
          ]} />
        </>} />
        <Triggers open={showAutos} onClose={() => setShowAutos(false)} rows={autos} />
        <MacSheet open={macOpen} remote={remote} macs={macs} onClose={() => setMacOpen(false)} />
        <MacBanner remote={remote} macs={macs} mac={mac} off={off} />
        <Todo open={showTodo} onClose={() => setShowTodo(false)} rows={todo} onAct={answerTodo} />
        {todo.length ? (
          <button type="button" className="ap-strip" onClick={() => { haptic('tap'); setShowTodo(true); }}>
            <span className="ap-strip-icon" aria-hidden="true"><Icon.Shield size={16} /></span>
            <span className="ap-strip-text"><b>{t('mobile.svcBots.todo', { n: todo.length })}</b></span>
            <span className="ap-strip-go">{t('ai.permit.view')}</span>
          </button>
        ) : null}
        <div className="msg-area">
          <p className="sr-only" aria-live="polite">{liveNote}</p>
          <div className="scroll messages ai-thread" ref={scroller} onScroll={onScroll} {...pull.bind}>
            {!data && !problem && (!offline || asking) ? <Skeleton rows={4} kind="thread" /> : null}
            {data?.more && !offline ? <div className="older" aria-live="polite"><LoadingLine active={older} text={t('mobile.aiParts.older')} idle={<button type="button" className="link-btn" onClick={loadOlder}>{t('mobile.aiParts.olderIdle')}</button>} /></div> : null}
            {old || gone ? <p className="sec-empty" role="status">{old ? t('mobile.mac.needsUpdate') : errorText(problem)}</p> : problem && !data ? <LoadFail className="whole" text={errorText(problem)} onRetry={() => load()} /> : null}
            {data && !items.length && !waiting.length && !offline ? <div className="ai-intro svcb-intro"><SvcFace bot={bot} size={48} bolt={false} /><p>{t('bots.svcChat.intro')}</p></div> : null}
            {items.map((x) => {
              const newDay = x.at && (!day || (new Date(x.at) > new Date(day) && !sameDay(day, x.at))); // 오래 걸린 일이 아래로 와도 날짜가 거꾸로 가지 않게
              if (newDay) day = x.at;
              return <React.Fragment key={x.id}>{newDay ? <div className="day" role="separator"><span>{dayLabel(x.at)}</span></div> : null}<Fence where="svc-run" id={x.id}><RunRow x={x} me={me} ai={bot?.platform} onAsk={x.need ? () => { haptic('tap'); void askSend(x.need); } : null} /></Fence></React.Fragment>;
            })}
            {waiting.map((x) => (
              <div key={x.askId} className={`ai-row me${x.state === 'failed' ? ' failed' : ''}`}>
                <div className="ai-mine">
                  {x.state === 'sent' ? <time className="ai-when">{clock(x.at)}</time> : <SendState failed={x.state === 'failed'} blocked={offline || gone} onRetry={x.code === 'no_platform' && !bot?.platform ? null : () => { void deliver(x); }} onDiscard={() => setSends((list) => list.filter((y) => y.askId !== x.askId))} />}
                  <div className="ai-bubble selectable"><span className="ai-bubble-text"><SaidText text={x.text} ai={bot?.platform} /></span></div>
                </div>
                {x.state === 'failed' && !(x.code === 'no_platform' && bot?.platform) ? <SendNote code={x.code} error={x.failed} /> : null}
              </div>
            ))}
            {problem && data && !old && !offline ? <FailRow beside text={errorText(problem)} onRetry={() => load()} /> : null}
            {pull.indicator}
          </div>
          {away ? <button type="button" className="to-bottom" onClick={toBottom} aria-label={t('mobile.room.toBottom')}><Icon.Down size={18} /></button> : null}
        </div>
        <AiDock dock={dock} approvals={approvals} />
        <BotComposer draft={draft} name={title} disabled={offline || old || gone || !data} busy={act.length > 0} onSend={send} onStop={stop} toast={toast} remote={remote} botId={botId} ai={bot?.platform || ''} />
      </div>
    </DockProvider>
  );
}

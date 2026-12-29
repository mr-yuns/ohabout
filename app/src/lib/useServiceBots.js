// 서비스 봇 화면·막대 배지·알림 "내 확인 필요"가 함께 쓰는 자료(서비스 봇 설계안 7.1·7.2·7.7).
// 봇 목록·트리거·최근 실행은 서버에서(잠긴 설정·요약은 메인 프로세스가 풀어 줌, electron/serviceBots/ipc.mjs),
// 이 Mac 에서 도는 실행(active)·확인 필요(asks)·실행기 안내(notice)는 실행기 이벤트로 받아요.
// 실시간: svc.changed(봇이 바뀜) → 그 봇 다시 읽기, svc.run(실행 상태) → 그 봇의 실행 줄 고치기, 방 이벤트 svc.placed → 그 방에 둔 내 봇 다시 읽기.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { failure } from './failure.js';

const RUNS_LIMIT = 50;
/** 읽지 못했을 때 저절로 다시 읽는 간격(ms). 끝 값을 되풀이해요. */
export const RETRY_AFTER = [3000, 8000, 20000, 60000];
const room = () => window.room;

export default function useServiceBots(user, serverUrl, sessionGen, onNotice) {
  const enabled = user?.features?.serviceBots === true;
  const [bots, setBots] = useState(null); // null: 처음 읽는 중
  const [error, setError] = useState('');
  const [asks, setAsks] = useState([]);
  const [autoAsks, setAutoAsks] = useState([]); // 켜져 있지만 보내기를 정하지 않은 자동 실행(electron/serviceBots/autoConsent.mjs asks)
  const [active, setActive] = useState([]);
  const [runs, setRuns] = useState({}); // 봇 → 실행(최근 것부터)
  const [triggers, setTriggers] = useState({}); // 봇 → 트리거
  const [failed, setFailed] = useState({}); // 봇 → { runs?, triggers? } 읽지 못한 것(없음으로 보이지 않게, MA6a-17)
  const [device, setDevice] = useState({ device: '', name: '' });
  // 외부 요청 확인(PR 8): 목록 밖 사람의 부르기·고리 한도 멈춤. 서버가 봉해 둔 본문은 메인 프로세스가 풀어 첫 줄만 줘요(ipc extAsks).
  const [extAsks, setExtAsks] = useState([]);
  const generation = sessionGen.current;
  const session = useMemo(() => ({ listRead: 0, extRead: 0, version: 0, botReads: new Map(), making: { current: null }, typing: new Map() }), [serverUrl, user?.id, generation, enabled]);
  const activeSession = useRef(session);
  activeSession.current = session;
  const isCurrent = useCallback(() => activeSession.current === session && sessionGen.current === generation, [session, sessionGen, generation]);
  const [displaySession, setDisplaySession] = useState(session);
  if (displaySession !== session) {
    setDisplaySession(session);
    setBots(null);
    setError('');
    setAsks([]);
    setAutoAsks([]);
    setExtAsks([]);
    setActive([]);
    setTriggers({});
    setRuns({});
    setFailed({});
    setDevice({});
  }
  const changed = useCallback((id) => {
    session.version++;
    session.botReads.set(id, session.version);
  }, [session]);
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  const botsRef = useRef(null);
  botsRef.current = bots;

  const dropBot = useCallback((id) => {
    if (!isCurrent()) return;
    changed(id);
    setBots((list) => (list || []).filter((b) => b.id !== id));
    setRuns(({ [id]: removed, ...rest }) => rest);
    setTriggers(({ [id]: removed, ...rest }) => rest);
    setFailed((m) => { if (!(id in m)) return m; const { [id]: removed, ...rest } = m; return rest; });
  }, [isCurrent, changed]);

  const loadBot = useCallback(async (id) => {
    if (!isCurrent()) return;
    const [t, r] = await Promise.all([
      room().svcBotTriggers(id).catch(() => null),
      room().svcBotRuns(id, { limit: RUNS_LIMIT }).catch(() => null),
    ]);
    if (!isCurrent()) return;
    if (t) setTriggers((m) => ({ ...m, [id]: t }));
    if (r) setRuns((m) => ({ ...m, [id]: r }));
    setFailed((m) => {
      const was = m[id] || null;
      if (t && r) { if (!was) return m; const { [id]: removed, ...rest } = m; return rest; }
      return was && was.runs === !r && was.triggers === !t ? m : { ...m, [id]: { runs: !r, triggers: !t } };
    });
  }, [isCurrent]);

  // opts.pull: 목록 당기기·⌘R 이 부름. 실패하면 이미 보이는 목록은 두고 throw 해 짧은 알림 줄로 알려요(U-041).
  const reload = useCallback(async (opts) => {
    const pull = opts?.pull === true;
    if (!enabled || !isCurrent()) return;
    const read = ++session.listRead;
    try {
      let list;
      let version;
      do {
        version = session.version;
        list = await room().svcBots();
        if (!isCurrent() || read !== session.listRead) return;
      } while (version !== session.version);
      setBots(list);
      setError('');
      await Promise.all(list.map((b) => loadBot(b.id)));
    } catch (e) {
      if (!isCurrent() || read !== session.listRead) return;
      if (pull && botsRef.current) throw e;
      // 처음부터 못 읽었으면 bots 는 null 그대로예요: 빈 목록("아직 봇이 없어요")으로 보이지 않게(MA6a-16)
      setError(failure(e, 'bots.loadFailed'));
    }
  }, [enabled, isCurrent, session, loadBot]);

  // opts.pull: 봇 화면 당기기·⌘R. 읽지 못하면(지운 봇 말고) throw 해 짧은 알림 줄로 알려요.
  const reloadBot = useCallback(async (id, opts) => {
    const pull = opts?.pull === true;
    if (!isCurrent()) return;
    changed(id);
    const read = session.botReads.get(id);
    const current = () => isCurrent() && read === session.botReads.get(id);
    try {
      const bot = await room().svcBot(id);
      if (!current()) return;
      changed(id);
      setBots((list) => (list || []).some((b) => b.id === id) ? list.map((b) => (b.id === id ? bot : b)) : [...(list || []), bot]);
    } catch (e) {
      if (!current()) return;
      // 지운 봇(404)은 목록에서 빼요
      if (e?.status === 404 || e?.code === 'no_svc_bot' || e?.code === 'not_found') { dropBot(id); return; }
      if (pull) throw e;
    }
    await loadBot(id);
  }, [isCurrent, changed, session, dropBot, loadBot]);

  const loadExtAsks = useCallback(() => {
    if (!isCurrent()) return Promise.resolve();
    if (!enabled || user?.features?.svcBotConnectors !== true) { setExtAsks([]); return Promise.resolve(); }
    const read = ++session.extRead; // 먼저 부른 옛 목록이 늦게 와서 새 목록을 덮지 않게
    return (room().svcBotExtAsks?.() || Promise.resolve([])).then((a) => { if (isCurrent() && read === session.extRead) setExtAsks(Array.isArray(a) ? a : []); }, () => {});
  }, [enabled, isCurrent, session, user?.features?.svcBotConnectors]);

  // 확인 필요 목록: 실행기가 바뀔 때마다 보내 주고, 이미 끝난 확인을 눌렀을 때는 화면이 다시 읽어요(그 줄이 사라지게)
  const reloadAsks = useCallback(async () => { try { const a = await room().svcBotsAsks?.(); if (isCurrent()) setAsks(a || []); } catch {} }, [isCurrent]);

  useEffect(() => {
    activeSession.current = session;
    if (!enabled) return () => { activeSession.current = null; };
    void reload();
    void loadExtAsks();
    room().svcBotsDevice?.().then((d) => isCurrent() && setDevice(d || {}), () => {});
    void reloadAsks();
    room().svcBotsActive?.().then((a) => isCurrent() && setActive(a || []), () => {});
    room().svcBotsAutoAsks?.().then((a) => isCurrent() && setAutoAsks(a || []), () => {});
    const offs = [
      room().onSvcBotsAsks?.((a) => isCurrent() && setAsks(Array.isArray(a) ? a : [])),
      room().onSvcBotsAutoAsks?.((a) => isCurrent() && setAutoAsks(Array.isArray(a) ? a : [])),
      room().onSvcBotsActive?.((a) => isCurrent() && setActive(Array.isArray(a) ? a : [])),
      // 실행기 안내(기억이 바뀜·진입 파일을 되돌림·제안을 남김): 이 창(주 창)에서만 받아 알림 줄로 보여요.
      room().onSvcBotsNotice?.((n) => { if (!isCurrent()) return; noticeRef.current?.(n); if (n?.kind === 'security' && Number.isSafeInteger(n.botId)) void reloadBot(n.botId); }), // 실행 뒤 기억이 바뀌었으면 홈의 "확인할 것"에 바로
      room().onEvent?.((msg) => {
        if (!isCurrent()) return;
        if (msg?.type === 'svc.changed' && Number.isSafeInteger(msg.botId)) void reloadBot(msg.botId);
        else if (msg?.type === 'svc.extAsk') void loadExtAsks();
        else if (msg?.type === 'svc.run' && msg.run?.botId) {
          const r = msg.run;
          setRuns((m) => {
            const list = m[r.botId] || [];
            const next = list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? { ...x, ...r } : x)) : [r, ...list];
            return { ...m, [r.botId]: next };
          });
          // 끝난 실행의 잠긴 요약(대화 답·제안)은 실행 목록을 다시 읽어야 받아요
          if (['done', 'failed', 'cancelled'].includes(r.state)) void loadBot(r.botId);
        } else if (msg?.type === 'event' && msg.event === 'svc.placed') {
          for (const b of botsRef.current || []) void reloadBot(b.id);
        }
      }),
      // 부탁한 글을 읽지 못해 승인을 막아 둔 요청은, 읽을 수 있게 되면 저절로 풀려요
      room().onKeysChanged?.(() => void loadExtAsks()),
      // 다시 연결되면(꺼져 있던 동안 바뀐 것) 처음부터 다시 읽어요
      room().onConnStatus?.((st) => { if (isCurrent() && (typeof st === 'string' ? st : st?.status) === 'connected') { void reload(); void loadExtAsks(); } }),
    ];
    return () => { activeSession.current = null; for (const off of offs) off?.(); };
  }, [enabled, isCurrent, session, reload, reloadBot, loadBot, loadExtAsks]);

  // 읽지 못한 것은 서버가 돌아오면 저절로 다시 읽어요(다시 연결될 때도 위에서 다시 읽음). 읽는 동안 화면은 그대로예요.
  const tries = useRef(0);
  const broken = enabled && (!!error || Object.keys(failed).length > 0);
  useEffect(() => {
    if (!broken) { tries.current = 0; return undefined; }
    let live = true;
    let timer = 0;
    const next = () => { timer = setTimeout(async () => {
      tries.current++;
      if (error) await reload(); else await Promise.all(Object.keys(failed).map((id) => loadBot(Number(id))));
      if (live) next();
    }, RETRY_AFTER[Math.min(tries.current, RETRY_AFTER.length - 1)]); };
    next();
    return () => { live = false; clearTimeout(timer); };
  }, [broken, error, failed, reload, loadBot]);

  /** 외부 요청에 답하기([이번만 실행]·[늘 허용]·[무시]) 뒤 목록·봇을 다시 읽어요 */
  const actExtAsk = useCallback(async (a, action) => {
    if (!isCurrent()) return;
    let r;
    try { r = await room().svcBotExtAct(a.id, action, a.mark); } catch (e) { void loadExtAsks(); throw e; } // 그사이 바뀐 요청이면 지금 모습으로
    if (!isCurrent()) return r;
    setExtAsks((list) => list.filter((x) => x.id !== a.id));
    void loadExtAsks();
    void reloadBot(a.botId);
    return r; // [늘 허용]이면 더한 허용 항목(allowed)이 들어 있어요(되돌리기에 씀)
  }, [isCurrent, loadExtAsks, reloadBot]);

  /** [늘 허용] 되돌리기: 방금 더한 허용 항목만 허용 목록에서 빼요 */
  const unallowExt = useCallback(async (botId, entry) => {
    await room().svcBotExtUnallow(botId, entry);
    if (isCurrent()) void reloadBot(botId);
  }, [isCurrent, reloadBot]);

  const askCount = useCallback((botId) => asks.filter((a) => a.botId === botId).length + extAsks.filter((a) => a.botId === botId && a.state === 'pending').length, [asks, extAsks]);
  const counts = useMemo(() => ({
    asks: asks.length + extAsks.filter((a) => a.state === 'pending').length,
    running: (bots || []).some((b) => active.some((a) => a.botId === b.id) || (runs[b.id] || []).some((r) => ['running', 'needs_owner'].includes(r.state))),
  }), [asks, extAsks, bots, active, runs]);

  return {
    enabled, isCurrent, bots, error, failed, asks, autoAsks, extAsks, active, runs, triggers, device, counts, askCount,
    scope: `${serverUrl || ''}|${user?.id || 0}`, // 화면에 남겨 두는 적던 글의 열쇠(lib/keptDraft.js)
    making: session.making, // 만들어졌는지 아직 모르는 봇 만들기 하나(ServiceBotDialogs.jsx ServiceBotCreate). 창을 닫아도 남아요
    typing: session.typing, // 봇 설정의 글 칸에 적었거나 저장하는 중인 것(ServiceBotSettings.jsx). 저장이 끝나기 전에 돌아와도 보낸 글이 보여요
    reload, reloadBot, loadBot, loadExtAsks, reloadAsks, actExtAsk, unallowExt,
    setBot: (bot) => {
      if (!isCurrent()) return;
      changed(bot.id);
      setBots((list) => (list || []).map((b) => (b.id === bot.id ? bot : b)));
    },
    addBot: (bot) => {
      if (!isCurrent()) return;
      changed(bot.id);
      setBots((list) => [...(list || []).filter((b) => b.id !== bot.id), bot]);
    },
    dropBot,
  };
}

/**
 * 한 채널·다이렉트 메시지에 둔 서비스 봇과 진행 중인 실행(GET /api/rooms/:id/svc-bots).
 * 진행 카드(Message.jsx)·멘션 후보(Composer)·머리 서비스 봇 칩이 써요. 방 이벤트 svc.placed 면 다시 읽고 svc.run 이면 그 실행을 고쳐요.
 * → { bots: [{ id, name, handle, ownerId, ownerName, canAsk, state, mine, triggers }], runs: Map(실행 번호 → 실행) }
 */
// 방마다 마지막으로 읽은 봇 목록: 같은 방을 다시 그릴 때(분할 화면의 미리보기 칸 → 실제 대화) 빈 목록에서 시작해 머리 칩이 한 번 깜빡이지 않게 해요.
const lastBots = new Map();
const NO_BOTS = Object.freeze([]);
/** 이 방에서 마지막으로 읽은 서비스 봇(다시 읽지 않음): 스레드·글 고치기가 이름을 알아볼 때 */
export const lastRoomSvcBots = (roomId) => lastBots.get(roomId) || NO_BOTS;
const botWatchers = new Set();
const watchBots = (fn) => { botWatchers.add(fn); return () => botWatchers.delete(fn); };
/** 위 목록을 화면에 쓸 때(스레드의 말풍선): 옆의 대화가 목록을 늦게 받거나 다시 읽으면 그때 다시 그려요 */
export const useLastRoomSvcBots = (roomId) => useSyncExternalStore(watchBots, () => lastRoomSvcBots(roomId));
export function useRoomSvcBots(roomId, enabled) {
  const [bots, setBots] = useState(() => (enabled && lastBots.get(roomId)) || []);
  const [runs, setRuns] = useState(() => new Map());
  useEffect(() => {
    setBots((enabled && lastBots.get(roomId)) || []);
    setRuns(new Map());
    if (!enabled || !roomId) return undefined;
    let live = true;
    const load = () => room().api('GET', `/api/rooms/${roomId}/svc-bots`).then((r) => {
      if (!live) return;
      const list = Array.isArray(r?.bots) ? r.bots : [];
      lastBots.set(roomId, list);
      for (const fn of [...botWatchers]) fn();
      setBots(list);
      setRuns((m) => { const next = new Map(m); for (const x of r?.runs || []) next.set(x.id, x); return next; });
    }, () => {});
    void load();
    const off = room().onEvent?.((msg) => {
      if (msg?.type !== 'event' || Number(msg.roomId) !== Number(roomId)) return;
      if (msg.event === 'svc.placed') void load();
      if (msg.event === 'svc.run' && msg.data?.id) setRuns((m) => new Map(m).set(msg.data.id, { ...(m.get(msg.data.id) || {}), ...msg.data }));
    });
    return () => { live = false; off?.(); };
  }, [roomId, enabled]);
  return useMemo(() => ({ bots, runs }), [bots, runs]);
}

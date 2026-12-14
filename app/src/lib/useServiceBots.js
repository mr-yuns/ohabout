// 서비스 봇 화면·막대 배지·알림 "내 확인 필요"가 함께 쓰는 자료(서비스 봇 설계안 7.1·7.2·7.7).
// 봇 목록·트리거·최근 실행은 서버에서(잠긴 설정·요약은 메인 프로세스가 풀어 줌, electron/serviceBots/ipc.mjs),
// 이 Mac 에서 도는 실행(active)·확인 필요(asks)·실행기 안내(notice)는 실행기 이벤트로 받아요.
// 실시간: svc.changed(봇이 바뀜) → 그 봇 다시 읽기, svc.run(실행 상태) → 그 봇의 실행 줄 고치기, 방 이벤트 svc.placed → 그 방에 둔 내 봇 다시 읽기.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { failure } from './failure.js';

const RUNS_LIMIT = 50;
const room = () => window.room;

export default function useServiceBots(user, serverUrl, sessionGen, onNotice) {
  const enabled = user?.features?.serviceBots === true;
  const [bots, setBots] = useState(null); // null: 처음 읽는 중
  const [error, setError] = useState('');
  const [asks, setAsks] = useState([]);
  const [active, setActive] = useState([]);
  const [runs, setRuns] = useState({}); // 봇 → 실행(최근 것부터)
  const [triggers, setTriggers] = useState({}); // 봇 → 트리거
  const [device, setDevice] = useState({ device: '', name: '' });
  // 외부 요청 확인(PR 8): 목록 밖 사람의 부르기·고리 한도 멈춤. 서버가 봉해 둔 본문은 메인 프로세스가 풀어 첫 줄만 줘요(ipc extAsks).
  const [extAsks, setExtAsks] = useState([]);
  const generation = sessionGen.current;
  const session = useMemo(() => ({ listRead: 0, version: 0, botReads: new Map() }), [serverUrl, user?.id, generation, enabled]);
  const activeSession = useRef(session);
  activeSession.current = session;
  const isCurrent = useCallback(() => activeSession.current === session && sessionGen.current === generation, [session, sessionGen, generation]);
  const [displaySession, setDisplaySession] = useState(session);
  if (displaySession !== session) {
    setDisplaySession(session);
    setBots(null);
    setError('');
    setAsks([]);
    setExtAsks([]);
    setActive([]);
    setTriggers({});
    setRuns({});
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
  }, [isCurrent]);

  // opts.pull: 목록 당기기·⌘R 이 부름. 실패하면 이미 보이는 목록은 두고 throw 해 그 칸에 한 줄 + [다시 시도]로 보여요(U-041).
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
      setError(failure(e, 'bots.loadFailed'));
      setBots((b) => b || []);
    }
  }, [enabled, isCurrent, session, loadBot]);

  // opts.pull: 봇 화면 당기기·⌘R. 읽지 못하면(지운 봇 말고) throw 해 그 칸에 실패 줄을 보여요.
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
    return (room().svcBotExtAsks?.() || Promise.resolve([])).then((a) => isCurrent() && setExtAsks(Array.isArray(a) ? a : []), () => {});
  }, [enabled, isCurrent, user?.features?.svcBotConnectors]);

  useEffect(() => {
    activeSession.current = session;
    if (!enabled) return () => { activeSession.current = null; };
    void reload();
    void loadExtAsks();
    room().svcBotsDevice?.().then((d) => isCurrent() && setDevice(d || {}), () => {});
    room().svcBotsAsks?.().then((a) => isCurrent() && setAsks(a || []), () => {});
    room().svcBotsActive?.().then((a) => isCurrent() && setActive(a || []), () => {});
    const offs = [
      room().onSvcBotsAsks?.((a) => isCurrent() && setAsks(Array.isArray(a) ? a : [])),
      room().onSvcBotsActive?.((a) => isCurrent() && setActive(Array.isArray(a) ? a : [])),
      // 실행기 안내(기억이 바뀜·진입 파일을 되돌림·제안을 남김): 이 창(주 창)에서만 받아 알림 줄로 보여요.
      room().onSvcBotsNotice?.((n) => { if (isCurrent()) noticeRef.current?.(n); }),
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
      // 다시 연결되면(꺼져 있던 동안 바뀐 것) 처음부터 다시 읽어요
      room().onConnStatus?.((st) => { if (isCurrent() && (typeof st === 'string' ? st : st?.status) === 'connected') { void reload(); void loadExtAsks(); } }),
    ];
    return () => { activeSession.current = null; for (const off of offs) off?.(); };
  }, [enabled, isCurrent, session, reload, reloadBot, loadBot, loadExtAsks]);

  /** 외부 요청에 답하기([이번만 실행]·[늘 허용]·[무시]) 뒤 목록·봇을 다시 읽어요 */
  const actExtAsk = useCallback(async (a, action) => {
    if (!isCurrent()) return;
    const r = await room().svcBotExtAct(a.id, action);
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
    enabled, isCurrent, bots, error, asks, extAsks, active, runs, triggers, device, counts, askCount,
    reload, reloadBot, loadBot, loadExtAsks, actExtAsk, unallowExt,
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
 * 한 채널·다이렉트 메시지에 둔 서비스 봇과 진행 중인 실행(GET /api/rooms/:id/svc-bots), 이 Mac 의 확인 필요.
 * 진행 카드(Message.jsx)·멘션 후보(Composer)가 써요. 방 이벤트 svc.placed 면 다시 읽고 svc.run 이면 그 실행을 고쳐요.
 * → { bots: [{ id, name, handle, ownerId, ownerName, canAsk, state, mine, triggers }], runs: Map(실행 번호 → 실행), asks: [확인 필요] }
 */
export function useRoomSvcBots(roomId, enabled) {
  const [bots, setBots] = useState([]);
  const [runs, setRuns] = useState(() => new Map());
  const [asks, setAsks] = useState([]);
  useEffect(() => {
    setBots([]);
    setRuns(new Map());
    if (!enabled || !roomId) return undefined;
    let live = true;
    const load = () => room().api('GET', `/api/rooms/${roomId}/svc-bots`).then((r) => {
      if (!live) return;
      setBots(Array.isArray(r?.bots) ? r.bots : []);
      setRuns((m) => { const next = new Map(m); for (const x of r?.runs || []) next.set(x.id, x); return next; });
    }, () => {});
    void load();
    room().svcBotsAsks?.().then((a) => live && setAsks(a || []), () => {});
    const offs = [
      room().onSvcBotsAsks?.((a) => setAsks(Array.isArray(a) ? a : [])),
      room().onEvent?.((msg) => {
        if (msg?.type !== 'event' || Number(msg.roomId) !== Number(roomId)) return;
        if (msg.event === 'svc.placed') void load();
        if (msg.event === 'svc.run' && msg.data?.id) setRuns((m) => new Map(m).set(msg.data.id, { ...(m.get(msg.data.id) || {}), ...msg.data }));
      }),
    ];
    return () => { live = false; for (const off of offs) off?.(); };
  }, [roomId, enabled]);
  return useMemo(() => ({ bots, runs, asks }), [bots, runs, asks]);
}

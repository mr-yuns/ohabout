import { useEffect, useRef, useState } from 'react';

const ENDS = ['approved', 'rejected', 'expired'];

// 요청마다 차례(turn)를 매겨요. [다시 알리기]는 앱이 앞 요청을 거둔 뒤 새 요청을 만드는 일이라, 그사이의 상태는 '끝남'으로 와요.
// 새 요청을 만드는 동안에는 묻지 않고, 이미 물어본 답도 앞 차례의 것이면 버려요.
export function useDeviceRecovery({ start, status, cancel }) {
  const [state, setState] = useState('');
  const [bare, setBare] = useState(false); // 승인은 됐지만 내 메모·봇 기억이 함께 오지 않음(승인한 기기나 서버가 옛 버전)
  const [offline, setOffline] = useState(false); // 답을 물어보지 못하고 있음(이어지면 저절로 풀려요)
  const [until, setUntil] = useState(0); // 요청이 끝나는 시각(ms, 앱이 알려 주지 않으면 0)
  const [live, setLive] = useState(0); // 지금 상태를 물어볼 요청의 차례
  const operations = useRef({ start, status, cancel });
  operations.current = { start, status, cancel };
  const requested = useRef(false);
  const turn = useRef(0);
  const drop = () => {
    turn.current += 1;
    requested.current = false;
    void Promise.resolve(operations.current.cancel()).catch(() => {});
  };
  /** 상태를 한 번 물어 화면에 옮겨요. 계속 기다려야 하면 'waiting'(물어보지 못했으면 'offline'), 끝났거나 내 차례가 아니면 '' */
  const look = async (mine) => {
    try {
      const { state: next, carried } = await operations.current.status();
      if (!mine()) return '';
      setOffline(false);
      if (next === 'waiting') return next;
      turn.current += 1; // 끝을 알았으니 먼저 물어 둔 답은 버려요: 늦게 온 '기다리는 중'을 믿고 새로 부탁하면 이 승인이 사라져요
      setBare(next === 'approved' && !carried); // 승인을 알았을 때만 정해요: 먼저 물은 답이 늦게 와서 지우면 잃는 것을 묻지 않고 넘어가요
      setState(ENDS.includes(next) ? next : 'expired');
    } catch (error) {
      if (!mine()) return '';
      if (error.code !== 'session_changed') { setOffline(true); return 'offline'; }
      setState('expired');
    }
    return '';
  };
  useEffect(() => () => { if (requested.current) drop(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (state !== 'waiting') return undefined;
    let active = true, timer;
    const mine = () => active && turn.current === live;
    const check = async () => {
      if (mine() && await look(mine)) timer = setTimeout(check, 4000);
    };
    timer = setTimeout(check, 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [state, live]);
  return {
    state,
    until: state === 'waiting' ? until : 0,
    bare: state === 'approved' && bare,
    offline: state === 'waiting' && offline,
    /** 새로 부탁해요(앞 요청은 끝나요). 만들지 못하면 요청이 없는 상태로 돌아가고 까닭을 던져요 */
    async request(input) {
      const mine = turn.current += 1;
      requested.current = true;
      let asked;
      try { asked = await operations.current.start(input); } catch (error) {
        if (turn.current === mine) { requested.current = false; setState(''); }
        throw error;
      }
      if (turn.current !== mine) return;
      setUntil(Date.parse(asked?.expiresAt) || 0);
      setOffline(false);
      setLive(mine);
      setState('waiting');
    },
    /** [다시 알리기] 전에 한 번 물어요: 아직 답이 없으면 true. 그사이 승인·거절됐거나 물어보지 못했으면 새로 만들지 않아요(승인한 요청이 끝나 버려요) */
    async unanswered() { const mine = turn.current; return (await look(() => turn.current === mine)) === 'waiting'; },
    clear() { drop(); setState(''); },
    expire() { setState('expired'); },
    completed() { requested.current = false; },
  };
}

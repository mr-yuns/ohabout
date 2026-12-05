import { useEffect, useRef, useState } from 'react';

const notices = {
  waiting: '로그인된 기기에서 같은 계정의 설정을 열고 ‘새 기기 로그인 요청’을 승인해 주세요.',
  approved: '로그인된 기기에서 승인했어요. 새 비밀번호로 로그인할 수 있어요.',
  rejected: '로그인된 기기에서 요청을 거절했어요. 필요한 경우 다시 요청해 주세요.',
  expired: '새 기기 로그인 요청이 끝났어요. 필요한 경우 다시 요청해 주세요.',
};

export function useDeviceRecovery({ start, status, cancel }) {
  const [state, setState] = useState('');
  const operations = useRef({ start, status, cancel });
  operations.current = { start, status, cancel };
  const requested = useRef(false);
  useEffect(() => () => {
    if (requested.current) void Promise.resolve(operations.current.cancel()).catch(() => {});
    requested.current = false;
  }, []);
  useEffect(() => {
    if (state !== 'waiting') return undefined;
    let active = true, timer;
    const check = async () => {
      try {
        const next = (await operations.current.status()).state;
        if (!active) return;
        if (next !== 'waiting') { setState(notices[next] ? next : 'expired'); return; }
      } catch (error) {
        if (!active) return;
        if (error.code === 'session_changed') { setState('expired'); return; }
      }
      timer = setTimeout(check, 4000);
    };
    timer = setTimeout(check, 1000);
    return () => { active = false; clearTimeout(timer); };
  }, [state]);
  return {
    state,
    notice: notices[state],
    pending: state === 'waiting' || state === 'approved',
    async request(input) {
      requested.current = true;
      await operations.current.start(input);
      if (requested.current) setState('waiting');
    },
    clear() {
      requested.current = false;
      setState('');
      void Promise.resolve(operations.current.cancel()).catch(() => {});
    },
    completed() { requested.current = false; },
  };
}

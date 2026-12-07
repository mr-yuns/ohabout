import { useEffect, useRef, useState } from 'react';
import { tTable } from './tTable.js';

const notices = tTable('misc.device', ['waiting', 'approved', 'rejected', 'expired']);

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

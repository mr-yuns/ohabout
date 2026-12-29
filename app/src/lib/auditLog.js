// 바꾼 기록 목록을 읽는 곳(폰·Mac 함께): 최근 것부터 한 쪽씩, 이어 읽기는 서버가 준 next 로. 그리는 것은 각 화면이 해요.
import { useCallback, useEffect, useRef, useState } from 'react';

export const APP_AUDIT = '/api/admin/audit?limit=100'; // 앱 관리자
export const ORG_AUDIT = '/api/org/audit'; // 회사 관리자(자기 회사 것만, 서버가 정함)

const FRESH = { entries: null, next: null, error: null, more: '', moreError: null };

/**
 * → { entries(아직 못 읽었으면 null), next(이어 읽을 자리, 끝이면 null, 옛 서버는 undefined), error, more('' · 'busy'), moreError, reload, loadMore }
 * on: 보일 때만 읽어요. 다시 보이면 앞에 읽은 것을 둔 채 새로 읽어요.
 */
export function useAuditLog(api, path, on = true) {
  const [log, setLog] = useState(FRESH);
  const turn = useRef(0); // 늦게 온 답이 새 답을 덮지 않게
  const now = useRef(log);
  now.current = log;
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const r = await api('GET', path);
      if (mine === turn.current) setLog({ ...FRESH, entries: r.entries, next: r.next });
    } catch (error) {
      if (mine === turn.current) setLog((x) => ({ ...x, error, more: '' }));
      throw error;
    }
  }, [api, path]);
  useEffect(() => {
    if (!on) return undefined;
    reload().catch(() => {});
    return () => { turn.current += 1; };
  }, [on, reload]);
  const loadMore = useCallback(async () => {
    const { next, more } = now.current;
    if (!next || more) return;
    const mine = turn.current;
    now.current = { ...now.current, more: 'busy' }; // 다시 그려지기 전에 또 불러도 한 번만
    setLog((x) => ({ ...x, more: 'busy' }));
    try {
      const r = await api('GET', `${path}${path.includes('?') ? '&' : '?'}before=${next}`);
      if (mine === turn.current) setLog((x) => (x.next !== next ? x : { ...x, entries: [...x.entries, ...r.entries], next: r.next, more: '', moreError: null })); // 그사이 새로 읽었으면 붙이지 않아요(사이 줄이 빠짐)
    } catch (moreError) {
      if (mine === turn.current) setLog((x) => (x.next !== next ? x : { ...x, more: '', moreError }));
    }
  }, [api, path]);
  return { ...log, reload, loadMore };
}

/** 펼치면 보이는 줄: 처리한 사람과 대상의 이메일(이름은 겹칠 수 있어요). 같은 사람이면 한 번만. */
export const auditWho = (x, t) => [
  x.actorEmail && t('settings.users.auditBy', { email: x.actorEmail }),
  x.targetEmail && x.targetEmail !== x.actorEmail && t('settings.users.auditTarget', { email: x.targetEmail }),
].filter(Boolean);

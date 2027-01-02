// 한 일의 나머지를 Mac 에서 받아 오기(Mac turn.part·turn.entry, docs/remote-ai.md). Mac 은 기록·진행을 폰에 줄여 보내고,
// 줄인 조각에는 more 를 달아요. 폰은 그 줄을 펼칠 때(명령·도구의 입력과 출력·생각·고친 내용) 그 조각 하나를, [전체 보기]로 답 줄 하나를 받아요.
//  · TurnData: 대화(AiChat)가 주는 받기 함수 { key, part(at, id, o), entry(id) }. at: 기록 줄 { entry } · 진행 { stream }
//  · StepSrc: 지금 그리는 줄의 자리 { key, part(id, o), whole } (useStepSrc). 없으면(보조 에이전트 판·옛 Mac) 받지 않고 있는 것만 보여요.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { carriedOrigin } from '@app/lib/turnProgress.js';

export const TurnData = createContext(null);
export const StepSrc = createContext(null);

/** 기록 줄(entry: 줄 번호)·진행(stream: 차례 번호)의 자리. whole: 그 줄 전체를 받는 함수(Mac 이 더 가진 줄만) */
export function useStepSrc({ entry = '', stream = '', whole = null } = {}) {
  const data = useContext(TurnData);
  return useMemo(() => {
    if (!data || !(entry || stream)) return null;
    const at = stream ? { stream } : { entry };
    return { key: `${data.key}|${stream ? `s:${stream}` : `e:${entry}`}`, part: (id, o) => data.part(at, id, o), whole };
  }, [data, entry, stream, whole]);
}

/** 기록 줄의 번호(끼워 넣은 말로 나눈 한 일 줄 "번호~2"는 원래 답 줄의 번호) */
export const entryIdOf = (e) => String(e?.id ?? '').replace(/~\d+$/, '');
/** 기록 줄 e 의 자리. Mac 이 그 줄을 더 가졌으면(more) whole 로 온 줄을 받아요. 폰이 그린 줄(보내는 중인 내 말)은 없음 */
export function useEntrySrc(e) {
  const data = useContext(TurnData);
  const id = e?.local ? '' : entryIdOf(e);
  const load = useCallback(() => data.entry(id), [data, id]);
  return useStepSrc({ entry: id, whole: data && id && e?.more ? load : null });
}

// 받은 조각(같은 줄을 다시 펼치거나 판에서 다시 열 때 또 묻지 않게). 오래된 것부터 빼요
const KEPT = 60;
const kept = new Map();
const keep = (k, v) => { kept.delete(k); kept.set(k, v); while (kept.size > KEPT) kept.delete(kept.keys().next().value); return v; };
/** 시험용: 받아 둔 조각을 비워요 */
export const forgetSteps = () => kept.clear();

/** Mac 에서 받을 수 있는 조각인지(Mac 이 더 가졌다고 한 조각 + 받을 자리) */
export const canFetch = (src, p) => !!(src && p?.more && typeof p.id === 'string' && p.id);

/**
 * 그 조각의 나머지. want 가 참일 때만(펼쳤을 때) 받아요. full: 잘리지 않은 출력(결과 전체 보기).
 * → { data, busy, error, retry }. data 는 Mac 의 partData 모양 { input, output, diff, text, url, hasFull, full, … }.
 * 옛 Mac(bad_op)·지워진 줄(gone)은 error 로 주고 다시 묻지 않아요.
 */
export function useStepData(p, want, full = false) {
  const here = useContext(StepSrc);
  const data = useContext(TurnData);
  // 앞 답 줄에서 이어 온 조각(스스로 이어 답한 차례)은 지금 줄·차례가 아니라 원래 줄에서 원래 번호로 받아요
  const from = carriedOrigin(p);
  const fromEntry = from ? from.entry.replace(/~\d+$/, '') : '';
  const moved = useMemo(() => (fromEntry && data ? { key: `${data.key}|e:${fromEntry}`, part: (id, o) => data.part({ entry: fromEntry }, id, o) } : null), [data, fromEntry]);
  const src = moved || here;
  const id = moved ? from.id : p?.id;
  const on = want && canFetch(src, p);
  // 도는 조각(실행 중인 명령·쓰는 중인 생각)은 받은 것을 그 줄에만 둬요. 모두가 쓰는 곳에 두면 반쯤 쓴 글이 끝난 뒤에도 남아요
  const moving = p?.status === 'running' || (p?.kind === 'thinking' && !p?.done);
  const k = on ? `${src.key}|${id}|${full ? 1 : 0}|${p.status || ''}|${p.done ? 1 : 0}` : '';
  const [mine, setMine] = useState(null);
  const [, bump] = useState(0);
  const [tries, setTries] = useState(0);
  const got = !k ? null : moving ? (mine?.k === k ? mine : null) : kept.get(k);
  useEffect(() => {
    if (!k) return undefined;
    let live = true;
    const ask = () => src.part(id, full ? { full: true } : {});
    if (moving) {
      setMine({ k, busy: true });
      ask().then((data) => { if (live) setMine({ k, data: data || {} }); }, (error) => { if (live) setMine({ k, error }); });
      return () => { live = false; };
    }
    let job = kept.get(k);
    if (!job) {
      job = { busy: true };
      job.wait = ask().then((data) => keep(k, { data: data || {} }), (error) => keep(k, { error }));
      keep(k, job);
    }
    if (job.busy) job.wait.then(() => { if (live) bump((n) => n + 1); }); // 다른 줄이 먼저 물었어도 같은 답을 기다려요
    return () => { live = false; };
  }, [k, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!k) return { data: null, busy: false, error: null, retry: null };
  return {
    data: got?.data || null,
    busy: !got || !!got.busy,
    error: got?.error || null,
    retry: () => { if (!moving) kept.delete(k); setTries((n) => n + 1); },
  };
}

/** 다시 물어도 같은 실패(옛 Mac·지워진 줄) */
export const stepGone = (e) => e?.code === 'bad_op' || e?.code === 'gone';

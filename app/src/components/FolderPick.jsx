// 작업 폴더 고르기(store.room.folder, IPC room:setFolder)와 폴더 경로 한 줄. 작업 공간 패널(머리줄 폴더 칩·준비 줄·열기 줄·추가 폴더 창)과 흐름 시작 창이 함께 써요.
// 무거운 부품(AiChat 등)을 가져오지 않게 따로 둬요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { pathParts } from '../lib/pathParts.js';

/**
 * 작업 폴더 고르기: 시스템 폴더 고르기 창 → 메인 프로세스의 확인 창(이 폴더의 내용이 답으로 방에 나갈 수 있어요)과 위험 폴더 차단을 거쳐 연결합니다.
 * 작업 공간 패널(머리줄 폴더 칩·준비 줄·열기 줄)과 흐름 시작 창이 함께 씁니다. busy: 고르는 중, error: 고르지 못한 까닭(취소는 조용히 넘어감).
 */
export function useFolderPick(roomId, onLocal) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // 방을 바꾸면 앞 방의 오류 글을 지웁니다.
  useEffect(() => { setError(''); }, [roomId]);
  const run = useCallback(async (job) => {
    setError('');
    setBusy(true);
    try {
      const next = await job();
      if (next) onLocal?.(next);
      return next || null;
    } catch (e) {
      // 확인 창에서 취소한 것은 오류로 보이지 않습니다.
      if (alive.current && e?.code !== 'cancelled' && !/연결하지 않았어요/.test(String(e?.message))) setError(e.message); // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
      return null;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [onLocal]);
  const pick = useCallback(() => run(async () => {
    const p = await window.room.pickFolder();
    return p ? window.room.setFolder(roomId, p, false) : null;
  }), [roomId, run]);
  return { busy, error, setError, run, pick };
}

// 폴더 경로 한 줄(앞쪽 경로는 말줄임, 마지막 이름은 늘 보임). 작업 공간의 추가 폴더 창이 함께 써요.
export const FolderPath = ({ path }) => (
  <span className="folder-path mono" title={path}><span className="folder-dir">{pathParts(path).dir}</span><span className="folder-base">{pathParts(path).base}</span></span>
);


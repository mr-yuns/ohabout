import React from 'react';
import { copyLabel, useCopy } from '../lib/copy.js';

// 서버의 글을 확인한 뒤에만 편집 기준을 바꿔요. 입력칸에는 작성 중인 글을 그대로 둡니다.
export default function MemoConflict({ base, latest, onRebase, onReload }) {
  const readable = latest && latest.rev > base.rev && !latest.locked;
  return (
    <div role="alert">
      {readable ? <>
        <small>다른 기기에서 저장한 글</small>
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '10em', overflowY: 'auto' }}>{latest.text}</div>
        <button type="button" className="btn sm" onClick={() => onRebase(latest)}>이 판에서 계속 편집</button>
      </> : <>
        <small>다시 저장하려면 최신 메모를 확인해 주세요.</small>
        <button type="button" className="btn sm" onClick={onReload}>다시 불러오기</button>
      </>}
    </div>
  );
}

export function DeletedMemoDraft({ text }) {
  const [state, copy] = useCopy();
  return (
    <div role="status">
        <small>다른 기기에서 메모를 지웠어요. 작성 중인 초안을 복사할 수 있어요.</small>
      <button type="button" className="btn sm" onClick={() => copy(text)}>{copyLabel(state, '초안 복사')}</button>
    </div>
  );
}

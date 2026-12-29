// 아직 열리지 않은 글이 이어질 때 글마다 같은 안내를 되풀이하지 않고 한 줄로(lib/roomItems.js lockRuns). Mac·폰이 같이 써요.
// 글마다 빈 자리표를 두어, 보던 자리로 돌아가기와 글로 찾아가기가 묶음 안의 글에도 통해요(Mac data-mid, 폰 id="m-…").
import React from 'react';
import { lockedRunText } from '../lib/locked.js';

export default function LockedRun({ run, closed = false, more = false, className = 'day-line', markOf = (id) => ({ 'data-mid': id }) }) {
  return (
    <div className={`${className} locked-run`} role="note">
      {run.ids.map((id) => <i key={id} aria-hidden="true" {...markOf(id)} />)}
      <span>{lockedRunText(run, closed, more)}</span>
    </div>
  );
}

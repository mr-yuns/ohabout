import React from 'react';
import { useT } from '../lib/i18n.jsx';
import { threadFrom, threadReplies } from '../lib/myThreads.js';
import { useUnsentReplies } from '../lib/unsentMarks.js';
import '../ui/unsentMark.css';
import '../ui/threadSub.css';

/** [스레드] 줄의 아랫줄(Mac·폰이 같은 차례): 원글을 쓴 사람 · 채널 · 답글 수. 자리가 모자라면 앞쪽이 줄고 답글 수는 늘 보여요.
    보내지 못한 답글이 있으면 답글 수 자리에 대화 목록과 같은 빨간 느낌표로 알려요. */
export default function ThreadSub({ item, place, className = '' }) {
  const { t } = useT();
  const from = threadFrom(item, place, t);
  const replies = threadReplies(item, t);
  const failed = useUnsentReplies(item.roomId, item.threadId);
  return <span className={`thread-sub ${className}`}>{from && <span className="thread-sub-from">{from}</span>}{failed > 0
    ? <span className="thread-failed"><i className="unsent-mark" aria-hidden="true">!</i>{t('chat.msg.unsentReplies', { n: failed })}</span>
    : replies && <span className="thread-sub-count">{from && ' · '}{replies}</span>}</span>;
}

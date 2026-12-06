import React from 'react';
import { ErrorLine, Icon, IconButton, LoadingText, Modal } from '../ui.jsx';
import { shortWhen } from '../lib/format.js';

// 스레드 대화상자(시안 dlg.threads): 새 답글이 있는 스레드를 모아 보고, 누르면 그 스레드를 열고, ✕ 로 이 Mac 의 목록에서 숨겨요.
// 데이터는 알림 목록의 스레드와 같은 것(App 의 alertThreads: items·error·retry·hide)이고, 목록 줄은 북마크 대화상자와 같은 모양이에요.
export default function ThreadsDialog({ threads, roomTitle = () => '', onClose, onOpen }) {
  const items = threads.items;
  return (
    <Modal title="스레드" desc="내 메시지에 달린 스레드, 내가 답글을 단 스레드, 답글에서 나를 멘션한 스레드예요." size="lg" onClose={onClose}>
      {threads.error && <ErrorLine text={threads.error} onRetry={threads.retry} />}
      {items === null && !threads.error && <p className="hint"><LoadingText /></p>}
      {items && !items.length && !threads.error && <p className="hint">모인 스레드가 없어요. 답글을 달거나 내 메시지에 답글이 달리면 여기에 모여요.</p>}
      {items && items.length > 0 && (
        <>
          <p className="hint">이 Mac의 목록에서 스레드를 숨길 수 있어요. 알림은 채널 설정을 따라요.</p>
          <ul className="bookmark-list">
            {items.map((item) => (
              <li key={`${item.roomId}:${item.threadId}`} className="bookmark-row">
                <button className="bookmark-open" onClick={() => { onClose(); onOpen(item); }}>
                  <span className="bookmark-head"><b>{roomTitle(item.roomId) || '이름 없는 채널'}</b><span>{[`새 답글 ${item.unread > 99 ? '99+' : item.unread}`, shortWhen(item.lastAt)].filter(Boolean).join(' · ')}</span></span>
                  <span className="bookmark-body">{item.body || '(내용 없음)'}</span>
                </button>
                <IconButton label="이 목록에서 숨기기" title="이 Mac의 목록에서 숨겨요. 알림은 채널 설정을 따라요." busyLabel="숨기는 중" onClick={() => threads.hide(item)}><Icon.Close size={15} /></IconButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

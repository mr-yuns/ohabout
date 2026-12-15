import React, { useEffect, useRef } from 'react';
import { Icon, IconButton, Modal, useEscape } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

// 스레드·북마크 목록의 틀(2026-12 점검 3차): 주 창에서는 가운데 팝업 창 대신 채널이 열리는 오른쪽 칸(채팅 책상) 자리를 덮는 화면이에요.
// 머리 줄(제목 + ×)과 굴러가는 본문, Esc 로 닫아요. 줄을 누르면 그 채널(스레드)이 같은 자리에 열려요(App 의 openRoom 이 이 화면을 닫음).
// modal: 채팅 책상이 없는 별도 창(popout)에서는 전처럼 창으로 띄워요.
export default function ListPage({ title, modal = false, onClose, children }) {
  const { t } = useT();
  const box = useRef(null);
  useEscape(onClose, !modal);
  // 열리면 화면으로 포커스를 옮겨요(키보드로 바로 목록을 훑게).
  useEffect(() => { if (!modal) box.current?.focus({ preventScroll: true }); }, [modal]);
  if (modal) return <Modal title={title} size="lg" onClose={onClose}>{children}</Modal>;
  return (
    <section className="list-page" ref={box} tabIndex={-1} aria-label={title}>
      <header className="list-page-head">
        <h2>{title}</h2>
        <IconButton label={t('common.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
      </header>
      <div className="list-page-body">{children}</div>
    </section>
  );
}

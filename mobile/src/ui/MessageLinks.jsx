// 글 아래의 링크 줄(Mac Message.jsx 의 Sources·ServiceCard 와 같은 내용):
//   Sources: 봇 답(ai_draft)의 "조사한 곳" 칩. 웹 주소는 누르면 브라우저로 열고, 파일은 그 채널의 참고 폴더에서 Mac 으로 받아 열어요(파일을 여는 Mac 만, 채널 화면의 MacFiles).
//     줄 번호가 붙은 파일(a.js:12·a.js:3-9)은 그 줄로. 찾아본 말과 옛 Mac 의 파일은 보기만 해요.
//   ServiceCards: 글 속 Jira·Confluence·GitLab 주소를 주소에서 알 수 있는 것만으로 카드로 보여요(그 서비스에서 제목·상태를 가져오지 않음).
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { splitLineRef } from '@app/lib/markdown.jsx';
import { sourceItems } from '@app/lib/sources.js';
import { linkKind } from '@app/lib/linkKind.js';
import { linksOf } from '@app/lib/format.js';
import { Icon, haptic } from './parts.jsx';
import { useMacFileOpen } from './macFiles.jsx';

const MARK = { url: Icon.Out, file: Icon.Doc, search: Icon.Search };
const open = (url) => { haptic('tap'); window.room.openExternal(url); };

export function Sources({ text }) {
  const { t } = useT();
  const mac = useMacFileOpen();
  const items = sourceItems(text);
  if (!items.length) return null;
  return (
    <div className="src-row">
      <span className="src-label">{t('chat.msg.sources')}</span>
      {items.map((it) => {
        const Mark = MARK[it.kind];
        const label = it.context ? t('misc.sources.context', it.context) : it.label;
        const inner = <>{Mark ? <Mark size={12} /> : null}<span>{label}</span></>;
        if (it.kind === 'url') return <button key={it.text} type="button" className="src-chip link" aria-label={it.text} onClick={() => open(it.text)}>{inner}</button>;
        if (it.kind === 'file' && mac) {
          const { path, line, end } = splitLineRef(it.text);
          return <button key={it.text} type="button" className="src-chip link" aria-label={it.text} onClick={() => mac.open({ path }, path.split('/').pop() || path, line, end)}>{inner}</button>;
        }
        return <span key={it.text} className="src-chip" aria-label={it.kind === 'search' ? t('misc.sources.search', { text: it.text }) : undefined}>{inner}</span>;
      })}
    </div>
  );
}

// Mac ServiceCard 의 그림과 같은 선
const SERVICE_ICON = {
  ticket: <path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8zM14 6v12" />,
  page: <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5zM14 3v5h5M9 13h6M9 17h4" />,
  mr: <path d="M6 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 8v8M18 16v-5a3 3 0 0 0-3-3h-3M14 5l-3 3 3 3" />,
  issue: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16.5v.5" />,
  commit: <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 12h6M15 12h6" />,
};

/** 글 속 서비스 주소 카드(Mac 과 같이 글마다 앞의 두 주소까지). text: 보이는 본문 */
export function ServiceCards({ text }) {
  const cards = linksOf(text).map((url) => ({ url, kind: linkKind(url) })).filter((x) => x.kind);
  if (!cards.length) return null;
  return (
    <div className="service-cards">
      {cards.map(({ url, kind }) => (
        <button key={url} type="button" className={`service-card ${kind.service}`} onClick={() => open(url)}>
          <span className="service-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{SERVICE_ICON[kind.type]}</svg>
          </span>
          <span className="service-text">
            <span className="service-site">{kind.label} · {kind.host}</span>
            <span className="service-title">{kind.title}</span>
            {kind.detail ? <span className="service-detail">{kind.detail}</span> : null}
          </span>
          <Icon.Out size={16} className="service-go" />
        </button>
      ))}
    </div>
  );
}

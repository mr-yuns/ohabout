import React, { useMemo, useState } from 'react';
import { Icon } from '../ui.jsx';
import { externalLinkProps } from '../lib/externalLink.js';
import { sourceItems } from '../lib/sources.js';
import { folderFiles } from '../lib/fileSource.js';
import FilePreview from './FilePreview.jsx';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

const MARK = { url: Icon.Out, file: Icon.Doc, search: Icon.Search };

// AI 답 아래의 참고 자료: 읽은 파일, 읽은 웹 페이지, 찾아본 말을 칩으로 보여 줍니다. 웹 주소는 누르면 브라우저에서 열립니다.
// 파일은 roomId 를 주면 눌러서 이 방에 고른 폴더(이 Mac)의 같은 경로 파일을 미리 봅니다.
// text: "조사한 곳" 글(쉼표로 나눈 한 줄) · refs: 앱이 모아 둔 목록. 둘 중 하나를 줍니다.
// source: 파일을 여는 출처를 직접 줄 때(홈의 세션은 그 세션의 폴더). 주지 않으면 roomId 의 참고 폴더에서 엽니다.
// fileTip: 파일 칩에 올렸을 때의 안내(홈의 세션은 "이 대화의 폴더…"). 주지 않으면 그 방(dm: room.dm 으로 채널·다이렉트 메시지)의 참고 폴더 안내입니다.
export default function Sources({ label, text, refs, roomId, dm = null, source = null, fileTip: tip, onToast }) {
  const { t } = useT();
  const fileTip = tip || t('misc.sources.fileTip', { kind: roomKind(dm) });
  const items = sourceItems(refs || text);
  const files = useMemo(() => source || (roomId ? folderFiles(roomId) : null), [roomId, source]);
  const [viewing, setViewing] = useState(null);
  if (!items.length) return null;
  return (
    <div className="src-row">
      <span className="src-label">{label}</span>
      {items.map((it) => {
        const Mark = MARK[it.kind];
        const label = it.context ? t('misc.sources.context', it.context) : it.label;
        const inner = <>{Mark && <Mark size={11} />}<span>{label}</span></>;
        if (it.kind === 'url') return <a key={it.text} className="src-chip" title={it.text} {...externalLinkProps(it.text, (u) => window.room.openExternal(u))}>{inner}</a>;
        if (it.kind === 'file' && files) {
          const name = it.text.replace(/:\d+(-\d+)?$/, '').split('/').pop() || it.text;
          return <button key={it.text} type="button" className="src-chip" title={`${it.text}\n${fileTip}`} onClick={() => setViewing({ id: it.text, name })}>{inner}</button>;
        }
        return <span key={it.text} className="src-chip selectable" title={it.kind === 'search' ? t('misc.sources.search', { text: it.text }) : it.context ? label : it.text}>{inner}</span>;
      })}
      {viewing && <FilePreview file={viewing} source={files} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}

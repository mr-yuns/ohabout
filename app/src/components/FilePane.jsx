// 오른쪽 파일 칸(확정 시안 2): 머리 한 줄(이름 · [문서|원문] 또는 [바뀐 곳|전체] · 밖에서 열기 · 닫기)과 파일만. 바탕은 대화와 같아요.
// 이 차례에 바뀐 곳은 초록 바탕으로 표시해요(문서는 글에, 원문·전체는 줄에). 보조 에이전트 칸에서 연 파일은 왼쪽에 [뒤로]가 있어요.
// 모양은 작업 정보 칸과 같은 틀(sinfo, home.css), 파일을 읽어 오는 일과 글 보기는 미리보기 창(FilePreview.jsx)의 것을 써요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, Leave, LoadingText, Menu, MenuItem, useEscape, usePaneReturn } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { fileSize } from '../lib/format.js';
import { copyText } from '../lib/copy.js';
import { sentenceLines } from '../lib/lines.js';
import { Markdown } from '../lib/markdown.jsx';
import { isNewText, newDocTexts, newLineNumbers } from '../lib/newLines.js';
import { FileFail, PreviewText, isDocFile, useFileView } from './FilePreview.jsx';
import { ChatPictures } from './AgentFiles.jsx';
import { DiffText, FileAsks } from './AiParts.jsx';
import { turnFilePane, useSharedPics } from '../lib/filePane.js';
import { usePaneWidth } from './PaneHandle.jsx';
import './filePane.css';

// 문서 보기의 표시는 글자 바탕(CSS 강조)이라 문서 모양을 건드리지 않아요. 칸이 둘 이상 열려도(나눈 화면) 이름 하나를 함께 써요.
const marks = new Map(); // 칸 → [Range]
function paintMarks(id, ranges) {
  if (!globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
  if (ranges?.length) marks.set(id, ranges); else marks.delete(id);
  const all = [...marks.values()].flat();
  if (all.length) CSS.highlights.set('file-new', new Highlight(...all)); else CSS.highlights.delete('file-new');
}
// 그 칸 자신의 글자들(안에 든 목록은 빼고)
function ownTexts(el) {
  const nodes = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeType === 1 ? (/^(UL|OL|PRE|P)$/.test(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT) });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim()) nodes.push(n);
  return nodes;
}

function DocView({ text, diff }) {
  const box = useRef(null);
  const id = useRef({}).current;
  const texts = useMemo(() => newDocTexts(text, diff), [text, diff]);
  useEffect(() => {
    if (!texts.size || !box.current) return undefined;
    const ranges = [];
    let first = null;
    for (const el of box.current.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, td, th')) {
      const nodes = ownTexts(el);
      if (!nodes.length || !isNewText(nodes.map((n) => n.data).join(''), texts)) continue;
      const r = document.createRange();
      r.setStart(nodes[0], 0);
      r.setEnd(nodes.at(-1), nodes.at(-1).data.length);
      ranges.push(r);
      first ||= el;
    }
    paintMarks(id, ranges);
    first?.scrollIntoView({ block: 'nearest' });
    return () => paintMarks(id, null);
  }, [texts, id]);
  return <div className="file-doc selectable" ref={box}><Markdown conversation text={text} className="ai-text chat-prose" /></div>;
}

/** 칸의 그림을 크게: 그 대화(보조 에이전트 칸에서 열었으면 그 칸)의 그림들을 앞뒤로 넘기고, 닫으면 칸도 보던 그림으로 */
function BigPicture({ request, onClose, onToast }) {
  const shared = useSharedPics(request.key);
  return <ChatPictures pics={request.pics || shared} shown={request} onToast={onToast} onClose={(x) => { onClose(); if (x.f.id !== request.file.id) turnFilePane(request.key, { file: x.f, source: x.source, row: x.row }); }} />;
}

/** request: lib/filePane.js 의 값 · onBack: 보조 에이전트 칸에서 열었으면 그 칸으로(없으면 단추 없음) */
export default function FilePane({ request, mode = 'dock', escActive = true, onClose, onBack = null, onToast }) {
  const { t } = useT();
  const { file, source, diff, line, asked } = request;
  const view = useFileView(file, source);
  const doc = isDocFile(file.name);
  const views = file.image ? [] : doc ? ['doc', 'source'] : diff ? ['diff', 'full'] : [];
  const [at, setAt] = useState(line ? (doc ? 'source' : 'full') : views[0] || 'full');
  const [jump, setJump] = useState(line);
  const [menu, setMenu] = useState(null);
  const [big, setBig] = useState(false);
  useEscape(() => (onBack || onClose)?.(), !!onClose && escActive, 0);
  const box = useRef(null);
  const pane = usePaneWidth('detail', box, mode, t('ai.filePane.title', { name: file.name }));
  usePaneReturn(box);
  const kind = view?.kind || 'loading';
  const fresh = useMemo(() => (kind === 'text' && at !== 'doc' ? newLineNumbers(view.text, diff) : null), [kind, view, diff, at]);
  const act = (fn) => { setMenu(null); Promise.resolve(fn(file)).catch((e) => onToast?.(e.message, null, 'error')); };
  const outs = view?.failed ? [] : [
    source.openApp && { id: 'app', icon: Icon.Out, text: t('chat.filePreview.openApp'), run: () => act(source.openApp) },
    source.reveal && { id: 'reveal', icon: Icon.Folder, text: t('chat.filePreview.reveal'), run: () => act(source.reveal) },
    source.save && { id: 'save', icon: Icon.Download, text: source.saveText || t('chat.filePreview.download'), run: () => act(source.save) },
  ].filter(Boolean);
  const size = view?.size;
  const diffOnly = at === 'diff' && !!diff;
  return (
    <Leave boxRef={box} as="aside" kind="side" className={`sinfo file-pane sinfo-${mode}`} style={pane.style} aria-label={t('ai.filePane.title', { name: file.name })}>
      {pane.handle}
      <div className={`sinfo-head pane-head${onBack ? ' back' : ''}`}>
        {onBack && <IconButton label={t('ai.filePane.back')} onClick={onBack}><Icon.Left size={16} /></IconButton>}
        <h2 title={file.path || file.name}>{file.name}</h2>
        {views.length > 0 && (
          <div className="pane-seg" role="group" aria-label={t('chat.filePreview.view')}>
            {views.map((v) => <button key={v} type="button" aria-pressed={at === v} onClick={() => { setJump(0); setAt(v); }}>{t(`ai.filePane.view.${v}`)}</button>)}
          </div>
        )}
        {source.copy && kind === 'text' && <IconButton label={t('ai.task.copy')} onClick={() => copyText(view.text).then((ok) => onToast?.(t(ok ? 'ai.task.copied' : 'ai.task.copyFailed'), null, ok ? undefined : 'error'))}><Icon.Copy size={15} /></IconButton>}
        {outs.length === 1 && <IconButton label={outs[0].text} onClick={outs[0].run}>{React.createElement(outs[0].icon, { size: 15 })}</IconButton>}
        {outs.length > 1 && <IconButton label={t('ai.filePane.out')} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.Out size={15} /></IconButton>}
        <IconButton label={t('ai.filePane.close')} onClick={onClose}><Icon.Close size={16} /></IconButton>
      </div>
      {menu && <Menu anchor={menu} align="right" width={200} label={t('ai.filePane.out')} onClose={() => setMenu(null)}>{outs.map((o) => <MenuItem key={o.id} icon={React.createElement(o.icon, { size: 15 })} onClick={o.run}>{o.text}</MenuItem>)}</Menu>}
      <FileAsks asked={asked} />
      <div className={`sinfo-scroll file-pane-body k-${diffOnly ? 'diff' : kind === 'text' ? at === 'doc' ? 'doc' : 'code' : kind}`} tabIndex={-1}>
        {diffOnly ? <DiffText text={diff} onLine={kind === 'text' ? (n) => { setJump(n); setAt('full'); } : null} />
          : !view ? <p className="hint"><LoadingText /></p>
          : kind === 'image' ? <button type="button" className="file-image" aria-label={t('ai.filePane.big')} onClick={() => setBig(true)}><img src={view.src} alt={file.name} draggable={false} /></button>
          : kind === 'pdf' ? <div className="file-pages">{view.pages.map((src, i) => <img key={i} src={src} alt={t('chat.filePreview.page', { name: file.name, n: i + 1 })} draggable={false} />)}</div>
          : kind === 'text' ? (at === 'doc' ? <DocView text={view.text} diff={diff} /> : <PreviewText key={jump} text={view.text} name={file.name} line={jump || (line ? view.line : 0)} end={jump === line ? view.end : jump} fresh={fresh} />)
          : view.failed ? <FileFail view={view} source={source} />
          : <div className="preview-empty"><Icon.Doc size={26} /><b>{file.name}</b>{size != null && <span>{fileSize(size)}</span>}<span>{sentenceLines(view.note || t('chat.filePreview.unsupported'))}</span></div>}
        {view?.note && kind !== 'none' && !diffOnly && <p className="hint">{view.note}</p>}
      </div>
      {big && <BigPicture request={request} onClose={() => setBig(false)} onToast={onToast} />}
    </Leave>
  );
}

// 받은 첨부 보기: 사진·PDF 는 풀어 둔 바이트로 만든 blob: 주소로, 텍스트는 글자로 보여 줍니다. 닫으면 주소를 지웁니다.
// 첨부는 열 때만 받습니다(폰에 미리 받아 두지 않음). 풀린 내용은 이 화면의 메모리에만 두고, 보기만 할 때는 파일로 쓰지 않습니다.
// 저장하거나 다른 앱으로 보내는 것은 오른쪽 위 공유 단추 하나로(DP-43, shareOut.jsx): 사진·PDF·글·동영상 모두. 폰에서 열 수 없는 형식은 가운데 [다른 앱으로 열기]도 둬요(C-014).
// 넘기는 것은 사람이 단추를 눌렀을 때 그 파일 하나뿐이고(받아 둔 곳은 공유 시트에서 고른 앱), 그때만 앱 캐시에 임시 파일을 써요.
// 임시 파일은 취소·실패면 바로, 넘긴 뒤에는 이 화면을 닫을 때 지우고, 남은 것은 다음 공유·앱 시작(10분 지난 것)·로그아웃(모두) 때 지워요.
// 사진은 공용 이미지 보기(ImageViewer.jsx)로: 어두운 바탕에 꽉 차게, 두 손가락으로 키우고 옮기고, 두 번 누르면 그 자리를 키워요.
// 글은 Mac 파일 칸(FilePane.jsx)처럼: Markdown 이면 [문서|원문], 고친 내용(file.diff)을 함께 받은 파일이면 [바뀐 곳|전체]. 이 차례에 새로 바뀐 곳은 초록 바탕이에요(@app/lib/newLines.js).
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { fileSize } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { Markdown } from '@app/lib/markdown.jsx';
import { diffRows } from '@app/lib/aiParts.js';
import { isNewText, newDocTexts, newLineNumbers } from '@app/lib/newLines.js';
import { Fence } from './Fence.jsx';
import ImageViewer, { ToMessage } from './ImageViewer.jsx';
import FileName from '@app/ui/FileName.jsx';
import { videoAttachment } from './videoLook.js';
import './fileList.css';
import { Icon, IconButton, SlideGroup, Spinner, haptic } from './parts.jsx';
import PartRing from '@app/components/PartRing.jsx';
import { useDarkBars } from './theme.js';
import { ShareButton, ShareFailed, useShareOut } from './shareOut.jsx';

const TEXT_MAX = 512 * 1024;
// Android 의 웹 화면은 PDF 를 틀 안에 그리지 못합니다.
const ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
const TEXT = /^(text\/|application\/(json|xml|x-yaml|yaml|javascript|x-sh))/;

export function viewKind(mime = '', name = '') {
  if (/^image\/(png|jpe?g|gif|webp|heic|heif)$/.test(mime)) return 'image';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (videoAttachment({ mime, name })) return 'video';
  if (TEXT.test(mime) || /\.(txt|md|csv|log|json|ya?ml|xml)$/i.test(name)) return 'text';
  return 'other';
}

// 긴 글은 나눠서 그려요: 한 번에 배치하면 62KB 에 100ms 넘게 멈춰 나타나는 움직임이 끊겼어요(2026-12-22 QA MO-03).
// 첫 조각(두 화면이 넘는 길이)은 바로, 나머지는 다 나타난 뒤 한 장면에 하나씩 아래에 붙여요. 아래에만 붙으니 읽던 자리는 그대로예요.
const CHUNK = 4000;
const OPEN_MS = 280; // .viewer 가 나타나는 시간(viewer-in .25s)보다 조금 길게
/** 글을 줄 끝에서만 끊어 조각으로(이어 붙이면 원래 글 그대로). 한 줄이 아주 길면 끊지 않아요(없는 줄바꿈이 생기지 않게). */
export function textChunks(text, size = CHUNK) {
  const out = [];
  for (let from = 0; from < text.length;) {
    const cut = from + size >= text.length ? -1 : text.indexOf('\n', from + size);
    const to = cut < 0 ? text.length : cut + 1;
    out.push(text.slice(from, to));
    from = to;
  }
  return out;
}
const LOOK = 2500; // 글자가 가장 작은 설정에서도 첫 화면을 넘는 길이
/** 나타나는 동안 보일 첫 조각의 앞부분: 문단 하나가 아주 길 때만 잘라요(그 한 문단을 배치하는 데 50ms 가 넘게 걸림, PP-03). 다 나타나면 온 조각이 같은 자리에 와요. */
export function firstLook(chunk) {
  if (chunk.length <= CHUNK + LOOK) return chunk;
  return chunk.slice(0, /[\uD800-\uDBFF]/.test(chunk[LOOK - 1]) ? LOOK - 1 : LOOK);
}
const TextChunk = memo(({ text }) => <span className="viewer-chunk">{text}</span>);
function LongText({ text }) {
  const chunks = useMemo(() => textChunks(text), [text]);
  const [n, setN] = useState(0); // 온전히 그린 조각 수. 0 이면 첫 조각의 앞부분만(나타나는 동안)
  useEffect(() => setN(0), [text]);
  useEffect(() => {
    if (n >= chunks.length) return undefined;
    if (!n) { const wait = setTimeout(() => setN(1), OPEN_MS); return () => clearTimeout(wait); }
    const next = requestAnimationFrame(() => setN(n + 1));
    return () => cancelAnimationFrame(next);
  }, [n, chunks]);
  return <pre className="viewer-text">{chunks.slice(0, n || 1).map((c, i) => <TextChunk key={i} text={n ? c : firstLook(c)} />)}</pre>;
}
/** 줄을 가리켜 열었을 때(답 글의 a.js:12·#L3-L9, Mac 의 PreviewText 와 같게): line~end 줄을 표시하고 화면 가운데로. 파일에 없는 줄이면 그냥 글 */
export function LineText({ text, line, end = line }) {
  const mark = useRef(null);
  const part = useMemo(() => {
    const lines = text.split('\n');
    if (!(line > 0 && line <= lines.length)) return null;
    const to = Math.min(lines.length, Math.max(line, end || line));
    const rows = (a) => (a.length ? `${a.join('\n')}\n` : '');
    return { before: rows(lines.slice(0, line - 1)), mark: rows(lines.slice(line - 1, to)), after: lines.slice(to).join('\n') };
  }, [text, line, end]);
  useEffect(() => { mark.current?.scrollIntoView?.({ block: 'center' }); }, [part]);
  if (!part) return <LongText text={text} />;
  return (
    <pre className="viewer-text">
      {part.before ? <span className="viewer-chunk">{part.before}</span> : null}
      <span ref={mark} className="viewer-chunk viewer-mark">{part.mark}</span>
      {part.after ? <span className="viewer-chunk">{part.after}</span> : null}
    </pre>
  );
}

/** 새로 바뀐 줄(fresh: 줄 번호 모음)을 초록 바탕으로(Mac 파일 칸의 .pv-row.fresh). 첫 표시를 화면 가운데로 */
export function FreshText({ text, fresh }) {
  const first = useRef(null);
  const runs = useMemo(() => {
    const out = [];
    text.split('\n').forEach((line, i) => { const on = fresh.has(i + 1); const last = out.at(-1); if (last && last.on === on) last.lines.push(line); else out.push({ on, lines: [line] }); });
    return out;
  }, [text, fresh]);
  useEffect(() => { first.current?.scrollIntoView?.({ block: 'center' }); }, [runs]);
  const lead = runs.findIndex((r) => r.on);
  return <pre className="viewer-text">{runs.map((r, i) => <span key={i} ref={i === lead ? first : undefined} className={`viewer-chunk${r.on ? ' viewer-fresh' : ''}`}>{`${r.lines.join('\n')}${i < runs.length - 1 ? '\n' : ''}`}</span>)}</pre>;
}

/** 고친 내용만(Mac 파일 칸의 [바뀐 곳], DiffText): 줄을 누르면 [전체]에서 그 줄로 */
function DiffJump({ text, onLine }) {
  const { t } = useT();
  const { rows, numbered } = useMemo(() => diffRows(text), [text]);
  return (
    <div className={`viewer-diff selectable${numbered ? ' numbered' : ''}`} role="table" aria-label={t('ai.parts.diffLabel')}>
      {rows.map((r, i) => {
        const n = r.kind === 'del' ? 0 : r.new;
        const cls = `viewer-diff-row ${r.kind}`;
        const inner = <>{numbered ? <span className="viewer-diff-gut" aria-hidden="true">{r.kind === 'hunk' ? '⋯' : (r.kind === 'del' ? r.old : r.new) || ''}</span> : null}<span className="viewer-diff-mark" aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span><span className="viewer-diff-text">{r.text || '\u200b'}</span></>;
        return n > 0 ? <button key={i} type="button" className={cls} role="row" onClick={() => onLine(n)}>{inner}</button> : <div key={i} className={cls} role="row">{inner}</div>;
      })}
    </div>
  );
}

// 문서 보기의 새로 바뀐 글: Mac 파일 칸(DocView)과 같이 글자 바탕(CSS 강조)이라 문서 모양을 건드리지 않아요
function ownTexts(el) {
  const nodes = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeType === 1 ? (/^(UL|OL|PRE|P)$/.test(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT) });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim()) nodes.push(n);
  return nodes;
}
function DocText({ text, diff }) {
  const box = useRef(null);
  const texts = useMemo(() => newDocTexts(text, diff), [text, diff]);
  useEffect(() => {
    if (!texts.size || !box.current || !globalThis.CSS?.highlights || typeof Highlight === 'undefined') return undefined;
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
    if (ranges.length) CSS.highlights.set('file-new', new Highlight(...ranges));
    first?.scrollIntoView?.({ block: 'nearest' });
    return () => CSS.highlights.delete('file-new');
  }, [texts]);
  return <div className="viewer-doc selectable" ref={box}><Markdown conversation text={text} className="ai-text chat-prose" /></div>;
}

/** 이 폰에서 열 수 없는 형식: 까닭과 [다른 앱으로 열기]. 동영상을 넘겨 보는 화면(ShotViewer.jsx)도 써요 */
export function Unplayable({ file, out: given }) {
  const { t } = useT();
  const own = useShareOut(given === undefined ? file : null);
  const out = given === undefined ? own : given;
  return (
    <div className="viewer-wait">
      <span className="empty-icon" aria-hidden="true"><Icon.Doc size={28} /></span>
      <p className="empty-title">{t('mobile.viewer.unsupported')}</p>
      {out ? <div className="empty-actions"><button type="button" className="btn primary" disabled={out.busy} onClick={out.go}><Icon.Share size={16} /> {t('mobile.viewer.share')}</button></div> : null}
    </div>
  );
}

/**
 * onMessage: 이 파일을 올린 메시지로 가기(채널의 사진·파일 모아보기에서 열었을 때)
 * file.line·end: 그 줄을 표시해 열어요 · file.diff: 이 파일을 고친 내용(있으면 [바뀐 곳|전체], Mac 파일 칸과 같음)
 */
export default function FileViewer({ file, root = null, onMessage = null, onClose }) {
  const { t } = useT();
  const kind = viewKind(file.blob?.type || file.mime, file.name);
  const [stuck, setStuck] = useState(false); // 이 폰이 풀 수 없는 형식의 동영상
  useEffect(() => setStuck(false), [file]);
  const cannotOpen = kind === 'other' || stuck || (kind === 'pdf' && ANDROID);
  useDarkBars(kind === 'video');
  const out = useShareOut(file);
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!(file.blob || file.bytes) || !['image', 'pdf', 'video'].includes(kind)) { setUrl(''); return; }
    const src = URL.createObjectURL(file.blob || new Blob([file.bytes], { type: kind === 'pdf' ? 'application/pdf' : kind === 'video' && !/^video\//.test(file.mime || '') ? 'video/mp4' : file.mime }));
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file, kind]);
  const text = useMemo(() => {
    if (!file.bytes || kind !== 'text') return '';
    const cut = file.bytes.length > TEXT_MAX;
    return new TextDecoder().decode(cut ? file.bytes.subarray(0, TEXT_MAX) : file.bytes) + (cut ? `\n\n${t('mobile.viewer.cut')}` : '');
  }, [file, kind, t]);
  // 보기 고르기(Mac FilePane 과 같은 처음 값): 줄을 가리켜 열면 원문·전체, 아니면 문서·바뀐 곳
  const doc = kind === 'text' && /\.(md|mdx|markdown)$/i.test(String(file.name || '')); // Mac FilePreview isDocFile 과 같음
  const diff = kind === 'text' && typeof file.diff === 'string' ? file.diff : '';
  const views = kind !== 'text' ? [] : doc ? ['doc', 'source'] : diff ? ['diff', 'full'] : [];
  const [picked, setPicked] = useState(null);
  const [jump, setJump] = useState(0); // [바뀐 곳]에서 누른 줄
  useEffect(() => { setPicked(null); setJump(0); }, [file]);
  const at = picked && views.includes(picked) ? picked : file.line > 0 ? (doc ? 'source' : 'full') : views[0] || 'full';
  const fresh = useMemo(() => (diff && at !== 'doc' && at !== 'diff' && text ? newLineNumbers(text, diff) : null), [diff, at, text]);
  const line = jump || file.line || 0;
  const size = file.size || file.bytes?.length;
  if (kind === 'image') return <ImageViewer src={file.loading ? '' : url} alt={file.name} subtitle={size ? fileSize(size) : ''} file={file} onMessage={onMessage} onClose={onClose} />;
  return (
    <div {...root} className={`viewer${kind === 'video' ? ' dark' : ''}`} role="dialog" aria-modal="true" aria-label={file.name}>
      <header className="bar viewer-bar">
        <div className="bar-side"><IconButton icon="Close" label={t('common.close')} close onClick={onClose} /></div>
        <div className="bar-title">
          <h1><FileName name={file.name} /></h1>
          {size ? <p>{fileSize(size)}</p> : null}
        </div>
        <div className="bar-side end"><ShareButton out={out} /></div>
      </header>
      {views.length && !file.loading ? (
        <div className="viewer-views">
          <SlideGroup variant="seat" className="seg" role="radiogroup" aria-label={t('chat.filePreview.view')}>
            {views.map((v) => <button key={v} type="button" role="radio" className={at === v ? 'on' : ''} aria-checked={at === v} onClick={() => { if (at !== v) { haptic('select'); setJump(0); setPicked(v); } }}><span>{t(`ai.filePane.view.${v}`)}</span></button>)}
          </SlideGroup>
        </div>
      ) : null}
      <div className={`viewer-body ${kind}`}>
        {file.loading ? <div className="viewer-wait">{file.part != null
          ? <span role="progressbar" aria-label={t('common.loading')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(file.part * 100)}><PartRing part={file.part} size={44} /></span>
          : <Spinner label={t('common.loading')} />}</div> : null}
        {!file.loading && kind === 'pdf' && !ANDROID ? <iframe src={url} title={file.name} /> : null}
        {/* 동영상(LEAD-UI-03): ▶ 를 눌러 들어온 화면이라 바로 틀어요(카카오톡·메시지와 같게) */}
        {!file.loading && kind === 'video' && !stuck && url ? <video src={`${url}#t=0.001`} controls autoPlay playsInline preload="auto" onError={() => setStuck(true)} aria-label={file.name} /> : null}
        {!file.loading && kind === 'text' ? (at === 'doc' ? <Fence where="file-doc" id={file.name}><DocText text={text} diff={diff} /></Fence>
          : at === 'diff' ? <DiffJump text={diff} onLine={(n) => { setJump(n); setPicked('full'); }} />
          : line > 0 ? <LineText key={line} text={text} line={line} end={jump ? jump : file.end} />
          : fresh?.size ? <FreshText text={text} fresh={fresh} /> : <LongText text={text} />) : null}
        {!file.loading && cannotOpen ? <Unplayable out={out} /> : null}
      </div>
      {onMessage ? <ToMessage onClick={onMessage} /> : null}
      <ShareFailed out={out} />
    </div>
  );
}

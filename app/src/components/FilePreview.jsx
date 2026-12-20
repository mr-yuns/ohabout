import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BusyButton, Icon, LoadingText, Modal, Tip } from '../ui.jsx';
import { fileSize } from '../lib/format.js';
import { thumbOf, thumbReady } from '../lib/fileSource.js';
import { imageShrunk, zoomLabel } from '../lib/previewZoom.js';
import { sentenceLines } from '../lib/lines.js';
import { highlightLines, langOfFile, langLabel } from '../lib/highlight.js';
import { Markdown } from '../lib/markdown.jsx';
import { useT } from '../lib/i18n.jsx';
import { failure, failureText } from '../lib/failure.js';

// 첨부 미리보기 창. 대화창(방 글·스레드·보내기 전 칩)과 "내 AI" 창이 함께 씁니다.
// - 이미지: 그림으로
// - PDF: 메인 프로세스가 쪽마다 그림으로 바꿔 준 것을 차례로 보여 줍니다(문서 안의 스크립트가 실행되지 않음)
// - 텍스트: 글자 그대로(HTML 로 해석되지 않음). 줄 번호 칸과 파일 종류에 맞는 문법 강조, Markdown 파일은 [문서]·[원문] 보기
// - 그 밖: 이름·크기와 "내려받기"만
export default function FilePreview({ file, messageId, onWorkspaceFile, source, onClose, onToast }) {
  const { t } = useT();
  const [view, setView] = useState(null); // null 이면 불러오는 중
  const [zoom, setZoom] = useState(false); // 이미지: 창에 맞춤 ↔ 원래 크기
  // 창에 맞추느라 그림이 줄어들었는지(원래 크기 > 보이는 크기). 이미 원래 크기로 보이는 작은 그림에는 확대 커서도 단추도 두지 않습니다.
  const [shrunk, setShrunk] = useState(false);
  const img = useRef(null);
  const measure = () => {
    const el = img.current;
    if (el && !zoom) setShrunk(imageShrunk({ naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight, width: el.clientWidth, height: el.clientHeight }));
  };
  useEffect(() => {
    if (zoom) return undefined;
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [zoom, view?.src]); // eslint-disable-line react-hooks/exhaustive-deps
  const canZoom = zoom || shrunk;
  const toggleZoom = () => { if (canZoom) setZoom((z) => !z); };
  useEffect(() => {
    let alive = true;
    setZoom(false);
    setShrunk(false);
    // 이미지는 목록에 쓰던 줄인 그림을 먼저 보이고, 큰 그림이 오면 바꿉니다.
    const quick = file.image && source.full ? thumbReady(source, file) : null;
    setView(quick ? { kind: 'image', src: quick } : null);
    const image = () => (source.full ? source.full(file).catch(() => thumbOf(source, file)) : thumbOf(source, file));
    const load = file.image ? image().then((src) => ({ kind: 'image', src })) : source.preview(file);
    load.then((r) => alive && setView(r)).catch((e) => alive && setView({ kind: 'none', failed: true, error: failure(e, 'chat.filePreview.cantPreview') }));
    return () => { alive = false; };
  }, [file.id, source]);
  const kind = view?.kind || 'loading';
  // 그림을 클립보드로: 저장하지 않고 바로 다른 곳에 붙여 넣을 수 있게. ⌘C(고른 글자가 없을 때)와 아래 막대의 [복사]가 같은 일을 합니다.
  const copyImage = () => window.room.copyImage(stillImage(img.current, view.src), /^data:image\/gif;/.test(view.src) ? view.src : '')
    .then(() => onToast?.(t('chat.filePreview.copied')))
    .catch((e) => onToast?.(e.message || t('chat.filePreview.copyFail'), null, 'error'));
  useEffect(() => {
    if (kind !== 'image') return undefined;
    // 편집 메뉴의 복사(⌘C)는 키 대신 copy 이벤트로 옵니다. 글자를 고르지 않았을 때만 그림을 복사합니다.
    const onCopy = (e) => {
      if (String(window.getSelection?.() || '').trim() || e.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      copyImage();
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [kind, view?.src]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = file.size ?? view?.size; // 폴더의 파일은 열어 본 뒤에야 크기를 압니다(열지 못하면 모름).
  return createPortal(
    <Modal bare size={`preview k-${kind}${zoom ? ' zoomed' : ''}`} title={t('chat.attachUi.previewOf', { name: file.name })} onClose={onClose}>
      <div className="preview-view">
        <div className="preview-body" tabIndex={-1}>
          {!view && <div className="preview-empty"><LoadingText /></div>}
          {/* 그림을 눌러도 바뀌지만(마우스), 같은 전환을 아래 막대의 단추로도 할 수 있습니다(키보드). 설명은 그 단추의 글자가 대신합니다. */}
          {kind === 'image' && <img ref={img} className={`preview-image${canZoom ? ' can-zoom' : ''}`} src={view.src} alt={file.name} draggable={false} onLoad={measure} onClick={toggleZoom} />}
          {kind === 'pdf' && <div className="preview-pages">{view.pages.map((src, i) => <img key={i} src={src} alt={t('chat.filePreview.page', { name: file.name, n: i + 1 })} draggable={false} />)}</div>}
          {kind === 'text' && <PreviewText text={view.text} name={file.name} line={view.line} end={view.end} />}
          {kind === 'none' && (
            <div className="preview-empty">
              <Icon.Doc size={30} />
              <b>{file.name}</b>
              {size != null && <span>{fileSize(size)}</span>}
              <span>{sentenceLines(view.note || failureText(t, view.error) || t('chat.filePreview.unsupported'))}</span>
            </div>
          )}
        </div>
        {view?.note && kind !== 'none' && <div className="preview-note"><Icon.Info size={14} /><span>{view.note}</span></div>}
        <div className="image-bar">
          <span className="image-name">{file.name}{size != null && <span className="preview-meta"> · {fileSize(size)}{kind === 'pdf' ? ` · ${t('chat.filePreview.pages', { total: view.total })}` : ''}</span>}</span>
          {kind === 'image' && canZoom && <button type="button" className="btn sm" aria-pressed={zoom} onClick={toggleZoom}>{zoomLabel(zoom)}</button>}
          {kind === 'image' && <Tip text={t('chat.filePreview.copyImage')} kbd="⌘C">{(id) => <BusyButton className="btn sm" aria-describedby={id} onClick={copyImage}><Icon.Copy size={14} />{t('chat.room.copy')}</BusyButton>}</Tip>}
          {source.openApp && !view?.failed && <BusyButton className="btn sm" onClick={() => source.openApp(file).catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Out size={14} />{t('chat.filePreview.openApp')}</BusyButton>}
          {source.reveal && !view?.failed && <BusyButton className="btn sm" onClick={() => source.reveal(file).catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Folder size={14} />{t('chat.filePreview.reveal')}</BusyButton>}
          {onWorkspaceFile && messageId && <button type="button" className="btn sm" onClick={() => { onClose(); onWorkspaceFile({ messageId, fileId: file.id }); }}><Icon.Clip size={14} />{t('chat.attachUi.workAttach')}</button>}
          {source.save && !(view?.failed && source.reveal) && <BusyButton className="btn sm" onClick={() => source.save(file).catch((e) => onToast?.(e.message, null, 'error'))}><Icon.Download size={14} />{source.saveText || t('chat.filePreview.download')}</BusyButton>}
          <button className="btn sm" data-autofocus onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}

// 클립보드에 넣을 정지 그림: PNG·JPEG 는 그대로, GIF·WebP 는 보이는 장면을 PNG 로 그려서(메인 프로세스의 그림 읽기가 PNG·JPEG 만 읽음).
function stillImage(el, src) {
  if (/^data:image\/(png|jpeg);/.test(src) || !el?.naturalWidth) return src;
  const canvas = document.createElement('canvas');
  canvas.width = el.naturalWidth;
  canvas.height = el.naturalHeight;
  canvas.getContext('2d').drawImage(el, 0, 0);
  return canvas.toDataURL('image/png');
}

// 글자 미리보기: 줄 번호 칸(복사에는 섞이지 않음)과 파일 종류에 맞는 문법 강조. 줄 번호(line~end)를 받으면 그 줄을 표시하고 창 가운데로 옮깁니다
// ("조사한 곳"의 파일:42, 답 글의 a.js:12·#L3-L9). Markdown 파일은 처음에 문서로 보이고(줄을 가리킬 때는 원문) [원문]으로 바꿀 수 있습니다.
export const PREVIEW_LINES_MAX = 20000; // 이보다 줄이 많으면 줄 칸 없이 글자 그대로(화면이 느려지지 않게)
function PreviewText({ text, name = '', line = 0, end = line }) {
  const { t } = useT();
  const mark = useRef(null);
  const md = /\.(md|mdx|markdown)$/i.test(name);
  const [doc, setDoc] = useState(md && !line);
  useEffect(() => { if (!doc) mark.current?.scrollIntoView({ block: 'center' }); }, [text, line, doc]);
  const lines = useMemo(() => (text.split('\n').length > PREVIEW_LINES_MAX ? null : highlightLines(text, langOfFile(name))), [text, name]);
  const lang = langOfFile(name);
  const bar = (md || lang) && (
    <div className="preview-text-bar">
      {lang && <span className="code-lang">{langLabel(lang)}</span>}
      {md && <div className="pv-toggle" role="group" aria-label={t('chat.filePreview.view')}>
        <button type="button" className="btn sm" aria-pressed={doc} onClick={() => setDoc(true)}>{t('chat.filePreview.doc')}</button>
        <button type="button" className="btn sm" aria-pressed={!doc} onClick={() => setDoc(false)}>{t('chat.filePreview.source')}</button>
      </div>}
    </div>
  );
  if (doc) return <>{bar}<div className="preview-doc selectable"><Markdown conversation text={text} className="ai-text chat-prose" /></div></>;
  if (!lines) return <>{bar}<pre className="preview-text selectable">{text}</pre></>;
  const from = line > 0 && line <= lines.length ? line : 0;
  const to = from ? Math.min(lines.length, Math.max(from, end || from)) : 0;
  return (
    <>{bar}
      <div className="preview-code selectable" role="table" aria-label={t('chat.filePreview.contentOf', { name })} style={{ '--num-w': `${String(lines.length).length + 1}ch` }}>
        {lines.map((toks, i) => {
          const n = i + 1;
          const on = from && n >= from && n <= to;
          return (
            <div key={i} role="row" className={`pv-row${on ? ' mark' : ''}`} ref={on && n === from ? mark : undefined}>
              <span className="pv-num" aria-hidden="true">{n}</span>
              <span className="pv-line">{toks.length ? toks.map((t, j) => (t.type ? <span key={j} className={`tok-${t.type}`}>{t.text}</span> : t.text)) : '\u200b'}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

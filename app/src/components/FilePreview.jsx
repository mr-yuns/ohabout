import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, IconButton, LoadFail, LoadingText, Modal } from '../ui.jsx';
import { authorLabelIn } from '../../core/botName.mjs';
import { fileSize, whenText } from '../lib/format.js';
import { forgetFulls, fullOf, fullReady, leaveFull, lookOf, lookReady, onThisMac, thumbOf, thumbReady } from '../lib/fileSource.js';
import { videoFile } from '../lib/shots.js';
import { useThreadFiles } from '../lib/threadFiles.js';
import { useShotStrip } from '../lib/shotStrip.js';
import { NO_ENDS, useShotTurn } from '../lib/useShotTurn.js';
import { dataPics, picCell } from '../lib/agentPics.js';
import { imageLong, fitSize, imageShrunk, zoomLabel } from '../lib/previewZoom.js';
import { copyText } from '../lib/copy.js';
import { sentenceLines } from '../lib/lines.js';
import { highlightLines, langOfFile, langLabel } from '../lib/highlight.js';
import { ImageOpener, Markdown } from '../lib/markdown.jsx';
import { useT } from '../lib/i18n.jsx';
import { failWhy, failure } from '../lib/failure.js';
import { previewKind } from '../../electron/previewKind.mjs';
import './filePane.css';

// 첨부 미리보기 창. 대화창(방 글·스레드·보내기 전 칩)과 "내 AI" 창이 함께 씁니다.
// - 이미지: 그림으로
// - 동영상(채널·다이렉트 메시지): ▶ 를 눌러 연 창이라 바로 틀어요. 이 Mac 이 풀 수 없는 형식이면 이름과 "내려받기"만
// - PDF: 메인 프로세스가 쪽마다 그림으로 바꿔 준 것을 차례로 보여 줍니다(문서 안의 스크립트가 실행되지 않음)
// - 텍스트: 글자 그대로(HTML 로 해석되지 않음). 줄 번호 칸과 파일 종류에 맞는 문법 강조, Markdown 파일은 [문서]·[원문] 보기
// - 그 밖: 이름·크기와 "내려받기"만
// 에이전트 대화의 그림·붙여 둔 첨부처럼 글이 없는 것은 PicturePreview 로 같은 창에서 넘겨요.
// 채널·다이렉트 메시지의 사진·동영상은 ShotPreview 로 열어, 같은 창에서 앞뒤 사진으로 넘겨요(←·→, 양옆 단추, 트랙패드. lib/shotStrip.js).
const BESIDE_MS = 80;
/** 글이나 PDF 로 열릴 파일인지: 불러오는 동안에도 같은 너비로 열어, 다 받은 뒤 창이 줄거나 늘지 않게 해요 */
export const opensWide = (file, source) => !file.image && !!(source.copy || file.documentRef || ['text', 'pdf'].includes(previewKind(file)));
export const isDocFile = (name) => /\.(md|mdx|markdown)$/i.test(String(name || ''));
/** 그림이 아닌 파일을 읽어 와요 → { kind: 'video', blob, size } | source.preview 의 모습 */
export async function readFileView(file, source) {
  if (!source.video || !videoFile(file)) return source.preview(file);
  const { bytes, mime } = await source.video(file);
  return { kind: 'video', size: bytes.length, blob: new Blob([bytes], { type: /^video\//.test(mime || '') ? mime : 'video/mp4' }) };
}
const drawnOf = (source, file) => (file.image ? thumbReady(source, file) : source.ready?.(file));
/** 파일을 읽어 온 모습({ kind: 'image'|'video'|'pdf'|'text'|'none', … }). null 이면 불러오는 중. 오른쪽 파일 칸(FilePane.jsx)도 함께 씁니다. wait 이면 아직 읽지 않아요(▶ 를 누르기 전의 동영상). beside: 옆 장이라 지금 장보다 조금 뒤에 받아요. 'ready' 면 이미 받아 둔 작은 그림만 보이고 넘어온 뒤에 받아요 */
export function useFileView(file, source, wait = false, beside = false) {
  const [view, setView] = useState(null);
  const hold = useRef({ here: !beside }).current; // 큰 그림은 지금 보는 장부터 줄이고, 지나간 장은 줄이지 않아요
  hold.here = !beside;
  const later = beside === 'ready';
  const got = useRef(null); // 다 읽은 파일: 옆 장이 되거나 돌아와도 그대로 둬요
  useEffect(() => {
    if (wait || (got.current?.id === file.id && got.current.source === source)) return undefined;
    got.current = null;
    let alive = true;
    // 이미지는 목록에 쓰던 줄인 그림을 먼저 보이고, 큰 그림이 오면 바꿉니다.
    const done = file.image && source.full ? fullReady(source, file) : null;
    if (done) { void fullOf(source, file, hold); setView({ kind: 'image', src: done }); return undefined; }
    const quick = file.image && source.full ? thumbReady(source, file) : null;
    const drawn = source.full ? null : drawnOf(source, file); // 원본이 따로 없는 그림: 대화에 이미 그렸으면 그것부터
    const first = quick ? { kind: 'image', src: quick, small: true } : null;
    setView(first || (drawn ? { kind: 'image', src: drawn } : null)); // small: 줄인 그림(원본이 아님. [복사]할 때 원본을 받아요)
    if (later) return undefined;
    const image = () => (source.full ? fullOf(source, file, hold).then((src) => ({ src }), () => alive && thumbOf(source, file).then((src) => ({ src, small: true }))) : thumbOf(source, file).then((src) => ({ src })));
    // again: [다시 시도]. 다시 읽는 동안 실패 자리는 그대로예요
    const read = () => (file.image ? image().then((v) => ({ kind: 'image', ...v })) : readFileView(file, source))
      .then((r) => { if (alive) { got.current = { id: file.id, source }; setView(r); } }, (e) => { if (alive) setView({ kind: 'failed', failed: true, error: failure(e, 'chat.filePreview.cantPreview'), again: read }); });
    const soon = beside ? setTimeout(read, BESIDE_MS) : read();
    return () => { alive = false; leaveFull(source, file, hold); if (beside) clearTimeout(soon); };
  }, [file.id, source, wait, later]); // eslint-disable-line react-hooks/exhaustive-deps
  return useDecoded(view, file, source);
}

/** 큰 그림은 다 푼 뒤에 바꿔 끼워요: 창이 커지는 도중에 원본을 풀면 그동안 화면이 멈춰요(1600x2400 에서 133ms). 그 전에는 보이던 것(대화의 작은 그림이나 불러오는 중)을 그대로 둬요. */
function useDecoded(view, file, source) {
  const [done, setDone] = useState(null);
  const shown = useRef(null);
  const src = view?.kind === 'image' ? view.src : null;
  // 대화에 이미 보이는 그림은 풀려 있어 바로 보여요
  const wait = !!src && src !== done && src !== drawnOf(source, file);
  useEffect(() => {
    if (!wait) return undefined;
    let alive = true;
    pictureOf(src).then(() => { if (alive) setDone(src); });
    return () => { alive = false; };
  }, [src, wait]);
  if (!wait) shown.current = view;
  return shown.current;
}

/** 파일을 읽지 못함: 까닭은 할 일이 있을 때만(파일이 없음·너무 큼), 단추는 [다시 시도] 하나. 다시 해도 같은 것(지워짐·열 수 없는 그림)은 까닭만. 큰 창과 오른쪽 파일 칸이 같이 써요 */
export function FileFail({ view, source }) {
  const { t } = useT();
  return <LoadFail local={onThisMac(source)} error={view.error} why={failWhy(t, view.error)} onRetry={view.again} />;
}

function PlayVideo({ blob, name, here, picked, onBad }) {
  const [src, setSrc] = useState('');
  const video = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  useLayoutEffect(() => { if (!here) video.current?.pause?.(); }, [here]); // 넘기면 멈추고, 돌아와도 저절로 틀지 않아요
  // 틀면 초점도 동영상으로(스페이스로 바로 멈추게). Tab 으로 고른 단추에 있으면 그대로 둬요
  useLayoutEffect(() => { if (src && here && !picked.current) video.current?.focus?.({ preventScroll: true }); }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
  return src ? <video ref={video} className="preview-video" src={src} controls autoPlay={here} playsInline controlsList="nodownload noremoteplayback" disablePictureInPicture aria-label={name} onError={onBad} /> : null;
}

/** ▶ 를 누르기 전의 동영상(넘겨 온 것): 글에 담겨 온 첫 장면과 ▶ */
function VideoLook({ file, source, busy, onPlay }) {
  const { t } = useT();
  const [look, setLook] = useState(() => lookReady(source, file));
  useEffect(() => {
    let alive = true;
    lookOf(source, file).then((got) => { if (alive) setLook(got); }, () => {});
    return () => { alive = false; };
  }, [file.id, source]);
  return (
    <div className="preview-look">
      {look ? <img src={look.src} alt="" draggable={false} /> : null}
      <button type="button" className="video-play" aria-busy={busy || undefined} aria-label={t('chat.attachUi.videoOf', { name: file.name, size: file.size != null ? fileSize(file.size) : '' })} onClick={() => { if (!busy) onPlay(); }}>{busy ? <i className="spin" aria-hidden="true" /> : <Icon.Play size={26} />}</button>
    </div>
  );
}

const FIT_REST = 110; // styles.css .preview-image 의 max-height 에서 빼는 높이
/** 창에 맞출 때 그림이 쓸 수 있는 자리 */
function fitRoom(el) {
  const page = el.closest('.turning') && el.closest('.shot-page');
  return { width: (page || el.parentNode).offsetWidth, height: page ? page.offsetHeight : window.innerHeight - FIT_REST };
}

// 파일 하나의 내용. here: 지금 보는 장(넘기는 줄의 앞뒤 장은 미리 받아 두기만 함) · play: 동영상을 바로 틂
// later: 옆 장일 때 받지 않고 이미 받아 둔 작은 그림만 보여요
// asDoc: Markdown 을 문서로 볼지(null 이면 줄을 가리킬 때만 원문) · onState: 머리 줄이 쓸 지금 모습 { view, kind, canZoom, big, img }
function PreviewPane({ file, source, here = true, later = false, play = true, picked, zoom: flipped, asDoc = null, toggleZoom, onState }) {
  const { t } = useT();
  const [opened, setOpened] = useState(play);
  const wait = !opened && !!source.video && videoFile(file);
  const view = useFileView(file, source, wait, !here && (later ? 'ready' : true));
  // 창에 맞추느라 그림이 줄어들었는지(원래 크기 > 보이는 크기). 이미 원래 크기로 보이는 작은 그림에는 확대 커서도 단추도 두지 않습니다.
  const [shrunk, setShrunk] = useState(false);
  // 세로로 아주 긴 그림(긴 화면 갈무리)은 폭에 맞춰 열고 아래로 굴려 봐요. 전환 단추는 거꾸로 [창에 맞춤]부터.
  const [long, setLong] = useState(false);
  // 창에 다 들어가는 그림은 어느 쪽으로도 바꿀 것이 없어요(창을 키워 다 들어가게 된 때도)
  const zoom = shrunk && (long ? !flipped : flipped);
  const img = useRef(null);
  const measure = () => {
    const el = img.current;
    if (!el) return;
    const { naturalWidth, naturalHeight } = el;
    const room = fitRoom(el);
    setLong(imageLong({ naturalWidth, naturalHeight, height: room.height }));
    setShrunk(imageShrunk({ naturalWidth, naturalHeight, ...(zoom ? fitSize({ naturalWidth, naturalHeight, ...room }) : { width: el.clientWidth, height: el.clientHeight }) }));
  };
  useEffect(() => {
    if (!zoom) measure(); // 크게 바뀐 것만으로는 다시 재지 않아요: 1px 차이로 두 모습이 서로를 부르며 맴돌지 않게(창 크기를 바꾸거나 그림을 새로 받으면 재요)
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [zoom, view?.src]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setShrunk(false); setLong(false); }, [file.id, source]);
  const canZoom = shrunk;
  const [stuck, setStuck] = useState(null); // 이 Mac 이 풀 수 없는 형식의 동영상(그 내용)
  const film = !!source.video && videoFile(file);
  const kind = view?.kind === 'video' && stuck === view.blob ? 'none' : view?.kind || (film ? 'video' : 'loading');
  useLayoutEffect(() => { if (here) onState({ view, kind, canZoom, big: zoom, long, img }); }, [here, view, kind, canZoom, zoom, long]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {!view && (film ? <VideoLook file={file} source={source} busy={opened} onPlay={() => setOpened(true)} /> : <div className="preview-empty"><LoadingText /></div>)}
      {/* 그림을 눌러도 바뀌지만(마우스), 같은 전환을 머리 줄의 단추로도 할 수 있습니다(키보드). 설명은 그 단추의 이름이 대신합니다. */}
      {kind === 'image' && <img ref={img} className={`preview-image${canZoom ? ' can-zoom' : ''}${zoom ? ' big' : ''}${long ? ' long' : ''}`} src={view.src} alt={file.name} draggable={false} onLoad={measure} onClick={toggleZoom} />}
      {kind === 'video' && view && <PlayVideo blob={view.blob} name={file.name} here={here} picked={picked} onBad={() => setStuck(view.blob)} />}
      {kind === 'pdf' && <div className="preview-pages">{view.pages.map((src, i) => <img key={i} src={src} alt={t('chat.filePreview.page', { name: file.name, n: i + 1 })} draggable={false} />)}</div>}
      {kind === 'text' && <PreviewText text={view.text} name={file.name} line={view.line} end={view.end} asDoc={isDocFile(file.name) && (asDoc ?? !view.line)} />}
      {kind === 'failed' && <FileFail view={view} source={source} />}
      {kind === 'none' && (
        <div className="preview-empty">
          <Icon.Doc size={30} />
          <span>{sentenceLines(view.note || t('chat.filePreview.unsupported'))}</span>
        </div>
      )}
    </>
  );
}

const SEEK_BAR = 26; // 동영상 재생 막대(자리를 옮기는 줄)의 높이. 단추 줄은 그 위예요
/** 지금 장의 동영상을 틀거나 멈춰요(누르고 있는 동안에는 한 번만). 아직 틀지 않은 것이면 ▶ 를 누른 것과 같아요. → 지금 장이 동영상인지 */
function playOrPause(root, held) {
  const page = root?.querySelector('.shot-page:not([inert])') || root;
  const video = page?.querySelector('.preview-video');
  if (video) { if (held) return true; if (video.paused) void video.play()?.catch?.(() => {}); else video.pause(); return true; }
  const play = page?.querySelector('.video-play');
  if (!held) play?.click();
  return !!play;
}
/** 초점이 이 창에 있는지: 위에 설정이나 단축키 창이 떠 있으면 글쇠도 ⌘C 도 그 창의 것이에요 */
const holdsFocus = (root) => { const el = document.activeElement; return !el || el === document.body || !!root?.closest('.modal')?.contains(el); };

/**
 * ←·→ 로 넘기기(step 이 있을 때). 동영상을 보는 중에도 넘기고, 재생 막대를 눌러 초점이 거기 있을 때만 막대가 재생 자리를 옮겨요.
 * 스페이스: 동영상이면 재생·멈춤(macOS 의 보기 창과 같게). Tab 으로 고른 단추에서는 그 단추를 눌러요.
 * → picked: 사람이 Tab 으로 초점을 옮겼는지(ref)
 */
function useViewKeys(root, step, id) {
  const picked = useRef(false);
  useEffect(() => { picked.current = false; }, [id]);
  useEffect(() => {
    let seeking = false; // 재생 막대가 초점을 가졌는지: 막대는 <video> 안쪽이라 밖에서는 동영상으로만 보여요
    const inFilm = () => { const el = document.activeElement; return el?.tagName === 'VIDEO' && !!root.current?.contains(el); };
    const mine = () => holdsFocus(root.current);
    const onDown = (e) => { const el = e.target; picked.current = false; seeking = el?.tagName === 'VIDEO' && e.clientY > el.getBoundingClientRect().bottom - SEEK_BAR; };
    const onKey = (e) => {
      if (e.key === 'Tab') { picked.current = true; requestAnimationFrame(() => { seeking = inFilm() && !document.activeElement.matches(':focus'); }); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === ' ' && !picked.current) { if (mine() && playOrPause(root.current, e.repeat)) stop(); return; }
      const dir = !step ? 0 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!dir || (seeking && inFilm()) || !mine()) return;
      stop();
      step(dir);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); };
  }, [root, step]);
  return picked;
}

/**
 * 대화의 사진·동영상을 앞뒤로 넘겨 보는 창. start: 누른 것 { key, m, f }(lib/shots.js shotsOf 의 줄) · list: 넘겨 볼 차례
 * ends: 그쪽 글을 더 받는 함수 { prev, next }(없으면 null) · newest·whole·seen·lost: lib/useShotTurn.js
 */
export function ShotPreview({ start, list, ends = NO_ENDS, newest = false, whole = true, seen = null, lost = null, source, members = null, onWorkspaceFile, onClose, onToast }) {
  const turn = useShotTurn({ start, list, ends, newest, whole, seen, lost, onEmpty: onClose, onFail: (e) => onToast?.(e.message, null, 'error') });
  const { m } = turn.now;
  useThreadFiles(window.room, m); // 채널에도 올린 사본이면 답글이 남아 있는지 물어요(지워졌으면 목록에서 빠짐)
  return <FilePreview file={turn.now.f} messageId={m.meta?.threadFiles?.reply ?? m.id} turn={turn} source={source} members={members} onWorkspaceFile={onWorkspaceFile} onClose={onClose} onToast={onToast} />;
}

/**
 * 글 없이 그림만 앞뒤로 넘겨 보는 창(에이전트 대화의 그림, 붙여 둔 첨부, 한 글의 그림). start: 누른 것 · list: 넘겨 볼 차례 { key, f, source? }(source: 그 그림을 읽는 법, 없으면 창의 source)
 * whole: 목록이 전부인지(아니면 '3 / 12' 를 두지 않음) · onClose(보던 줄): 닫을 때
 * 닫으면 보던 그림의 작은 칸(area 안의 data-pic)으로 가요. 넘기지 않았거나 그 칸이 화면에 없으면 연 자리 그대로예요
 */
export function PicturePreview({ start, list, whole = true, source = null, area = '[data-pics]', onClose, ...rest }) {
  const turn = useShotTurn({ start, list, ends: NO_ENDS, whole });
  const [place] = useState(() => document.activeElement?.closest?.(area) || null);
  const seen = useRef(start);
  seen.current = turn.now;
  useEffect(() => () => {
    if (seen.current.f.id !== start.f.id) requestAnimationFrame(() => picCell(place, seen.current)?.focus()); // 창이 연 자리로 돌려준 뒤에
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <FilePreview file={turn.now.f} source={turn.now.source || source} turn={turn} onClose={() => onClose(turn.now)} {...rest} />;
}

const inText = { inline: true };
/** 메시지·문서의 글에 든 그림(data 주소)을 누르면 크게, 같은 글의 그림끼리 넘겨요. 에이전트 대화는 그 대화의 그림들과 함께 AgentFiles.jsx 가 열어요 */
export function TextPictures({ onToast, children }) {
  const [open, setOpen] = useState(null); // { start, list }
  const show = useCallback((src, name, _row, text) => setOpen(dataPics(text, src, name)), []);
  return (
    <ImageOpener.Provider value={show}>
      {children}
      {open && <PicturePreview {...open} source={inText} area=".selectable" onClose={() => setOpen(null)} onToast={onToast} />}
    </ImageOpener.Provider>
  );
}

const NOTHING = { view: null, kind: 'loading', canZoom: false, big: false, long: false, img: { current: null } };
export default function FilePreview({ file, messageId, onWorkspaceFile, source, onClose, onToast, turn = null, members = null }) {
  const { t } = useT();
  const [{ view, kind, canZoom, big, long, img }, setState] = useState(NOTHING);
  const [asDoc, setAsDoc] = useState(null); // Markdown 보기: 문서 ↔ 원문. 고르기 전에는 null
  const [zoomed, setZoomed] = useState(''); // 보기를 바꾼 그림(파일 번호). 이미지: 창에 맞춤 ↔ 원래 크기
  const zoom = zoomed === file.id;
  const toggleZoom = () => { if (canZoom) setZoomed(zoom ? '' : file.id); };
  const root = useRef(null);
  const { box, slots, step, moving } = useShotStrip(turn);
  useEffect(() => { if (!moving) setZoomed((id) => (id === file.id ? id : '')); }, [file.id, moving]); // 밀려나는 그림은 다 지나간 뒤에 풀어요
  const first = useRef(file.id); // ▶ 를 눌러 연 동영상만 바로 틀어요
  useEffect(() => { if (first.current !== file.id) first.current = ''; }, [file.id]);
  const picked = useViewKeys(root, turn ? step : null, file.id);
  useEffect(() => forgetFulls, []); // 넘기는 동안 기억하던 큰 그림
  // 넘길 것이 없으면 그림에 맞춘 창으로. 한 번 넓힌 창은 보는 사이 줄이지 않아요
  const [turning, setTurning] = useState(!!(turn?.can.prev || turn?.can.next));
  if (!turning && (turn?.can.prev || turn?.can.next)) setTurning(true);
  // 끝에 닿아 누르던 단추가 사라졌거나 넘긴 동영상이 초점을 잃었으면 [닫기]로(초점이 창 밖으로 나가지 않게)
  useLayoutEffect(() => {
    const el = document.activeElement;
    if (turn && (!root.current?.closest('.modal')?.contains(el) || el.closest('[inert]'))) root.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true });
  }, [file.id, !turn?.can.prev, !turn?.can.next]); // eslint-disable-line react-hooks/exhaustive-deps
  // 창을 키워 다 들어가면 전환 단추가 사라져요: 그 단추에 있던 초점은 [닫기]로
  useLayoutEffect(() => { if (!canZoom && document.activeElement === document.body) root.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true }); }, [canZoom]);
  // 그림을 클립보드로: 저장하지 않고 바로 다른 곳에 붙여 넣을 수 있게. ⌘C(고른 글자가 없을 때)와 머리 줄의 [이미지 복사]가 같은 일을 합니다.
  const copyOriginal = async () => {
    let [src, el] = [view.src, img.current];
    if (view.small) { src = await fullOf(source, file); el = await pictureOf(src); }
    await window.room.copyImage(stillImage(el, src), /^data:image\/gif;/.test(src) ? src : '');
  };
  const copyImage = () => copyOriginal()
    .then(() => onToast?.(t('chat.filePreview.copied')))
    .catch((e) => onToast?.(e.message || t('chat.filePreview.copyFail'), null, 'error'));
  useEffect(() => {
    if (kind !== 'image') return undefined;
    // 편집 메뉴의 복사(⌘C)는 키 대신 copy 이벤트로 옵니다. 글자를 고르지 않았을 때만 그림을 복사합니다.
    const onCopy = (e) => {
      if (!holdsFocus(root.current) || String(window.getSelection?.() || '').trim() || e.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      copyImage();
    };
    document.addEventListener('copy', onCopy);
    return () => document.removeEventListener('copy', onCopy);
  }, [kind, view?.src]); // eslint-disable-line react-hooks/exhaustive-deps
  const copyOutput = () => copyText(view.text).then((ok) => onToast?.(t(ok ? 'ai.task.copied' : 'ai.task.copyFailed'), null, ok ? undefined : 'error'));
  const run = (fn) => () => Promise.resolve(fn(file)).catch((e) => onToast?.(e.message, null, 'error'));
  const size = file.size ?? view?.size; // 폴더의 파일은 열어 본 뒤에야 크기를 압니다(열지 못하면 모름).
  const text = kind === 'text';
  const wide = opensWide(file, source);
  const doc = text && isDocFile(file.name) && (asDoc ?? !view.line);
  const lang = text ? langOfFile(file.name) : '';
  const about = [turn && turn.nth, turn?.now.m && authorLabelIn(turn.now.m, members, t), turn?.now.m && whenText(turn.now.m.createdAt), lang && langLabel(lang), size != null && fileSize(size), kind === 'pdf' && t('chat.filePreview.pages', { total: view.total })].filter(Boolean).join(' · ');
  return createPortal(
    <Modal bare size={`preview${turning ? ' turning' : ''} k-${kind}${wide ? ' wide' : ''}${big ? ' zoomed' : ''}${long ? ' long' : ''}`} title={t('chat.attachUi.previewOf', { name: file.name })} onClose={onClose}>
      <div ref={root} className="preview-view">
        {/* 그림·동영상·문서·긴 출력이 같은 머리 한 줄: 왼쪽에 이름과 그 아래 정보, 오른쪽에 할 일과 닫기. 자리는 종류가 달라도 같아요 */}
        <header className="preview-head">
          <span className="image-name" aria-live={turn ? 'polite' : undefined}><b title={file.path || file.name}>{file.name}</b>{about && <><span className="sr-only"> · </span><span className="preview-meta">{about}</span></>}</span>
          {text && isDocFile(file.name) && (
            <div className="pane-seg" role="group" aria-label={t('chat.filePreview.view')}>
              <button type="button" aria-pressed={doc} onClick={() => setAsDoc(true)}>{t('chat.filePreview.doc')}</button>
              <button type="button" aria-pressed={!doc} onClick={() => setAsDoc(false)}>{t('chat.filePreview.source')}</button>
            </div>
          )}
          {kind === 'image' && canZoom && <IconButton label={zoomLabel(big)} aria-pressed={big} active={big} onClick={toggleZoom}><Icon.Expand size={16} /></IconButton>}
          {kind === 'image' && <IconButton label={t('chat.filePreview.copyImage')} shortcut="⌘C" onClick={copyImage}><Icon.Copy size={16} /></IconButton>}
          {text && source.copy && <IconButton label={t('ai.task.copy')} onClick={copyOutput}><Icon.Copy size={16} /></IconButton>}
          {onWorkspaceFile && messageId && <IconButton label={t('chat.attachUi.workAttach')} onClick={() => { onClose(); onWorkspaceFile({ messageId, fileId: file.id, name: file.name }); }}><Icon.Clip size={16} /></IconButton>}
          {source.openApp && !view?.failed && <IconButton label={t('chat.filePreview.openApp')} onClick={run(source.openApp)}><Icon.Out size={16} /></IconButton>}
          {source.reveal && !view?.failed && <IconButton label={t('chat.filePreview.reveal')} onClick={run(source.reveal)}><Icon.Folder size={16} /></IconButton>}
          {source.save && !(view?.failed && source.reveal) && <IconButton label={source.saveText || t('chat.filePreview.download')} onClick={run(source.save)}><Icon.Download size={16} /></IconButton>}
          <IconButton label={t('common.close')} data-autofocus onClick={onClose}><Icon.Close size={16} /></IconButton>
        </header>
        {turn ? (
          <div className="preview-body" tabIndex={-1}>
            <div ref={box} className="shot-strip">
              {slots.map((x) => (
                <div key={x.key} className="shot-page" inert={x.key !== turn.now.key}>
                  <PreviewPane file={x.f} source={x.source || source} here={x.key === turn.now.key} later={!x.m} play={first.current === x.f.id} picked={picked} zoom={zoomed === x.f.id} toggleZoom={toggleZoom} onState={setState} />
                </div>
              ))}
            </div>
            {turn.can.prev && <button type="button" className="shot-turn prev" aria-label={t('chat.filePreview.prev')} aria-busy={turn.seeking === -1 || undefined} onClick={() => step(-1)}>{turn.seeking === -1 ? <i className="spin" aria-hidden="true" /> : <Icon.Left size={20} />}</button>}
            {turn.can.next && <button type="button" className="shot-turn next" aria-label={t('chat.filePreview.next')} aria-busy={turn.seeking === 1 || undefined} onClick={() => step(1)}>{turn.seeking === 1 ? <i className="spin" aria-hidden="true" /> : <Icon.Right size={20} />}</button>}
          </div>
        ) : <div className="preview-body" tabIndex={-1}><PreviewPane file={file} source={source} picked={picked} zoom={zoom} asDoc={asDoc} toggleZoom={toggleZoom} onState={setState} /></div>}
        {view?.note && kind !== 'none' && <div className="preview-note"><Icon.Info size={14} /><span>{view.note}</span></div>}
      </div>
    </Modal>,
    document.body,
  );
}

async function pictureOf(src) {
  const el = new Image();
  el.src = src;
  await el.decode().catch(() => {}); // 읽지 못한 그림은 stillImage 가 그대로 넘기고, 복사하는 쪽이 거절해요
  return el;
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
// asDoc: Markdown 을 문서로 그려요(고르는 단추는 창·칸의 머리에) · fresh: 이 차례에 새로 바뀐 줄 번호 모음
export function PreviewText({ text, name = '', line = 0, end = line, asDoc = false, fresh = null }) {
  const { t } = useT();
  const mark = useRef(null);
  useEffect(() => { if (!asDoc) mark.current?.scrollIntoView({ block: 'center' }); }, [text, line, asDoc]);
  const lines = useMemo(() => (text.split('\n').length > PREVIEW_LINES_MAX ? null : highlightLines(text, langOfFile(name))), [text, name]);
  const at = !line && fresh?.size ? Math.min(...fresh) : 0; // 표시한 줄이 없으면 새로 바뀐 첫 줄로
  if (asDoc) return <div className="preview-doc file-doc selectable"><Markdown conversation text={text} className="ai-text chat-prose" /></div>;
  if (!lines) return <pre className="preview-text selectable">{text}</pre>;
  const from = line > 0 && line <= lines.length ? line : 0;
  const to = from ? Math.min(lines.length, Math.max(from, end || from)) : 0;
  return (
    <div className="preview-code selectable" role="table" aria-label={t('chat.filePreview.contentOf', { name })} style={{ '--num-w': `${String(lines.length).length + 1}ch` }}>
      {lines.map((toks, i) => {
        const n = i + 1;
        const on = from && n >= from && n <= to;
        return (
          <div key={i} role="row" className={`pv-row${on ? ' mark' : fresh?.has(n) ? ' fresh' : ''}`} ref={(on && n === from) || n === at ? mark : undefined}>
            <span className="pv-num" aria-hidden="true">{n}</span>
            <span className="pv-line">{toks.length ? toks.map((t, j) => (t.type ? <span key={j} className={`tok-${t.type}`}>{t.text}</span> : t.text)) : '\u200b'}</span>
          </div>
        );
      })}
    </div>
  );
}

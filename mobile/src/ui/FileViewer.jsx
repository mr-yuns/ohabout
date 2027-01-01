// 받은 첨부 보기: 사진·PDF 는 풀어 둔 바이트로 만든 blob: 주소로, 텍스트는 글자로 보여 줍니다. 닫으면 주소를 지웁니다.
// 첨부는 열 때만 받습니다(폰에 미리 받아 두지 않음). 풀린 내용은 이 화면의 메모리에만 두고, 보기만 할 때는 파일로 쓰지 않습니다.
// 저장하거나 다른 앱으로 보내는 것은 오른쪽 위 공유 단추 하나로(DP-43, shareOut.jsx): 사진·PDF·글·동영상 모두. 폰에서 열 수 없는 형식은 가운데 [다른 앱으로 열기]도 둬요(C-014).
// 넘기는 것은 사람이 단추를 눌렀을 때 그 파일 하나뿐이고(받아 둔 곳은 공유 시트에서 고른 앱), 그때만 앱 캐시에 임시 파일을 써요.
// 임시 파일은 취소·실패면 바로, 넘긴 뒤에는 이 화면을 닫을 때 지우고, 남은 것은 다음 공유·앱 시작(10분 지난 것)·로그아웃(모두) 때 지워요.
// 사진은 공용 이미지 보기(ImageViewer.jsx)로: 어두운 바탕에 꽉 차게, 두 손가락으로 키우고 옮기고, 두 번 누르면 그 자리를 키워요.
import React, { memo, useEffect, useMemo, useState } from 'react';
import { fileSize } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import ImageViewer, { ToMessage } from './ImageViewer.jsx';
import FileName from '@app/ui/FileName.jsx';
import { videoAttachment } from './videoLook.js';
import './fileList.css';
import { Icon, IconButton, Spinner } from './parts.jsx';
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

/** onMessage: 이 파일을 올린 메시지로 가기(채널의 사진·파일 모아보기에서 열었을 때) */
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
      <div className={`viewer-body ${kind}`}>
        {file.loading ? <div className="viewer-wait">{file.part != null
          ? <span role="progressbar" aria-label={t('common.loading')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(file.part * 100)}><PartRing part={file.part} size={44} /></span>
          : <Spinner label={t('common.loading')} />}</div> : null}
        {!file.loading && kind === 'pdf' && !ANDROID ? <iframe src={url} title={file.name} /> : null}
        {/* 동영상(LEAD-UI-03): ▶ 를 눌러 들어온 화면이라 바로 틀어요(카카오톡·메시지와 같게) */}
        {!file.loading && kind === 'video' && !stuck && url ? <video src={`${url}#t=0.001`} controls autoPlay playsInline preload="auto" onError={() => setStuck(true)} aria-label={file.name} /> : null}
        {!file.loading && kind === 'text' ? <LongText text={text} /> : null}
        {!file.loading && cannotOpen ? <Unplayable out={out} /> : null}
      </div>
      {onMessage ? <ToMessage onClick={onMessage} /> : null}
      <ShareFailed out={out} />
    </div>
  );
}

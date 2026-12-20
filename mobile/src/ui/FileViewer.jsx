// 받은 첨부 보기: 사진·PDF 는 풀어 둔 바이트로 만든 blob: 주소로, 텍스트는 글자로 보여 줍니다. 닫으면 주소를 지웁니다.
// 첨부는 열 때만 받습니다(폰에 미리 받아 두지 않음). 풀린 내용은 이 화면의 메모리에만 두고, 보기만 할 때는 파일로 쓰지 않습니다.
// 폰에서 열 수 없는 형식은 [다른 앱으로 열기]로 OS 공유 시트에 넘겨요(C-014, 아이폰·안드로이드 같은 길: bridge/shareFile.js).
// 넘기는 것은 사람이 단추를 눌렀을 때 그 파일 하나뿐이고(받아 둔 곳은 공유 시트에서 고른 앱), 그때만 앱 캐시에 임시 파일을 써요.
// 임시 파일은 취소·실패면 바로, 넘긴 뒤에는 이 화면을 닫을 때 지우고, 남은 것은 다음 공유·앱 시작(10분 지난 것)·로그아웃(모두) 때 지워요.
// 사진은 공용 이미지 보기(ImageViewer.jsx)로: 어두운 바탕에 꽉 차게, 두 손가락으로 키우고 옮기고, 두 번 누르면 그 자리를 키워요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fileSize } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import ImageViewer from './ImageViewer.jsx';
import { canShareFiles, shareFile } from '../bridge/shareFile.js';
import { Icon, IconButton, Spinner } from './parts.jsx';

const TEXT_MAX = 512 * 1024;
// Android 의 웹 화면은 PDF 를 틀 안에 그리지 못합니다.
const ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
const TEXT = /^(text\/|application\/(json|xml|x-yaml|yaml|javascript|x-sh))/;

export function viewKind(mime = '', name = '') {
  if (/^image\/(png|jpe?g|gif|webp|heic|heif)$/.test(mime)) return 'image';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (TEXT.test(mime) || /\.(txt|md|csv|log|json|ya?ml|xml)$/i.test(name)) return 'text';
  return 'other';
}

/**
 * OS 공유 시트로 넘길 파일(순수): 공유 플러그인을 쓸 수 있는 폰 앱(canShare)이고 받은 내용이 있으면 { name, bytes }, 아니면 null.
 * 웹 화면이나 플러그인이 아직 동기화되지 않은 앱에서는 null 이라 단추가 보이지 않아요.
 */
export function shareFileOf(file, canShare = canShareFiles()) {
  if (!canShare || file?.loading || !(file?.blob || file?.bytes)) return null;
  return { name: file.name || 'attachment', file };
}
// 넘길 바이트: 풀어 둔 바이트가 있으면 그대로, 사진처럼 blob 만 있으면 읽어서
export async function shareBytes(file) {
  if (file?.bytes instanceof Uint8Array) return file.bytes;
  return new Uint8Array(await file.blob.arrayBuffer());
}

export default function FileViewer({ file, onClose }) {
  const { t } = useT();
  const kind = viewKind(file.blob?.type || file.mime, file.name);
  const cannotOpen = kind === 'other' || (kind === 'pdf' && ANDROID);
  const shareable = useMemo(() => (cannotOpen ? shareFileOf(file) : null), [file, cannotOpen]);
  const [shareFailed, setShareFailed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const cleanup = useRef(null); // 다른 앱으로 넘긴 임시 파일 지우기(닫을 때)
  useEffect(() => () => { cleanup.current?.(); cleanup.current = null; }, [file]);
  const share = async () => {
    if (sharing) return;
    setShareFailed(false);
    setSharing(true);
    try {
      cleanup.current?.();
      cleanup.current = null;
      const out = await shareFile({ name: shareable.name, bytes: await shareBytes(shareable.file) });
      if (out.shared) cleanup.current = out.cleanup; // 사람이 공유 시트를 닫으면(취소) 알리지 않아요
    } catch {
      setShareFailed(true);
    } finally {
      setSharing(false);
    }
  };
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!(file.blob || file.bytes) || !['image', 'pdf'].includes(kind)) { setUrl(''); return; }
    const src = URL.createObjectURL(file.blob || new Blob([file.bytes], { type: kind === 'pdf' ? 'application/pdf' : file.mime }));
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file, kind]);
  const text = useMemo(() => {
    if (!file.bytes || kind !== 'text') return '';
    const cut = file.bytes.length > TEXT_MAX;
    return new TextDecoder().decode(cut ? file.bytes.subarray(0, TEXT_MAX) : file.bytes) + (cut ? `\n\n${t('mobile.viewer.cut')}` : '');
  }, [file, kind, t]);
  const size = file.size || file.bytes?.length;
  if (kind === 'image') return <ImageViewer src={file.loading ? '' : url} alt={file.name} subtitle={size ? fileSize(size) : ''} waitText={t('mobile.viewer.opening')} onClose={onClose} />;
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={file.name}>
      <header className="bar viewer-bar">
        <div className="bar-side"><IconButton icon="Close" label={t('common.close')} close onClick={onClose} /></div>
        <div className="bar-title">
          <h1>{file.name}</h1>
          {size ? <p>{fileSize(size)}</p> : null}
        </div>
        <div className="bar-side end" />
      </header>
      <div className={`viewer-body ${kind}`}>
        {file.loading ? <div className="viewer-wait" role="status"><Spinner /><p>{t('mobile.viewer.opening')}</p></div> : null}
        {!file.loading && kind === 'pdf' && !ANDROID ? <iframe src={url} title={file.name} /> : null}
        {!file.loading && kind === 'text' ? <pre className="viewer-text">{text}</pre> : null}
        {!file.loading && cannotOpen ? (
          <div className="viewer-wait">
            <span className="empty-icon" aria-hidden="true"><Icon.Doc size={28} /></span>
            <p className="empty-title">{t('mobile.viewer.unsupported')}</p>
            <p className="empty-text">{t(kind === 'pdf' ? (shareable ? 'mobile.viewer.pdfAndroidElsewhere' : 'mobile.viewer.pdfAndroid') : shareable ? 'mobile.viewer.openElsewhere' : 'mobile.viewer.openOnMac')}</p>
            {shareable ? <div className="empty-actions"><button type="button" className="btn primary" disabled={sharing} onClick={share}><Icon.Share size={16} /> {t('mobile.viewer.share')}</button></div> : null}
            {shareFailed ? <p className="inline-error" role="alert">{t('mobile.viewer.shareFailed')}</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

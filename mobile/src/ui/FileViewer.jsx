// 받은 첨부 보기: 사진·PDF 는 풀어 둔 바이트로 만든 blob: 주소로, 텍스트는 글자로 보여 줍니다. 닫으면 주소를 지웁니다.
// 첨부는 열 때만 받습니다(폰에 미리 받아 두지 않음). 풀린 내용은 이 화면의 메모리에만 있고 파일로 쓰지 않습니다.
// 사진은 공용 이미지 보기(ImageViewer.jsx)로: 어두운 바탕에 꽉 차게, 두 손가락으로 키우고 옮기고, 두 번 누르면 그 자리를 키워요.
import React, { useEffect, useMemo, useState } from 'react';
import { fileSize } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import ImageViewer from './ImageViewer.jsx';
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

export default function FileViewer({ file, onClose }) {
  const { t } = useT();
  const kind = viewKind(file.blob?.type || file.mime, file.name);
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
        {!file.loading && (kind === 'other' || (kind === 'pdf' && ANDROID)) ? (
          <div className="viewer-wait">
            <span className="empty-icon" aria-hidden="true"><Icon.Doc size={28} /></span>
            <p className="empty-title">{t('mobile.viewer.unsupported')}</p>
            <p className="empty-text">{t(kind === 'pdf' ? 'mobile.viewer.pdfAndroid' : 'mobile.viewer.openOnMac')}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

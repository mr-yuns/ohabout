import React, { useEffect, useRef, useState } from 'react';
import { Icon, IconButton, RetryButton } from '../ui.jsx';
import { addDraftFiles, retryDraftFile } from '../lib/draftUploads.js';
import { FILE_MAX, FILES_PER_MESSAGE, fileSize, intlLocale } from '../lib/format.js';
import { mergeDraftFiles } from '../lib/roomCache.js';
import { attachNotice } from '../lib/attachNotice.js';
import { thumbOf, thumbReady } from '../lib/fileSource.js';
import FilePreview from './FilePreview.jsx';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';

// 입력칸의 첨부 부분. 대화창 입력칸과 "내 AI" 입력칸이 같은 부품을 씁니다.
// source(lib/fileSource.js)만 다릅니다: 방에 올리는 것(roomFiles) / 이 Mac 에만 두는 것(aiFiles).

/** 첨부 상태와 동작: 파일 고르기 창, 붙여넣기(⌘V), 끌어다 놓기가 모두 여기로 옵니다. */
// keep: 붙여 둔 파일 목록을 바깥에 맡깁니다({ initial, onChange }). 내 AI 입력칸은 방을 바꾸거나 창을 닫아도 붙인 파일을 남기므로,
// 창이 내려갈 때 정리하지 않고 목록을 넘겨줍니다(파일은 이미 앱 전용 폴더에 있음).
// 채널의 첨부는 keep.memo가 초안 키별로 올리기와 재시도를 관리합니다.
// keep.adopt(파일): 맡기지 않은 경우, 올리는 사이 다른 곳(source)으로 옮겼으면 원래 곳의 목록에 넣어 둡니다. 없으면 그 파일을 정리합니다.
export function useAttach(source, keep = null) {
  const [files, setFiles] = useState(() => keep?.initial || []); // 붙여 두고 아직 보내지 않은 첨부 { id, name, size, image }
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const held = useRef([]);
  held.current = files;
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const draft = keep?.memo;
  const draftKey = keep?.key;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { keepRef.current?.onChange?.(files); }, [files]);
  // 방을 바꾸거나 창을 닫으면, 붙여만 두고 보내지 않은 파일을 정리합니다(이 Mac 에 둔 것만 해당). 바깥에 맡긴 목록은 그대로 둡니다.
  useEffect(() => () => { if (!keepRef.current) for (const f of held.current) source.discard?.(f); }, [source]);
  // 올리기 한 번: 시작할 때의 곳(source)과 맡길 곳을 붙잡아 두고, 끝났을 때 그곳으로 보냅니다.
  async function upload(job) {
    const src = sourceRef.current;
    const k = keepRef.current;
    setUploading(n => n + 1);
    let got = [];
    try {
      got = await job(src);
    } finally {
      setUploading(n => n - 1);
      if (mounted.current && sourceRef.current === src) add(got);
      else if (k?.adopt) got.forEach(f => k.adopt(f));
      else for (const f of got) src.discard?.(f);
    }
    return got;
  }

  // source 가 한도를 따로 정하면(개선 요청: 하나에 100MB) 그 값을 씁니다.
  const maxBytes = source.maxBytes ?? FILE_MAX;
  const maxFiles = source.maxFiles ?? FILES_PER_MESSAGE;
  function add(list) {
    setFiles(cur => mergeDraftFiles(cur, list).slice(0, maxFiles));
  }
  // 한 번에 여러 개를 붙일 때 빠진 파일을 이유별로 모아 마지막에 한 번에 알립니다(서로 덮어쓰지 않게).
  // 형식·크기 때문에 빠진 파일은 자리를 차지하지 않으므로 그 뒤의 파일이 이어서 붙습니다.
  async function addLocal(fileList, picker = false) {
    const all = [...fileList];
    if (!all.length) return;
    setError('');
    if (draft) {
      const notice = await addDraftFiles(draft, draftKey, source, all);
      if (mounted.current && keepRef.current?.key === draftKey) setError(notice);
      return;
    }
    const big = [];
    const over = [];
    const problems = [];
    let free = Math.max(0, maxFiles - held.current.length);
    for (const f of all) {
      if (!mounted.current || sourceRef.current !== source) return;
      if (f.size > maxBytes) { big.push(f.name); continue; }
      // check: source 가 형식 같은 것을 더 확인합니다(문제가 있으면 안내 문장).
      const problem = source.check?.(f);
      if (problem) { problems.push(problem); continue; }
      if (free <= 0) { over.push(f.name); continue; }
      try {
        const name = f.name && f.name !== 'image.png' ? f.name : tNow('chat.attachUi.pasted', { time: new Date().toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) });
        // keepFile: 보낼 때까지 큰 파일을 메모리에 읽어 두지 않고 File 만 들고 있습니다(개선 요청의 동영상).
        await upload(async (src) => [await src.upload({ name, mime: f.type || 'application/octet-stream', ...(src.keepFile ? { file: f } : { bytes: await f.arrayBuffer() }) })]);
        free -= 1;
      } catch (e) {
        problems.push(e.message);
      }
    }
    if (mounted.current && sourceRef.current === source) setError(attachNotice({ maxBytes, maxFiles, big, over, problems }));
  }
  async function pick() {
    setError('');
    // pickLocal: 파일 고르기 창을 화면에서 열고, 고른 파일은 끌어다 놓은 것과 같게 다룹니다.
    if (draft || source.pickLocal) {
      const list = await pickLocalFiles(source.accept);
      if (!mounted.current || keepRef.current?.key !== draftKey || sourceRef.current !== source) return;
      return addLocal(list, true);
    }
    try {
      let dropped = [];
      await upload(async (src) => {
        const list = await src.pick(Math.max(0, maxFiles - held.current.length));
        const fit = list.slice(0, Math.max(0, maxFiles - held.current.length));
        dropped = list.slice(fit.length);
        for (const f of dropped) src.discard?.(f);
        return fit;
      });
      if (dropped.length) setError(attachNotice({ maxBytes, maxFiles, over: dropped.map((f) => f.name) }));
    } catch (e) {
      setError(e.message);
    }
  }
  return {
    source, files, upload, uploading: uploading + (keep?.pending || 0), error, dragging, addLocal, pick, add,
    failures: keep?.failures || [],
    uploads: keep?.uploads || [],
    // 올리는 중인 첨부 하나 그만두기: 끝나도 붙이지 않고, 이미 올라간 조각은 메인이 버립니다.
    cancelUpload: (id) => { if (draft?.cancel(draftKey, id)) source.cancelDraft?.(id); },
    retry: id => retryDraftFile(draft, draftKey, source, id),
    removeFailure: id => draft.forgetFailure(draftKey, id),
    remove: (f) => { draft?.forgetFiles(draftKey, new Set([f.id])); setFiles((cur) => cur.filter((x) => x.id !== f.id)); source.discard?.(f); },
    // 보낸 뒤(또는 방을 바꿀 때) 칩을 비웁니다. 보낸 파일은 이미 넘어갔으니 정리하지 않습니다.
    reset: (sent) => {
      if (draft && sent) {
        const ids = new Set(sent.map(f => f.id));
        draft.forgetFiles(draftKey, ids);
        if (keepRef.current?.key === draftKey) setFiles(cur => cur.filter(f => !ids.has(f.id)));
      } else { held.current = []; setFiles([]); }
      if (!draft || keepRef.current?.key === draftKey) setError('');
    },
    // 바깥에 맡겨 둔 목록으로 바꿉니다(방을 바꿔 다른 방의 붙인 파일을 보일 때).
    restore: (list) => { held.current = list || []; setFiles(list || []); setError(''); },
    // 입력칸을 감싼 곳에 펼쳐 넣는 끌어다 놓기 처리
    dragProps: {
      onDragOver: (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDragging(true); } },
      onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
      onDrop: (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setDragging(false); addLocal(e.dataTransfer.files); } },
    },
    // 입력칸(textarea)의 onPaste 에 넣습니다. 그림·파일을 붙여넣으면 첨부로 붙습니다.
    onPaste: (e) => {
      const got = [...(e.clipboardData?.files || [])];
      if (!got.length) return;
      // 표·문서 앱(Excel·Numbers·Word 등)에서 글을 복사하면 그 글을 그린 그림도 함께 옵니다. 글이 있고 파일이 그 그림 하나뿐이면
      // 그림을 붙이지 않고 글을 붙입니다(기본 동작). Finder 에서 파일을 복사하면 글은 그 파일 이름이라 파일로 붙입니다.
      const text = (e.clipboardData?.getData('text/plain') || '').trim();
      if (text && got.length === 1 && /^image\//.test(got[0].type) && text !== got[0].name) return;
      e.preventDefault();
      // 브라우저·다른 앱에서 GIF 를 복사하면 화면에는 정지 그림(PNG)만 옵니다. 클립보드에 GIF 원본이 있으면 그것을 붙여 움직이게 합니다.
      const still = got.length === 1 && /^image\/(png|tiff)$/.test(got[0].type);
      if (!still || !window.room.clipboardGif) { addLocal(got); return; }
      window.room.clipboardGif()
        .then((bytes) => addLocal(bytes?.length ? [new File([bytes], `${(got[0].name || 'image').replace(/\.[^.]*$/, '')}.gif`, { type: 'image/gif' })] : got))
        .catch(() => addLocal(got));
    },
  };
}

// 화면에서 파일 고르기 창을 엽니다. 창을 닫기만 하면 빈 목록입니다.
function pickLocalFiles(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (accept) input.accept = accept;
    input.addEventListener('change', () => resolve([...(input.files || [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

function Thumb({ source, f, className }) {
  const [src, setSrc] = useState(() => thumbReady(source, f));
  useEffect(() => {
    let alive = true;
    setSrc(thumbReady(source, f));
    thumbOf(source, f).then((url) => alive && setSrc(url)).catch(() => {});
    return () => { alive = false; };
  }, [f.id, source]);
  return src ? <img className={className} src={src} alt="" draggable={false} /> : <Icon.Doc size={20} />;
}

// 이보다 많이 붙이면 첨부 칸의 높이를 묶고 개수·모두 빼기 줄을 보입니다.
export const ATTACH_MANY = 6;

// 파일 이름의 확장자(타일 아래 회색 글). 없거나 너무 길면 비웁니다.
const extOf = (name = '') => (/\.([^./\s]{1,8})$/.exec(name)?.[1] || '').toUpperCase();

/**
 * 보내기 전 첨부 타일(Claude 입력칸과 같은 모양): 입력칸 위에 정사각형 타일로 줄지어 보입니다.
 * 이미지는 잘리지 않게 통째로, 그 밖의 파일은 아이콘·이름(두 줄까지)·확장자와 크기. 누르면 미리보기가 열리고,
 * 오른쪽 위 × 는 올리거나 포커스할 때 보이며 그것으로 뺍니다. 올리는 중인 것도 같은 타일에 진행 표시와 취소 × 를 둡니다.
 */
export function AttachChips({ attach, onToast }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null);
  if (!attach.files.length && !attach.uploading && !attach.failures.length) return null;
  // 많이 붙이면(내 AI 는 100개까지) 타일이 입력칸 위를 다 덮지 않게, 높이를 두 줄 남짓으로 묶어 그 안에서 스크롤하고 위에 개수와 "모두 빼기"를 둡니다.
  const many = attach.files.length > ATTACH_MANY || attach.files.filter(f => f.posted).length > 3;
  return (
    <div className={`attach-row${many ? ' many' : ''}`}>
      {many && (
        <div className="attach-head">
          <span>{t('chat.attachUi.count', { n: attach.files.length })}</span>
          {/* 올리는 중에는 끕니다(끝난 파일이 뒤늦게 다시 붙지 않게) */}
          <button type="button" className="link-btn" disabled={attach.uploading > 0} title={attach.uploading > 0 ? t('chat.attachUi.noRemoveWhileUploading') : undefined} onClick={() => [...attach.files].forEach((f) => attach.remove(f))}>{t('chat.attachUi.removeAll')}</button>
        </div>
      )}
      {attach.files.map((f) => {
        const label = f.size != null ? `${f.name} · ${fileSize(f.size)}` : f.name;
        if (f.posted) {
          const origin = [f.posted.author, new Date(f.posted.at).toLocaleString(intlLocale()), '#' + f.posted.messageId].join(' · ');
          return (
            <div key={f.id} className="attach-tile is-file is-posted">
              <button type="button" className="attach-open" title={label + ' · ' + origin} onClick={() => setViewing(f)}>
                <span className="file-name">{f.name}</span>
                <span className="attach-size">{origin}</span>
              </button>
              <button type="button" className="attach-x" aria-label={t('chat.attachUi.removeOf', { name: f.name })} onClick={() => attach.remove(f)}><Icon.Close size={12} /></button>
            </div>
          );
        }
        const ext = extOf(f.name);
        return (
          <div key={f.id} className={`attach-tile${f.image ? ' is-image' : ' is-file'}`}>
            <button type="button" className="attach-open" title={label} aria-label={t('chat.attachUi.previewOf', { name: label })} onClick={() => setViewing(f)}>
              {f.image ? <Thumb className="attach-thumb" source={attach.source} f={f} /> : (
                <>
                  <Icon.Doc size={18} />
                  <span className="attach-name">{f.name}</span>
                  <span className="attach-size">{[ext, f.size != null ? fileSize(f.size) : ''].filter(Boolean).join(' · ')}</span>
                </>
              )}
            </button>
            <button type="button" className="attach-x" title={t('chat.poll.remove')} aria-label={t('chat.attachUi.removeOf', { name: f.name })} onClick={() => attach.remove(f)}><Icon.Close size={12} /></button>
          </div>
        );
      })}
      {attach.failures.map(f => (
        <div key={f.uploadId} className="attach-failed" role="group" aria-label={t('chat.attachUi.uploadFailed', { name: f.name })}>
          <Icon.Info size={14} />
          <div className="attach-failed-text"><strong>{f.name}</strong><span>{f.error}</span></div>
          <RetryButton aria-label={t('chat.attachUi.retryOf', { name: f.name })} onClick={() => attach.retry(f.uploadId)}>{t('common.retry')}</RetryButton>
          <IconButton label={t('chat.attachUi.removeOf', { name: f.name })} onClick={() => attach.removeFailure(f.uploadId)}><Icon.Close size={12} /></IconButton>
        </div>
      ))}
      {attach.uploads.map((u) => (
        <div key={u.uploadId} className="attach-tile loading" role="group" aria-label={t('chat.attachUi.uploadingOf', { name: u.name })} title={u.name}>
          <span className="attach-busy"><i className="spin sm" aria-hidden="true" />{t('chat.poll.uploadingTile')}</span>
          <span className="attach-name">{u.name}</span>
          <button type="button" className="attach-x" title={t('chat.attachUi.cancelUpload')} aria-label={t('chat.attachUi.cancelUploadOf', { name: u.name })} onClick={() => attach.cancelUpload(u.uploadId)}><Icon.Close size={12} /></button>
        </div>
      ))}
      {attach.uploading > attach.uploads.length && (
        <div className="attach-tile loading" role="status"><span className="attach-busy"><i className="spin sm" aria-hidden="true" />{attach.source.busyText}</span></div>
      )}
      {viewing && <FilePreview file={viewing} source={attach.source} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}

/** 클립 버튼 */
export function AttachButton({ attach, disabled, onDone }) {
  const { t } = useT();
  return (
    <button className="tool-btn icon" onClick={() => attach.pick().finally(() => onDone?.())} disabled={disabled || attach.uploading > 0} aria-label={t('composer.menuAttach')} title={attach.source.pickTitle}>
      <Icon.Clip size={16} />
    </button>
  );
}

/** 파일을 끌어 올렸을 때 입력칸 위에 뜨는 안내 */
export function DropHint({ attach }) {
  return attach.dragging ? <div className="drop-hint"><Icon.Clip size={16} />{attach.source.dropHint}</div> : null;
}

function FileImage({ f, source, onOpen }) {
  const { t } = useT();
  const [src, setSrc] = useState(() => thumbReady(source, f));
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0); // 실패 칩을 누르면 다시 받습니다(잠깐 끊겼거나 열쇠를 맞추던 중이었을 수 있음).
  useEffect(() => {
    let alive = true;
    thumbOf(source, f).then((url) => alive && setSrc(url)).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [f.id, source, tries]);
  if (failed) return (
    <button type="button" className="file-chip muted" title={t('chat.attachUi.reloadOf', { name: f.name })} aria-label={t('chat.attachUi.reloadFailedOf', { name: f.name })} onClick={() => { setFailed(false); setSrc(null); setTries((n) => n + 1); }}>
      <span className="att-retry"><Icon.Refresh size={13} />{t('common.retry')}</span><span className="file-name">{f.name}</span><span className="file-size">{t('chat.attachUi.loadFailed')}</span>
    </button>
  );
  return (
    <button className="att-image" disabled={!src} aria-busy={!src || undefined} title={src ? f.name : t('chat.attachUi.loadingOf', { name: f.name })} onClick={onOpen}>
      {src ? <img src={src} alt={f.name} draggable={false} onError={() => setFailed(true)} /> : <span className="att-loading">{f.name}</span>}
    </button>
  );
}

/** 글에 붙은 이미지와 파일(방 글·스레드·내 AI 기록). 이미지는 작게 보여 주고, 누르면 미리보기 창이 열립니다. */
export function MessageFiles({ files, messageId, onWorkspaceFile, source, onToast }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null);
  return (
    <div className="attachments">
      {files.map((f) => (source.canOpen && !source.canOpen(f) ? (
        <span key={f.id} className="file-chip muted"><Icon.Doc size={16} /><span className="file-name">{f.name}</span><span className="file-size">{t('chat.attachUi.noPreview')}</span></span>
      ) : f.image ? <FileImage key={f.id} f={f} source={source} onOpen={() => setViewing(f)} /> : (
        <button key={f.id} className="file-chip" title={f.name} onClick={() => setViewing(f)}>
          <Icon.Doc size={16} /><span className="file-name">{f.name}</span>{f.size != null && <span className="file-size">{fileSize(f.size)}</span>}
        </button>
      )))}
      {viewing && <FilePreview messageId={messageId} onWorkspaceFile={onWorkspaceFile} file={viewing} source={source} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}

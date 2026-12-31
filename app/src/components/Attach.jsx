import React, { useEffect, useRef, useState } from 'react';
import { Icon, PictureRetry } from '../ui.jsx';
import FileName from '../ui/FileName.jsx';
import { failWhy, settled } from '../lib/failure.js';
import { sentenceLines } from '../lib/lines.js';
import { addDraftFiles, addEach, retryDraftFile } from '../lib/draftUploads.js';
import { FILE_MAX, FILES_PER_MESSAGE, extOf, fileSize, dateText } from '../lib/format.js';
import { mergeDraftFiles } from '../lib/roomCache.js';
import { imageBox, lookOf, lookReady, noteImageSize, onThisMac, thumbOf, thumbReady } from '../lib/fileSource.js';
import { groupShots, shotFile, videoFile, videoTime } from '../lib/shots.js';
import FilePreview, { PicturePreview } from './FilePreview.jsx';
import { useT } from '../lib/i18n.jsx';
import { NEW } from '../lib/outbox.js';
import { useFit } from '../lib/videoFit.js';
import PartRing from './PartRing.jsx';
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
      const tell = (why) => { if (mounted.current && keepRef.current?.key === draftKey) setError(why); };
      tell(await addDraftFiles(draft, draftKey, source, all, tell));
      return;
    }
    const gone = () => !mounted.current || sourceRef.current !== source;
    const notice = await addEach(source, all, { maxBytes, maxFiles, held: held.current.length, put: upload, gone });
    if (!gone()) setError(notice);
  }
  // 파일 고르기 창을 화면에서 열고, 고른 파일은 끌어다 놓은 것과 같게 다룹니다.
  async function pick() {
    setError('');
    const list = await pickLocalFiles(source.accept);
    if (!mounted.current || keepRef.current?.key !== draftKey || sourceRef.current !== source) return;
    return addLocal(list, true);
  }
  return {
    source, files, upload, uploading: uploading + (keep?.pending || 0), error, dragging, addLocal, pick, add,
    failures: keep?.failures || [],
    uploads: keep?.uploads || [],
    // 올리는 중인 첨부 하나 그만두기: 끝나도 붙이지 않고, 이미 올라간 조각은 메인이 버립니다.
    cancelUpload: (id) => { if (draft?.cancel(draftKey, id)) source.cancelDraft?.(id); },
    retry: async (id) => {
      const notice = await retryDraftFile(draft, draftKey, source, id);
      if (notice && mounted.current && keepRef.current?.key === draftKey) setError(notice);
    },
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

function Thumb({ source, f, className, onBad }) {
  const ready = () => thumbReady(source, f) || lookReady(source, f)?.src || null; // 붙일 때 그려 둔 그림이 있으면 받는 동안 그것으로
  const [src, setSrc] = useState(ready);
  useEffect(() => {
    let alive = true;
    setSrc(ready());
    thumbOf(source, f).then((url) => alive && setSrc(url)).catch(() => { if (alive) onBad(); });
    return () => { alive = false; };
  }, [f.id, source]);
  return src ? <img className={className} src={src} alt="" draggable={false} onError={onBad} /> : <Icon.Doc size={20} />;
}

/** 붙여 둔 파일의 타일: 그림은 그림으로, 그 밖의 파일과 그릴 수 없는 그림(깨진 사진)은 이름·확장자·크기로 */
function DraftFile({ source, f, label, onOpen, onRemove }) {
  const { t } = useT();
  const [bad, setBad] = useState(false);
  const image = f.image && !bad;
  return (
    <div className={`attach-tile${image ? ' is-image' : ' is-file'}`}>
      <button type="button" className="attach-open" title={label} aria-label={t('chat.attachUi.previewOf', { name: label })} onClick={onOpen} data-pic={f.id}>
        {image ? <Thumb className="attach-thumb" source={source} f={f} onBad={() => setBad(true)} /> : (
          <>
            <Icon.Doc size={18} />
            <FileName className="attach-name" lines={2} name={f.name} />
            <span className="attach-size">{[extOf(f.name), f.size != null ? fileSize(f.size) : ''].filter(Boolean).join(' · ')}</span>
          </>
        )}
      </button>
      <button type="button" className="attach-x" title={t('chat.poll.remove')} aria-label={t('chat.attachUi.removeOf', { name: f.name })} onClick={onRemove}><Icon.Close size={12} /></button>
    </div>
  );
}

// 이보다 많이 붙이면 첨부 칸의 높이를 묶고 개수·모두 빼기 줄을 보입니다.
export const ATTACH_MANY = 6;


/**
 * 보내기 전 첨부 타일(Claude 입력칸과 같은 모양): 입력칸 위에 정사각형 타일로 줄지어 보입니다.
 * 이미지는 칸을 꽉 채우고(그릴 수 없으면 파일처럼 이름으로), 그 밖의 파일은 아이콘·이름(두 줄까지)·확장자와 크기. 누르면 미리보기가 열리고,
 * 오른쪽 위 × 는 올리거나 포커스할 때 보이며 그것으로 뺍니다. 올리는 중인 것도 같은 타일에 진행 표시와 취소 × 를 둡니다.
 */
export function AttachChips({ attach, onToast }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null);
  if (!attach.files.length && !attach.uploading && !attach.failures.length) return null;
  // 많이 붙이면(내 AI 는 100개까지) 타일이 입력칸 위를 다 덮지 않게, 높이를 두 줄 남짓으로 묶어 그 안에서 스크롤하고 위에 개수와 "모두 빼기"를 둡니다.
  const whys = [...new Set(attach.failures.map((f) => (f.code === 'offline' ? '' : failWhy(t, { code: f.code, message: f.error }))).filter(Boolean))];
  const many = attach.files.length > ATTACH_MANY || attach.files.filter(f => f.posted).length > 3;
  return (
    <div className={`attach-row${many ? ' many' : ''}`} data-pics>
      {many && (
        <div className="attach-head">
          <span>{t('chat.attachUi.count', { n: attach.files.length })}</span>
          {/* 올리는 중에는 끕니다(끝난 파일이 뒤늦게 다시 붙지 않게) */}
          <button type="button" className="link-btn" disabled={attach.uploading > 0} onClick={() => [...attach.files].forEach((f) => attach.remove(f))}>{t('chat.attachUi.removeAll')}</button>
        </div>
      )}
      {attach.files.map((f) => {
        const label = f.size != null ? `${f.name} · ${fileSize(f.size)}` : f.name;
        if (f.posted) {
          const origin = [f.posted.author, dateText(f.posted.at, { time: true, full: true }), '#' + f.posted.messageId].join(' · ');
          return (
            <div key={f.id} className="attach-tile is-file is-posted">
              <button type="button" className="attach-open" title={label + ' · ' + origin} onClick={() => setViewing(f)}>
                <FileName className="file-name" name={f.name} />
                <span className="attach-size">{origin}</span>
              </button>
              <button type="button" className="attach-x" aria-label={t('chat.attachUi.removeOf', { name: f.name })} onClick={() => attach.remove(f)}><Icon.Close size={12} /></button>
            </div>
          );
        }
        if (attach.source.look && videoFile(f)) return <DraftFilm key={f.id} source={attach.source} f={f} label={label} onOpen={() => setViewing(f)} onRemove={() => attach.remove(f)} />;
        return <DraftFile key={f.id} source={attach.source} f={f} label={label} onOpen={() => setViewing(f)} onRemove={() => attach.remove(f)} />;
      })}
      {attach.failures.map(f => (
        // 올리지 못한 파일: 붙인 파일과 같은 타일에 ↻(타일 전체를 누름) 와 빼기 ×. 다시 올리는 동안에는 아래의 올리는 중 타일로 바뀌어요.
        <div key={f.uploadId} className="attach-tile failed" role="group" aria-label={t('chat.attachUi.uploadFailed', { name: f.name })}>
          <button type="button" className="attach-open" title={t('chat.attachUi.retryOf', { name: f.name })} aria-label={t('chat.attachUi.retryOf', { name: f.name })} onClick={() => attach.retry(f.uploadId)}>
            <span className="picture-retry-disc" aria-hidden="true"><Icon.Refresh size={16} /></span>
            <FileName className="attach-name" lines={2} name={f.name} />
            <span className="attach-size">{t('chat.attachUi.notUploaded')}</span>
          </button>
          <button type="button" className="attach-x" title={t('chat.poll.remove')} aria-label={t('chat.attachUi.removeOf', { name: f.name })} onClick={() => attach.removeFailure(f.uploadId)}><Icon.Close size={12} /></button>
        </div>
      ))}
      {attach.uploads.map((u) => (u.fit || u.look ? <DraftFilm key={u.uploadId} source={attach.source} f={{ id: NEW + u.uploadId, name: u.name }} fitting={u.uploadId} label={u.name} onRemove={() => attach.cancelUpload(u.uploadId)} /> : (
        <div key={u.uploadId} className="attach-tile loading" role="group" aria-label={t('chat.attachUi.uploadingOf', { name: u.name })} title={u.name}>
          <span className="attach-busy"><i className="spin sm" aria-hidden="true" />{t('chat.poll.uploadingTile')}</span>
          <FileName className="attach-name" lines={2} name={u.name} />
          <button type="button" className="attach-x" title={t('chat.attachUi.cancelUpload')} aria-label={t('chat.attachUi.cancelUploadOf', { name: u.name })} onClick={() => attach.cancelUpload(u.uploadId)}><Icon.Close size={12} /></button>
        </div>
      )))}
      {attach.uploading > attach.uploads.length && (
        <div className="attach-tile loading" role="status"><span className="attach-busy"><i className="spin sm" aria-hidden="true" />{attach.source.busyText}</span></div>
      )}
      {/* 사용자가 할 일이 있는 까닭(용량 등)만 타일 아래에 한 번. 연결·서버 사정은 ↻ 로 충분해요. */}
      {whys.map((why) => <p key={why} className="attach-why" role="alert">{sentenceLines(why)}</p>)}
      {viewing && <GroupPreview file={viewing} files={attach.files} source={attach.source} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}

/** 함께 붙은 파일 하나를 크게: 사진(동영상을 트는 곳이면 동영상도)은 같은 묶음끼리 넘겨 봐요 */
function GroupPreview({ file, files, source, ...rest }) {
  const turns = (f) => (f.image || (!!source.video && videoFile(f))) && source.canOpen?.(f) !== false;
  if (!turns(file)) return <FilePreview file={file} source={source} {...rest} />;
  return <PicturePreview start={{ key: file.id, f: file }} list={files.filter(turns).map((f) => ({ key: f.id, f }))} source={source} {...rest} />;
}

/** 동영상의 첫 장면 { src, seconds }. 없거나 아직이면 null */
function useLook(source, f, again = false) {
  const [look, setLook] = useState(() => lookReady(source, f));
  useEffect(() => {
    let alive = true;
    lookOf(source, f).then((got) => { if (alive) setLook(got); }, () => {});
    return () => { alive = false; };
  }, [f.id, source, again]);
  return look;
}

/** 입력칸의 동영상 타일: 첫 장면 위에 재생 표시와 길이. 줄이거나 올리는 중인 사진·동영상(fitting: 그 번호)이면 재생 표시 자리에 고리. 그림이 없으면 여느 파일 타일 */
function DraftFilm({ source, f, label, fitting = '', onOpen, onRemove }) {
  const { t } = useT();
  const look = useLook(source, f);
  const size = [extOf(f.name), f.size != null ? fileSize(f.size) : ''].filter(Boolean).join(' · ');
  const face = look ? (
    <>
      <img className="attach-thumb" src={look.src} alt="" draggable={false} />
      {fitting ? <Fitting id={fitting} /> : <span className="video-play" aria-hidden="true"><Icon.Play size={14} /></span>}
      {look.seconds ? <em aria-hidden="true">{videoTime(look.seconds)}</em> : null}
    </>
  ) : fitting ? <><Fitting id={fitting} /><FileName className="attach-name" lines={2} name={f.name} /></>
    : <><Icon.Doc size={18} /><FileName className="attach-name" lines={2} name={f.name} /><span className="attach-size">{size}</span></>;
  const x = fitting ? { title: t('chat.attachUi.cancelUpload'), 'aria-label': t('chat.attachUi.cancelUploadOf', { name: f.name }) } : { title: t('chat.poll.remove'), 'aria-label': t('chat.attachUi.removeOf', { name: f.name }) };
  return (
    <div className={`attach-tile ${look ? 'is-film' : fitting ? '' : 'is-file'}${fitting ? ' loading' : ''}`} {...(fitting ? { role: 'group', 'aria-label': t('chat.attachUi.uploadingOf', { name: f.name }), title: f.name } : {})}>
      {fitting ? face : <button type="button" className="attach-open" data-pic={f.id} title={label} aria-label={t('chat.attachUi.previewOf', { name: label })} onClick={onOpen}>{face}</button>}
      <button type="button" className="attach-x" {...x} onClick={onRemove}><Icon.Close size={12} /></button>
    </div>
  );
}

/** 줄이는 중: 어디까지 했는지(고리). 다 줄여 올리는 동안은 꽉 찬 고리 */
function Fitting({ id }) {
  const { t } = useT();
  const part = useFit([id]) ?? 1;
  return <span className="attach-busy" role="progressbar" aria-label={t('chat.poll.uploadingTile')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><PartRing part={part} size={26} /></span>;
}

/** 첨부 단추: 어디서나 ＋(채널·에이전트·의견 창 같은 그림) */
export function AttachButton({ attach, disabled, onDone }) {
  const { t } = useT();
  return (
    <button className="tool-btn icon" onClick={() => attach.pick().finally(() => onDone?.())} disabled={disabled || attach.uploading > 0} aria-label={t('composer.menuAttach')} title={attach.source.pickTitle}>
      <Icon.Plus size={16} />
    </button>
  );
}

/** 파일을 끌어 올렸을 때 입력칸 위에 뜨는 안내 */
export function DropHint({ attach }) {
  return attach.dragging ? <div className="drop-hint"><Icon.Clip size={16} />{attach.source.dropHint}</div> : null;
}

// tile: 사진 묶음의 한 칸. 칸을 꽉 채우고, 묶음이 크기를 정해요
function FileImage({ f, source, pending, tile = false, onOpen }) {
  const { t } = useT();
  const [src, setSrc] = useState(() => thumbReady(source, f) || lookReady(source, f)?.src || null);
  const [failed, setFailed] = useState(null); // 받지 못한 까닭(던져진 오류, 그리지 못한 그림이면 true)
  const turn = useRef(0); // 늦게 온 응답이 새 응답을 덮지 않게
  const read = () => {
    const mine = ++turn.current;
    return thumbOf(source, f).then((url) => { if (mine === turn.current) { setSrc(url); setFailed(null); } }, (e) => { if (mine === turn.current) setFailed(e || true); });
  };
  useEffect(() => {
    setFailed(null); // 기다리던 글이 보내지면 스스로 다시 받아요
    void read();
    return () => { turn.current += 1; };
  }, [f.id, source, !!pending]);
  if (tile) {
    if (failed && !pending && !settled(failed)) return <PictureRetry local={onThisMac(source)} className="att-loading tile" label={t('chat.attachUi.reloadOf', { name: f.name })} onClick={read} />;
    return (
      <button type="button" className="att-image tile" data-pic={f.id} disabled={!!pending || (!src && !failed)} aria-busy={(!src && !failed && !pending) || undefined} title={f.name} aria-label={src || failed ? t('chat.attachUi.previewOf', { name: f.name }) : t('chat.attachUi.loadingOf', { name: f.name })} onClick={onOpen}>
        {src && !failed ? <img src={src} alt="" draggable={false} onError={() => setFailed(true)} /> : failed ? <Icon.Image size={20} /> : null}
      </button>
    );
  }
  // 보내기를 기다리는 글: 아직 받을 수 없는 것이라 다시 받기 대신 이름만
  if (failed && pending) return <span className="file-chip"><Icon.Doc size={16} /><FileName className="file-name" name={f.name} /></span>;
  // 받기 전과 뒤, 받지 못했을 때가 같은 칸(lib/fileSource.js imageBox)
  const box = imageBox(source, f) || undefined;
  // 다시 받아도 볼 수 없는 것(지워짐·권한 없음): ↻ 대신 이름만. 누르면 미리보기 창이 까닭을 말해요
  if (settled(failed)) return <button className="file-chip" title={f.name} onClick={onOpen}><Icon.Doc size={16} /><FileName className="file-name" name={f.name} /></button>;
  if (failed) return <PictureRetry local={onThisMac(source)} className={`att-loading${box ? ' sized' : ''}`} style={box} label={t('chat.attachUi.reloadOf', { name: f.name })} onClick={read} />;
  return (
    <button className="att-image" data-pic={f.id} disabled={!src} aria-busy={!src || undefined} title={src ? f.name : t('chat.attachUi.loadingOf', { name: f.name })} onClick={onOpen}>
      {src ? <img src={src} alt={f.name} style={box} draggable={false} onLoad={(e) => noteImageSize(source, f, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} onError={() => setFailed(true)} />
        : <span className={`att-loading${box ? ' sized' : ''}`} style={box}>{f.name}</span>}
    </button>
  );
}

/** 대화 속 동영상 칸: 글에 담겨 온 첫 장면 · 재생 표시 · 길이(모르면 크기). 누르면 보기 창에서 틀어요 */
function FileVideo({ f, source, pending, tile = false, onOpen }) {
  const { t } = useT();
  const look = useLook(source, f, !!pending);
  const size = f.size != null ? fileSize(f.size) : '';
  return (
    <button type="button" className={`video-card${tile ? ' tile' : ''}`} disabled={!!pending} title={f.name} aria-label={t('chat.attachUi.videoOf', { name: f.name, size })} onClick={onOpen}>
      {look ? <img src={look.src} alt="" draggable={false} /> : null}
      <span className="video-play" aria-hidden="true"><Icon.Play size={18} /></span>
      <em aria-hidden="true">{look?.seconds ? videoTime(look.seconds) : size}</em>
    </button>
  );
}

/**
 * 글에 붙은 이미지와 파일(방 글·스레드·내 AI 기록). 이미지는 작게 보여 주고, 누르면 미리보기 창이 열립니다.
 * 채널·다이렉트 메시지(source.shots)에서는 사진·동영상이 둘 이상이면 한 묶음으로(lib/shots.js, 폰과 같은 규칙), 동영상은 첫 장면으로 보여요.
 * onPicture(파일): 사진을 이 줄의 것만이 아니라 대화의 그림들과 함께 넘겨 봐요(에이전트 대화, AgentFiles.jsx)
 * post·onShot(post, 파일): 사진·동영상은 이 줄이 아니라 대화가 연 창에서 앞뒤로 넘겨 봐요(줄이 화면에서 빠져도 창이 남게).
 */
export function MessageFiles({ files, messageId, pending = null, onWorkspaceFile, source, onToast, post = null, onShot = null, onPicture = null }) {
  const { t } = useT();
  const [viewing, setViewing] = useState(null);
  const { shots, rest, name } = source.shots ? groupShots(files) : { shots: null, rest: files, name: '' };
  const turns = (f) => source.shots && onShot && Number.isSafeInteger(post?.id) && shotFile(f);
  const see = (f) => () => (turns(f) ? onShot(post, f) : f.image && onPicture ? onPicture(f) : setViewing(f));
  const one = (f, tile = false) => (source.canOpen && !source.canOpen(f) ? (
    <span key={f.id} className="file-chip muted"><Icon.Doc size={16} /><FileName className="file-name" name={f.name} /></span>
  ) : f.image ? <FileImage key={f.id} f={f} source={source} pending={pending} tile={tile} onOpen={see(f)} />
    : source.shots && videoFile(f) ? <FileVideo key={f.id} f={f} source={source} pending={pending} tile={tile} onOpen={see(f)} /> : (
      <button key={f.id} className="file-chip" title={f.name} onClick={see(f)}>
        <Icon.Doc size={16} /><FileName className="file-name" name={f.name} />{f.size != null && <span className="file-size">{fileSize(f.size)}</span>}
      </button>
    ));
  return (
    <div className="attachments" data-pics={onPicture ? undefined : true}>
      {shots && <div className={name}>{shots.map((f) => <div key={f.id}>{one(f, true)}</div>)}</div>}
      {rest.map((f) => one(f))}
      {viewing && <GroupPreview messageId={messageId} onWorkspaceFile={onWorkspaceFile} file={viewing} files={files} source={source} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}

// 보기 화면의 저장·공유(2026-12-22 QA DP-43): 받은 사진·PDF·글·동영상을 OS 의 공유 창으로 넘겨요(bridge/shareFile.js).
// 아이폰의 "이미지 저장"·"파일에 저장"과 다른 앱으로 보내기가 모두 그 창 안에 있어요. 사람이 누를 때만, 그 파일 하나만 넘겨요.
// 단추는 넘길 내용이 있고 공유 창을 쓸 수 있는 폰 앱에서만 보여요(웹 화면·플러그인이 없는 앱은 없음).
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { canShareFiles, shareFile } from '../bridge/shareFile.js';
import { IconButton } from './parts.jsx';

const EXT = { 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/gif': ['gif'], 'image/webp': ['webp'], 'image/heic': ['heic', 'heif'], 'image/heif': ['heif', 'heic'], 'application/pdf': ['pdf'] };
/** 넘길 파일 이름: 형식을 알면 끝(확장자)을 맞춰요. 이름만 있는 결과 그림이나 끝이 다른 사진은 받는 앱이 못 알아봐요. */
export function outName(name, mime = '') {
  const base = String(name || '').trim() || 'attachment';
  const ends = EXT[mime];
  if (!ends) return base;
  const dot = base.lastIndexOf('.');
  const has = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  if (ends.includes(has)) return base;
  return `${Object.values(EXT).flat().includes(has) ? base.slice(0, dot) : base}.${ends[0]}`;
}

/** 넘길 것(순수): 받은 내용(blob·bytes)이나 data: 그림이 있을 때만. 없으면 null 이라 단추가 보이지 않아요. */
export function shareFileOf(file, canShare = canShareFiles()) {
  if (!canShare || file?.loading || !(file?.blob || file?.bytes || String(file?.src || '').startsWith('data:'))) return null;
  return { name: file.name || 'attachment', file };
}
// 넘길 바이트: 풀어 둔 바이트가 있으면 그대로, 사진처럼 blob 만 있으면 읽어서, data: 그림은 글자를 풀어서
export async function shareBytes(file) {
  if (file?.bytes instanceof Uint8Array) return file.bytes;
  if (file?.blob) return new Uint8Array(await file.blob.arrayBuffer());
  const [head, body = ''] = file.src.split(/,(.*)/s);
  return /;base64/i.test(head) ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
}
const mimeOf = (file) => file.blob?.type || file.mime || /^data:([^;,]+)/.exec(file.src || '')?.[1] || '';

/**
 * file.load: 보이는 그림이 줄인 것뿐일 때 원본(data:)을 받아 오는 함수. 누를 때 받고, 받지 못하면 넘기지 않아요(줄인 그림을 원본인 것처럼 저장하지 않게).
 * @returns {null | { busy: boolean, failed: boolean, go: () => Promise<void> }}
 */
export function useShareOut(file, share = shareFile) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const going = useRef(false); // 공유 창이 닫힐 때까지 한 번만
  const cleanup = useRef(null); // 넘긴 임시 파일 지우기(보기 화면을 닫을 때)
  const here = useRef(false); // 원본을 받는 사이에 보기를 닫았으면 공유 창을 띄우지 않게
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const what = file?.blob || file?.bytes || file?.src;
  useEffect(() => { setFailed(false); return () => { cleanup.current?.(); cleanup.current = null; }; }, [what]);
  const item = shareFileOf(file);
  if (!item) return null;
  const go = async () => {
    if (going.current) return;
    going.current = true;
    setFailed(false);
    setBusy(true);
    try {
      cleanup.current?.();
      cleanup.current = null;
      const given = item.file.load ? { ...item.file, src: await item.file.load() } : item.file;
      if (!here.current) return;
      const out = await share({ name: outName(item.name, mimeOf(given)), bytes: await shareBytes(given), onOpen: () => setBusy(false) });
      if (out.shared) cleanup.current = out.cleanup; // 사람이 공유 창을 닫으면(취소) 알리지 않아요
    } catch {
      setFailed(true);
    } finally {
      going.current = false;
      setBusy(false);
    }
  };
  return { busy, failed, go };
}

/** 보기 화면 머리의 오른쪽 끝. disabled: 선명한 그림을 받는 중처럼 아직 넘기면 안 될 때 */
export function ShareButton({ out, disabled = false }) {
  const { t } = useT();
  return out ? <IconButton icon="Share" label={t('mobile.viewer.saveShare')} busy={out.busy} disabled={disabled} onClick={out.go} /> : null;
}
export function ShareFailed({ out }) {
  const { t } = useT();
  return out?.failed ? <p className="iv-note" role="alert">{t('mobile.viewer.shareFailed')}</p> : null;
}

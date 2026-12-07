// 입력칸에 복사한 이미지 붙여넣기(폰 껍데기 쪽 도움).
//   · iOS: 웹 화면은 이미지만 복사돼 있으면 붙여넣기 메뉴를 보이지 않고 paste 이벤트에도 이미지를 주지 않습니다. 메시지 입력칸에 포커스가 있다고
//     알려 두면(setPasteTarget) 앱(OhaboutImageClipboardPlugin.swift)이 붙여넣기를 받아 이미지를 읽고 'imagePaste' 로 넘깁니다(onImagePaste).
//   · Android: 웹 화면의 paste 이벤트에 이미지가 오지 않고 content:// 주소만 오면, 사용자가 붙여넣기를 누른 그 차례에 앱이 클립보드 이미지를 읽습니다(readClipboardImage).
import { Capacitor, registerPlugin } from '@capacitor/core';
import { FILE_MAX } from '@core/content.mjs';
import { sniffImageBytes } from '../ui/imagePreview.js';

const clipboard = registerPlugin('OhaboutImageClipboard');
const platform = () => (Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web');

/** 앱이 붙여넣기에서 이미지를 직접 읽어 주는지(iOS 앱). 이때 화면은 paste 이벤트의 이미지를 따로 붙이지 않습니다(두 번 붙지 않게). */
export const nativeImagePaste = () => platform() === 'ios';

/** 앱이 넘긴 이미지(base64)를 확인해 파일로 만듭니다. 크기·형식이 맞지 않으면 던집니다. */
export function fileFromClipboard(result) {
  if (!result?.data) throw new Error('클립보드에 이미지가 없어요.');
  if (result.data.length > 4 * Math.ceil(FILE_MAX / 3)) throw new Error('이미지는 20MB까지 붙일 수 있어요.');
  const decoded = atob(result.data);
  if (decoded.length > FILE_MAX) throw new Error('이미지는 20MB까지 붙일 수 있어요.');
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  const mime = sniffImageBytes(bytes);
  if (!mime) throw new Error('지원하지 않는 이미지 형식이에요.');
  return new File([bytes], result.name || '붙여넣은 이미지.' + mime.slice(6), { type: mime });
}

/** 시스템 클립보드의 이미지를 읽습니다. 사용자가 붙여넣기를 누른 차례에서만 부릅니다(Android). */
export async function readClipboardImage() {
  if (platform() === 'web') throw new Error('입력창에서 시스템 붙여넣기를 사용해 주세요.');
  return fileFromClipboard(await clipboard.readImage());
}

/** 메시지 입력칸에 포커스가 있는지 앱에 알립니다(iOS 앱에서만 뜻이 있음). */
export function setPasteTarget(active) {
  if (!nativeImagePaste()) return;
  clipboard.setPasteTarget({ active: !!active }).catch(() => {});
}

/**
 * 앱이 붙여넣기에서 읽은 이미지를 받습니다. fn(file) 또는 fn(null, error). 돌려준 함수로 그칩니다.
 * @param {(file: File|null, error?: Error) => void} fn
 */
export function onImagePaste(fn) {
  if (!nativeImagePaste()) return () => {};
  let handle = null;
  let gone = false;
  clipboard.addListener('imagePaste', (result) => {
    if (result?.error) { fn(null, new Error(result.error)); return; }
    try { fn(fileFromClipboard(result)); } catch (e) { fn(null, e); }
  }).then((h) => { if (gone) h.remove(); else handle = h; }).catch(() => {});
  return () => { gone = true; handle?.remove(); };
}

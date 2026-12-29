// 입력칸에 복사한 이미지 붙여넣기(폰 껍데기 쪽 도움).
//   · iOS: 웹 화면은 이미지만 복사돼 있으면 붙여넣기 메뉴를 보이지 않고 paste 이벤트에도 이미지를 주지 않습니다. 메시지 입력칸에 포커스가 있다고
//     알려 두면(setPasteTarget) 앱(OhaboutImageClipboardPlugin.swift)이 붙여넣기를 받아 이미지를 읽고 'imagePaste' 로 넘깁니다(onImagePaste).
//   · Android: 웹 화면의 paste 이벤트에 이미지가 오지 않고 content:// 주소만 오면, 사용자가 붙여넣기를 누른 그 차례에 앱이 클립보드 이미지를 읽습니다(readClipboardImage).
import { Capacitor, registerPlugin } from '@capacitor/core';
import { FILE_MAX } from '@core/content.mjs';
import { onLocaleChange, t } from '@core/i18n/index.mjs';
import { sniffImageBytes } from '../ui/imagePreview.js';

const clipboard = registerPlugin('OhaboutImageClipboard');
const platform = () => (Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web');

// 앱이 알려 주는 오류 코드(iOS·Android 가 같은 이름을 씀)를 앱 언어의 글로 바꿉니다. 모르는 코드는 clipboardUnavailable.
const ERROR_KEYS = {
  image_too_large: 'mobile.native.pasteTooLarge',
  clipboard_empty: 'mobile.native.clipboardEmpty',
  clipboard_denied: 'mobile.native.clipboardDenied',
  clipboard_unavailable: 'mobile.native.clipboardUnavailable',
  paste_too_large: 'mobile.native.pasteTooLarge',
};
const nativeError = (code) => new Error(t(ERROR_KEYS[code] || ERROR_KEYS.clipboard_unavailable));
// 붙여넣은 이미지의 파일 이름(확장자 없이): 보낸 사람의 언어. 앱에 알려 주면 앱이 이 이름으로 파일을 만듭니다.
const pastedName = () => t('mobile.native.pastedImage');

/** 앱이 붙여넣기에서 이미지를 직접 읽어 주는지(iOS 앱). 이때 화면은 paste 이벤트의 이미지를 따로 붙이지 않습니다(두 번 붙지 않게). */
export const nativeImagePaste = () => platform() === 'ios';

export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/heif']);

/** 웹 화면의 paste 이벤트에 든 이미지 파일들 */
export function clipboardImageFiles(event) {
  const files = [...(event?.clipboardData?.files || [])].filter((file) => IMAGE_TYPES.has(file.type));
  if (files.length) return files;
  return [...(event?.clipboardData?.items || [])]
    .filter((item) => item.kind === 'file' && IMAGE_TYPES.has(item.type))
    .map((item) => item.getAsFile?.())
    .filter(Boolean);
}

/** 앱이 넘긴 이미지(base64)를 확인해 파일로 만듭니다. 크기·형식이 맞지 않으면 던집니다. */
export function fileFromClipboard(result) {
  if (!result?.data) throw new Error(t('mobile.native.clipboardEmpty'));
  if (result.data.length > 4 * Math.ceil(FILE_MAX / 3)) throw new Error(t('mobile.native.pasteTooLarge'));
  const decoded = atob(result.data);
  if (decoded.length > FILE_MAX) throw new Error(t('mobile.native.pasteTooLarge'));
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  const mime = sniffImageBytes(bytes);
  if (!mime) throw new Error(t('mobile.native.unsupportedImage'));
  return new File([bytes], result.name || `${pastedName()}.${mime.slice(6)}`, { type: mime });
}

/** 시스템 클립보드의 이미지를 읽습니다. 사용자가 붙여넣기를 누른 차례에서만 부릅니다(Android). */
export async function readClipboardImage() {
  if (platform() === 'web') throw new Error(t('mobile.native.useSystemPaste'));
  let result;
  try { result = await clipboard.readImage({ name: pastedName() }); } catch (e) { throw nativeError(e?.code); }
  return fileFromClipboard(result);
}

/** 메시지 입력칸에 포커스가 있는지 앱에 알립니다(iOS 앱에서만 뜻이 있음). */
let pasteActive = false;
export function setPasteTarget(active) {
  if (!nativeImagePaste()) return;
  pasteActive = !!active;
  clipboard.setPasteTarget({ active: pasteActive, name: pastedName() }).catch(() => {});
}
// 입력칸에 포커스가 있는 동안 앱 언어가 바뀌어도 붙여넣은 이미지 이름이 새 언어를 따르게 다시 알립니다.
onLocaleChange(() => { if (nativeImagePaste()) setPasteTarget(pasteActive); });

/**
 * 앱이 붙여넣기에서 읽은 이미지를 받습니다. fn(file) 또는 fn(null, error). 돌려준 함수로 그칩니다.
 * @param {(file: File|null, error?: Error) => void} fn
 */
export function onImagePaste(fn) {
  if (!nativeImagePaste()) return () => {};
  let handle = null;
  let gone = false;
  clipboard.addListener('imagePaste', (result) => {
    if (result?.error) { fn(null, nativeError(result.error)); return; }
    try { fn(fileFromClipboard(result)); } catch (e) { fn(null, e); }
  }).then((h) => { if (gone) h.remove(); else handle = h; }).catch(() => {});
  return () => { gone = true; handle?.remove(); };
}

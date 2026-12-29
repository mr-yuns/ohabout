// iPhone 앱에 든 사진 부품(ios/App/App/OhaboutPhotosPlugin.swift). 최근 사진(recentPhotos.js)과 큰 동영상 줄이기(videoFit.js)가 함께 써요. 한 앱에 한 번만 등록해요.
import { Capacitor, registerPlugin } from '@capacitor/core';

export const photosPlugin = registerPlugin('OhaboutPhotos');
export const hasPhotosPlugin = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('OhaboutPhotos');

/** 바로 여는 고르기 창(ios/App/App/OhaboutPickPlugin.swift, pickFile.js) */
export const pickPlugin = registerPlugin('OhaboutPick');

export const PIECE = 384 * 1024; // 한 번에 옮기는 크기. 크게 옮기면 그동안 화면이 멈칫해요

export function bytesOf(base64) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(base64);
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < out.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

/** 부품이 만들어 둔 파일(id)을 조각으로 읽어 와요. going(): 그만뒀으면 던져요 */
export async function readMade(plugin, id, size, going, onPart = () => {}) {
  const parts = [];
  for (let from = 0; from < size; from += PIECE) {
    going();
    parts.push(bytesOf((await plugin.read({ id, from, count: PIECE })).data));
    onPart(Math.min(1, (from + PIECE) / size));
  }
  going();
  return parts;
}

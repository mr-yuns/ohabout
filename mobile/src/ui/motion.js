import { Capacitor, registerPlugin } from '@capacitor/core';

const OhaboutMotion = registerPlugin('OhaboutMotion');
const query = globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)');
let nativeReduced;
let nativeVoiceOver = false;

export function prefersReducedMotion() {
  return nativeReduced ?? query?.matches ?? false;
}

export function prefersInstantSheet() {
  // iOS VoiceOver가 시트가 움직이는 도중 읽은 영역은 최종 위치와 어긋날 수 있습니다.
  return nativeVoiceOver || prefersReducedMotion();
}

/** iOS VoiceOver 가 켜져 있는지 */
export const voiceOverOn = () => nativeVoiceOver;

export async function followMotionPreference() {
  const sync = () => {
    const root = document.documentElement;
    root.toggleAttribute('data-reduced-motion', prefersReducedMotion());
    root.toggleAttribute('data-instant-sheet', prefersInstantSheet());
  };
  const update = ({ reduced, voiceOver }) => {
    if (typeof reduced === 'boolean') nativeReduced = reduced;
    if (typeof voiceOver === 'boolean') nativeVoiceOver = voiceOver;
    sync();
  };
  query?.addEventListener?.('change', sync);
  sync();
  if (Capacitor.getPlatform() !== 'ios') return;
  try {
    await OhaboutMotion.addListener('changed', update);
    update(await OhaboutMotion.getPreference());
  } catch {
    sync();
  }
}

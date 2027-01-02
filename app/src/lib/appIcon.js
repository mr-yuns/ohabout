// The app icon chosen on this device, shared by every in-app mark (ui/AppMark.jsx) on the Mac and the phone.
// The Mac keeps the choice in its settings file and the phone in the system; this copy lets the first paint use it before either answers.
import { useSyncExternalStore } from 'react';
import { cleanAppIcon } from '../../core/appIcon.mjs';

const KEY = 'ohabout.appIcon';
const watchers = new Set();
const saved = () => { try { return cleanAppIcon(globalThis.localStorage?.getItem(KEY)); } catch { return cleanAppIcon(); } };
let current = saved();

export const currentAppIcon = () => current;
export function showAppIcon(id) {
  const next = cleanAppIcon(id);
  if (next === current) return;
  current = next;
  try { globalThis.localStorage?.setItem(KEY, next); } catch { /* the choice still shows until the app closes */ }
  watchers.forEach((fn) => fn());
}
const watch = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
export const useAppIcon = () => useSyncExternalStore(watch, currentAppIcon, currentAppIcon);

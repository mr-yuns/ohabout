import React from 'react';
import { MARK_PATHS, appIcon } from '../../core/appIcon.mjs';
import { useAppIcon } from '../lib/appIcon.js';

/** The app icon drawn in the app. icon: a specific choice (settings), otherwise the one chosen on this device. Light and dark colours: ui/glass.css. */
export function AppMark({ size = 28, icon }) {
  const chosen = useAppIcon();
  const { id, light, dark } = appIcon(icon || chosen);
  return (
    <svg className="au-mark" width={size} height={size} viewBox="0 0 1024 1024" data-icon={id} aria-hidden="true">
      <rect className="au-mark-tile" width="1024" height="1024" rx="230" />
      <rect className="au-mark-edge" x="6" y="6" width="1012" height="1012" rx="224" fill="none" strokeWidth="12" />
      {MARK_PATHS.map((d, i) => <path key={d} d={d} style={{ '--on-light': light[i], '--on-dark': dark[i] }} />)}
    </svg>
  );
}

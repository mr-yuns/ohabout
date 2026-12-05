import React, { useEffect, useState } from 'react';
import { Seg, radioKeys, radioTabs } from '../ui.jsx';

// 테마(docs/design/principles.md 2장): 밝기와 강조색. 계정에 저장해 폰과 함께 씁니다(core/settings.mjs 의 theme).
// 설정 › 화면과 왼쪽 막대의 테마 단추(Rail.jsx ThemeButton)가 같은 부품을 씁니다.
export const THEME_MODE_OPTIONS = [{ value: 'system', label: '시스템' }, { value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }];
export const ACCENT_OPTIONS = [
  { value: 'blue', label: '파랑' }, { value: 'violet', label: '보라' }, { value: 'green', label: '초록' }, { value: 'teal', label: '청록' }, { value: 'mono', label: '검정' },
];

export function AccentPicker({ value, onChange }) {
  const tabAt = radioTabs(ACCENT_OPTIONS.map((o) => o.value === value));
  return (
    <div className="accent-picker" role="radiogroup" aria-label="강조색" onKeyDown={radioKeys}>
      {ACCENT_OPTIONS.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={tabAt(i)} className={`accent-swatch accent-${o.value}`} title={o.label} aria-label={o.label} onClick={() => onChange(o.value)} />
      ))}
    </div>
  );
}

/**
 * 지금 테마와 바꾸는 함수. 저장(IPC)이 끝나기 전에 다른 칸을 눌러도 앞의 선택을 덮지 않게, 고른 값을 화면이 먼저 들고 있습니다.
 * 다른 기기(또는 다른 자리의 고르기)에서 바뀌면 그 값을 따릅니다. onSave: (theme) => 저장(App 의 savePrefs({ theme })).
 */
export function useTheme(saved, onSave) {
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [saved?.mode, saved?.accent]);
  const theme = { mode: 'system', accent: 'blue', ...(saved || {}), ...(picked || {}) };
  const setTheme = (patch) => { const next = { ...theme, ...patch }; setPicked(next); onSave(next); };
  return [theme, setTheme];
}

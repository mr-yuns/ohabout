import React, { useEffect, useState } from 'react';
import { Seg, radioKeys, radioTabs } from '../ui.jsx';
import { ACCENT_ADJUSTED_NOTE, ACCENT_CUSTOM_LABEL, ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, customAccent, isHexColor } from '../../core/accent.mjs';

// 테마(docs/design/principles.md 2장): 밝기와 강조색(정해 둔 9종 + 직접 고르기). 계정에 저장해 폰과 함께 씁니다(core/settings.mjs 의 theme).
// 설정 › 화면과 왼쪽 막대의 테마 단추(Rail.jsx ThemeButton)가 같은 부품을 씁니다. 색 계산은 core/accent.mjs(폰과 같은 함수).
export const THEME_MODE_OPTIONS = [{ value: 'system', label: '시스템' }, { value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }];
export const ACCENT_OPTIONS = [...ACCENT_PRESETS, { value: 'custom', label: ACCENT_CUSTOM_LABEL }];

const hexOf = (text) => { const t = String(text || '').trim().replace(/^#/, ''); return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toLowerCase()}` : ''; };

/**
 * 강조색 고르기. value: 고른 강조색, custom: 직접 고른 색(#rrggbb), onChange: ({ accent, custom? }) => 저장.
 * 직접 고르기를 고르면 아래에 색 고르개·16진 값·밝게/어둡게 미리보기가 나오고, 읽기 어려운 색은 조금 옮겨 그리며 그 사실을 알려요.
 */
export function AccentPicker({ value, custom, onChange }) {
  const tabAt = radioTabs(ACCENT_OPTIONS.map((o) => o.value === value));
  const color = isHexColor(custom) ? custom : DEFAULT_CUSTOM_ACCENT;
  const on = value === 'custom';
  const result = customAccent(color);
  const [text, setText] = useState(color.slice(1));
  useEffect(() => { setText(color.slice(1)); }, [color]);
  const pick = (hex) => onChange({ accent: 'custom', custom: hex });
  return (
    <div className="accent-wrap">
      <div className="accent-picker" role="radiogroup" aria-label="강조색" onKeyDown={radioKeys}>
        {ACCENT_OPTIONS.map((o, i) => (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={tabAt(i)} className={`accent-swatch accent-${o.value}`} style={o.value === 'custom' ? { '--c': color } : undefined} title={o.label} aria-label={o.label}
            onClick={() => (o.value === 'custom' ? pick(color) : onChange({ accent: o.value }))} />
        ))}
      </div>
      {on ? (
        <div className="accent-edit">
          <label className="accent-pick" title="색 선택"><input type="color" value={color} aria-label="색 선택" onChange={(e) => pick(e.target.value.toLowerCase())} /></label>
          <span className="accent-hash" aria-hidden="true">#</span>
          <input className={`input accent-hex${text && !hexOf(text) ? ' bad' : ''}`} type="text" value={text} maxLength={7} spellCheck={false} aria-label="16진 색 값" aria-invalid={!!text && !hexOf(text)} placeholder="e0527a"
            onChange={(e) => { setText(e.target.value); const h = hexOf(e.target.value); if (h) pick(h); }} onBlur={() => setText(color.slice(1))} />
          <span className="accent-preview" aria-hidden="true"><i style={{ background: result.light }} /><i style={{ background: result.dark }} /></span>
          {result.adjusted ? <span className="accent-note" role="status">{ACCENT_ADJUSTED_NOTE}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 지금 테마와 바꾸는 함수. 저장(IPC)이 끝나기 전에 다른 칸을 눌러도 앞의 선택을 덮지 않게, 고른 값을 화면이 먼저 들고 있습니다.
 * 다른 기기(또는 다른 자리의 고르기)에서 바뀌면 그 값을 따릅니다. onSave: (theme) => 저장(App 의 savePrefs({ theme })).
 */
export function useTheme(saved, onSave) {
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [saved?.mode, saved?.accent, saved?.custom]);
  const theme = { mode: 'system', accent: 'blue', ...(saved || {}), ...(picked || {}) };
  const setTheme = (patch) => { const next = { ...theme, ...patch }; setPicked(next); onSave(next); };
  return [theme, setTheme];
}

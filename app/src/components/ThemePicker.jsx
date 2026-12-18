import React, { useEffect, useRef, useState } from 'react';
import { Seg, radioKeys, radioTabs } from '../ui.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, applyAccent, customAccent, isHexColor } from '../../core/accent.mjs';

// 테마(docs/design/principles.md 2장): 밝기와 강조색(정해 둔 9종 + 직접 고르기). 계정에 저장해 폰과 함께 씁니다(core/settings.mjs 의 theme).
// 설정 › 화면과 왼쪽 막대의 테마 단추(Rail.jsx ThemeButton)가 같은 부품을 씁니다. 색 계산은 core/accent.mjs(폰과 같은 함수).
// 이름표는 읽을 때마다 현재 언어로 만듭니다(getter).
export const THEME_MODE_OPTIONS = ['system', 'light', 'dark'].map((value) => ({ value, get label() { return tNow(`settings.mode.${value}`); } }));
export const TINT_OPTIONS = ['point', 'full'].map((value) => ({ value, get label() { return tNow(`settings.tint.${value}`); } }));
export const ACCENT_OPTIONS = [...ACCENT_PRESETS.map((p) => p.value), 'custom'].map((value) => ({ value, get label() { return tNow(`settings.accent.${value}`); } }));

const hexOf = (text) => { const t = String(text || '').trim().replace(/^#/, ''); return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toLowerCase()}` : ''; };

/**
 * 강조색 고르기. value: 고른 강조색, custom: 직접 고른 색(#rrggbb), onChange: ({ accent, custom? }) => 저장.
 * 직접 고르기를 고르면 아래에 색 고르개·16진 값·밝게/어둡게 미리보기가 나오고, 읽기 어려운 색은 조금 옮겨 그리며 그 사실을 알려요.
 */
export function AccentPicker({ value, custom, onChange }) {
  const { t } = useT();
  const tabAt = radioTabs(ACCENT_OPTIONS.map((o) => o.value === value));
  const saved = isHexColor(custom) ? custom : DEFAULT_CUSTOM_ACCENT;
  const on = value === 'custom';
  // 색 고르개를 끄는 동안(input 이벤트가 계속 옴)과 16진 값을 쓰는 동안은 화면에만 미리 보여 주고, 저장(서버로 PUT)은 확정할 때 한 번만 합니다.
  const [live, setLive] = useState('');
  const color = live || saved;
  const result = customAccent(color);
  const [text, setText] = useState(saved.slice(1));
  useEffect(() => { setText(saved.slice(1)); setLive(''); }, [saved]);
  const pick = (hex) => { setLive(''); if (hex === saved && on) return; onChange({ accent: 'custom', custom: hex }); };
  const preview = (hex) => { setLive(hex); applyAccent(document.documentElement, 'custom', hex); };
  const commitText = () => { const h = hexOf(text); if (h) pick(h); else { setText(saved.slice(1)); setLive(''); applyAccent(document.documentElement, on ? 'custom' : value, saved); } };
  // 확정(change·Enter·칸 벗어나기) 전에 메뉴·설정을 닫으면 화면에 보이던 미리보기를 그때 저장합니다.
  // 색 패널을 연 채 닫으면 change 가 오지 않아, 화면에만 새 색이 남고 다시 켜면 이전 색으로 돌아갔어요(2026-12-18).
  const unsaved = useRef(null);
  // 기본 색을 고른 뒤에는 저장하지 않아요(미리보기가 방금 고른 색을 덮지 않게, Codex 리뷰 PR #74).
  unsaved.current = live && on ? () => pick(live) : null;
  useEffect(() => () => unsaved.current?.(), []);
  // 색 고르개의 확정은 네이티브 change 이벤트(고르개를 닫을 때)입니다. React 의 onChange 는 input 이벤트라 끄는 내내 불립니다.
  const pickerRef = useRef(null);
  useEffect(() => {
    const el = pickerRef.current;
    if (!el) return undefined;
    const done = () => pick(el.value.toLowerCase());
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  });
  return (
    <div className="accent-wrap">
      <div className="accent-picker" role="radiogroup" aria-label={t('settings.accent.label')} onKeyDown={radioKeys}>
        {ACCENT_OPTIONS.map((o, i) => (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={tabAt(i)} className={`accent-swatch accent-${o.value}`} style={o.value === 'custom' ? { '--c': color } : undefined} title={o.label} aria-label={o.label}
            onClick={() => { if (o.value === 'custom') pick(color); else { setLive(''); onChange({ accent: o.value }); } }} />
        ))}
      </div>
      {on ? (
        <div className="accent-edit">
          <label className="accent-pick" title={t('settings.accent.pick')}><input ref={pickerRef} type="color" value={color} aria-label={t('settings.accent.pick')} onChange={(e) => preview(e.target.value.toLowerCase())} /></label>
          <span className="accent-hash" aria-hidden="true">#</span>
          <input className={`input accent-hex${text && !hexOf(text) ? ' bad' : ''}`} type="text" value={text} maxLength={7} spellCheck={false} aria-label={t('settings.accent.hex')} aria-invalid={!!text && !hexOf(text)} placeholder="e0527a"
            onChange={(e) => { setText(e.target.value); const h = hexOf(e.target.value); if (h) preview(h); }} onBlur={commitText} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitText(); } }} />
          <span className="accent-preview" aria-hidden="true"><i style={{ background: result.light }} /><i style={{ background: result.dark }} /></span>
          {result.adjusted ? <span className="accent-note" role="status">{t('settings.accent.adjusted')}</span> : null}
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
  useEffect(() => { setPicked(null); }, [saved?.mode, saved?.accent, saved?.custom, saved?.tint]);
  const theme = { mode: 'system', accent: 'blue', ...(saved || {}), ...(picked || {}) };
  const setTheme = (patch) => { const next = { ...theme, ...patch }; setPicked(next); onSave(next); };
  return [theme, setTheme];
}

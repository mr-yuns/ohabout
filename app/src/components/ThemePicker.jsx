import React, { useEffect, useRef, useState } from 'react';
import { Seg, radioKeys, radioTabs } from '../ui.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';
import { useLeaveSave } from '../lib/leaveSave.js';
import { ColorWell } from './ColorWell.jsx';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, applyAccent, hexOf, isHexColor } from '../../core/accent.mjs';

// 테마(docs/design/principles.md 2장): 밝기와 강조색(정해 둔 15종 + 직접 선택). 계정에 저장해 폰과 함께 씁니다(core/settings.mjs 의 theme).
// 설정 › 화면과 왼쪽 막대의 테마 단추(Rail.jsx ThemeButton)가 같은 부품을 씁니다. 색 계산은 core/accent.mjs(폰과 같은 함수).
// 이름표는 읽을 때마다 현재 언어로 만듭니다(getter).
export const THEME_MODE_OPTIONS = ['system', 'light', 'dark'].map((value) => ({ value, get label() { return tNow(`settings.mode.${value}`); } }));
export const TINT_OPTIONS = ['point', 'full'].map((value) => ({ value, get label() { return tNow(`settings.tint.${value}`); } }));
export const ACCENT_OPTIONS = [...ACCENT_PRESETS.map((p) => p.value), 'custom'].map((value) => ({ value, get label() { return tNow(`settings.accent.${value}`); } }));

/**
 * 강조색 고르기. value: 고른 강조색, custom: 직접 고른 색(#rrggbb), onChange: ({ accent, custom? }) => 저장.
 * [직접 선택]은 누르면 색 고르기가 바로 열리고, 고르면 아래에 색 값 칸이 나와요. 고른 색은 화면에 바로 보이고, 읽기 어려운 색은 조금 옮겨 그려요(core/accent.mjs).
 */
export function AccentPicker({ value, custom, onChange }) {
  const { t } = useT();
  const tabAt = radioTabs(ACCENT_OPTIONS.map((o) => o.value === value));
  const saved = isHexColor(custom) ? custom : DEFAULT_CUSTOM_ACCENT;
  const on = value === 'custom';
  // 색 고르개를 끄는 동안(input 이벤트가 계속 옴)과 16진 값을 쓰는 동안은 화면에만 미리 보여 주고, 저장(서버로 PUT)은 확정할 때 한 번만 합니다.
  const [live, setLive] = useState('');
  const color = live || saved;
  const [text, setText] = useState(saved.slice(1));
  const [bad, setBad] = useState(false); // 색이 아닌 값을 적고 칸을 떠남: 말없이 되돌리지 않고 까닭을 보여요(PA7-18)
  useEffect(() => { setText(saved.slice(1)); setLive(''); setBad(false); }, [saved]);
  const given = useRef(''); // 마지막으로 저장한 값
  const pick = (hex) => { setLive(''); if (hex === saved && on) return undefined; given.current = hex; return Promise.resolve(onChange({ accent: 'custom', custom: hex })).then((ok) => { if (ok === false && given.current === hex) given.current = ''; return ok; }); };
  const preview = (hex) => { setLive(hex); applyAccent(document.documentElement, 'custom', hex); };
  const unpreview = () => { setLive(''); applyAccent(document.documentElement, value, saved); };
  const commitText = () => { const h = hexOf(text); setBad(!h); if (h) { setText(h.slice(1)); pick(h); } else unpreview(); };
  // 확정(change·Enter·칸 벗어나기) 전에 메뉴·설정을 닫으면 화면에 보이던 미리보기를 그때 저장합니다.
  // 색 패널을 연 채 닫으면 change 가 오지 않아, 화면에만 새 색이 남고 다시 켜면 이전 색으로 돌아갔어요(2026-12-18).
  // 기본 색을 고른 뒤에는 저장하지 않아요(미리보기가 방금 고른 색을 덮지 않게).
  // 16진 값은 여섯 자리가 되기 전에는 미리 보여 주지 않으니, 세 자리로 적고 닫은 것은 여기서 저장해요(칸을 떠날 때와 같게).
  const typed = on && text !== saved.slice(1) ? hexOf(text) : '';
  const rest = live || (typed !== given.current && typed);
  useLeaveSave(() => (rest ? pick(rest) : undefined));
  // 방향키로 [직접 선택]에 오면 색 고르기는 열지 않아요(지나가는 길일 수 있음). 열기는 누르기·Space.
  const byKey = useRef(false);
  const keys = (e) => { byKey.current = true; radioKeys(e); byKey.current = false; };
  return (
    <div className="accent-wrap">
      <div className="accent-picker" role="radiogroup" aria-label={t('settings.accent.label')} onKeyDown={keys}>
        {ACCENT_OPTIONS.map((o, i) => (o.value === 'custom' ? (
          <label key={o.value} className={`accent-swatch accent-custom${on ? ' on' : ''}`} style={{ '--c': color }} title={o.label}>
            <ColorWell value={color} picked={isHexColor(custom)} role="radio" aria-checked={on} tabIndex={tabAt(i)} aria-label={o.label} onPreview={preview} onPick={pick} onCancel={unpreview} onTap={(e) => { if (byKey.current) e.preventDefault(); }} />
          </label>
        ) : (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={tabAt(i)} className={`accent-swatch accent-${o.value}`} title={o.label} aria-label={o.label}
            onClick={() => { setLive(''); onChange({ accent: o.value }); }} />
        )))}
      </div>
      {on ? (
        <div className="accent-edit">
          <span className="accent-hash" aria-hidden="true">#</span>
          <input className={`input accent-hex${bad ? ' bad' : ''}`} type="text" value={text} maxLength={7} spellCheck={false} aria-label={t('settings.accent.hex')} aria-invalid={bad} placeholder="e0527a"
            onChange={(e) => { setText(e.target.value); setBad(false); const h = e.target.value.length > 5 && hexOf(e.target.value); if (h) preview(h); }} onBlur={commitText} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitText(); } }} />
          {bad ? <p className="field-error accent-bad" role="alert">{t('settings.accent.hexBad')}</p> : null}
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
  const setTheme = (patch) => { const next = { ...theme, ...patch }; setPicked(next); return onSave(next); };
  return [theme, setTheme];
}

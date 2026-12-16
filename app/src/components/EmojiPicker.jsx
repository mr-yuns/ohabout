import React, { useCallback, useEffect, useRef, useState } from 'react';
import { emojiSearchText, isEmoji } from '../../core/emoji.mjs';
import LoadingText from './LoadingText.jsx';
import { useT } from '../lib/i18n.jsx';

export const QUICK_EMOJI = ['👍', '✅', '👀', '🙏', '❤️', '😄', '🎉', '🤔'];
export const EMOJI_NAMES = { '👍': '좋아요 엄지', '✅': '확인 완료 체크', '👀': '눈 보기', '🙏': '기도 감사', '❤️': '하트 사랑', '😄': '웃음 기쁨', '🎉': '축하 파티', '🤔': '생각 고민', '👏': '박수', '🙌': '만세', '👋': '인사 손', '💪': '힘내기', '🤝': '협력 약속', '👌': '좋아요 확인', '💯': '백점', '💡': '아이디어', '🔥': '불꽃 인기', '🚀': '로켓 시작', '⭐': '별 중요', '⚡': '번개 빠름', '🎯': '목표', '📌': '고정', '💬': '대화', '❗': '느낌표', '🌱': '새싹 식물', '🌞': '햇빛 해', '🌈': '무지개', '🌊': '파도 바다', '☕': '커피', '🍕': '피자', '🍰': '케이크', '🍎': '사과 과일', '🍀': '클로버 행운', '🐱': '고양이', '😀': '웃음 기쁨', '😂': '웃음 눈물', '🤣': '웃음', '😊': '미소', '😍': '사랑 하트', '🥳': '축하 파티', '😎': '선글라스', '🤗': '포옹', '😢': '슬픔 울음', '😡': '화남', '✌️': '브이 승리', '🤞': '행운' }; // hangul-ok: Korean search keywords and ko labels, phase 3.3
// 언어별 이모지 이름표(지금은 한국어만). 없는 언어는 이모지 목록의 이름을 써요.
const EMOJI_LABELS = { ko: EMOJI_NAMES };
const localEmojiName = (locale, emoji) => (Object.hasOwn(EMOJI_LABELS, locale) ? EMOJI_LABELS[locale][emoji] : '');
const GROUP_ID = { 'Smileys & Emotion': 'smileys', 'People & Body': 'people', 'Component': 'component', 'Animals & Nature': 'animals', 'Food & Drink': 'food', 'Travel & Places': 'travel', 'Activities': 'activities', 'Objects': 'objects', 'Symbols': 'symbols', 'Flags': 'flags' };
const EMOJI_RECENT_KEY = 'ohabout.recent-reactions';
const GROUP_KO = {
  'Smileys & Emotion': '표정과 감정', 'People & Body': '사람과 몸', 'Component': '이모지 구성 요소', // hangul-ok: Korean search keywords, phase 3.3
  'Animals & Nature': '동물과 자연', 'Food & Drink': '음식과 음료', 'Travel & Places': '여행과 장소', // hangul-ok: Korean search keywords, phase 3.3
  'Activities': '활동', 'Objects': '사물', 'Symbols': '기호', 'Flags': '깃발', // hangul-ok: Korean search keywords, phase 3.3
};
// 한국어 검색어는 Unicode CLDR의 ko.xml과 annotationsDerived/ko.xml에서 가져옵니다.
let catalogPending;
function loadCatalog() {
  return catalogPending ||= Promise.all([import('../lib/emojiCatalog.mjs'), import('../lib/emojiKorean.json')])
    .then(([{ EMOJI_CATALOG }, { default: korean }]) => EMOJI_CATALOG.map(([emoji, name, group]) => ({
      emoji, name,
      group, search: emojiSearchText([emoji, name, GROUP_KO[group], EMOJI_NAMES[emoji], korean[emoji]].filter(Boolean).join(' ')),
    })))
    .catch((cause) => { catalogPending = null; throw cause; });
}

// 이 기기 글꼴이 그릴 수 있는 이모지인지(목록은 Unicode 18.0 이라 macOS 가 아직 모르는 최신 이모지는 상자로 보였음).
// 캔버스에 한 번 그려, 없는 글자(빈 상자)와 같은 그림이거나 여러 글자로 쪼개져 넓게 그려지면 뺍니다. 캔버스가 없으면(시험) 모두 보입니다.
const drawableCache = new Map();
let probe;
function emojiDrawable(emoji) {
  if (drawableCache.has(emoji)) return drawableCache.get(emoji);
  let ok = true;
  try {
    if (!probe) {
      const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      const ctx = canvas?.getContext?.('2d', { willReadFrequently: true });
      if (!ctx) { probe = { ctx: null }; } else {
        canvas.width = 32; canvas.height = 32;
        ctx.font = '24px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        ctx.textBaseline = 'top';
        const draw = (text) => { ctx.clearRect(0, 0, 32, 32); ctx.fillText(text, 0, 0); return ctx.getImageData(0, 0, 32, 32).data.join(','); };
        probe = { ctx, draw, tofu: draw('\u{10FFFD}'), width: ctx.measureText('😀').width };
      }
    }
    if (probe.ctx) {
      const wide = probe.ctx.measureText(emoji).width > probe.width * 1.6; // ZWJ 묶음을 모르면 여러 글자로 쪼개져 넓어짐
      ok = !wide && probe.draw(emoji) !== probe.tofu;
    }
  } catch { ok = true; }
  drawableCache.set(emoji, ok);
  return ok;
}

function readRecentEmoji() {
  try { const v = JSON.parse(localStorage.getItem(EMOJI_RECENT_KEY) || '[]'); return Array.isArray(v) ? v.filter((e) => typeof e === 'string') : []; } catch { return []; }
}
function rememberEmoji(emoji) {
  try { localStorage.setItem(EMOJI_RECENT_KEY, JSON.stringify([emoji, ...readRecentEmoji().filter((e) => e !== emoji)].slice(0, 12))); } catch {}
}

/** 계산된 grid-template-columns 값('48px 48px 0px …')의 칸 수. auto-fit 으로 접힌 빈 칸(0px)도 한 칸으로 세어요(그 폭에 들어가는 칸 수). */
export const gridColumnCount = (value) => (typeof value === 'string' && value.trim() && value.trim() !== 'none' ? value.trim().split(/\s+/).length : 0);

// 자주 사용 줄의 칸 수를 재요: 판 폭이 바뀌면 다시(ResizeObserver). 잴 수 없으면 0.
export function useGridColumns(on) {
  const [cols, setCols] = useState(0);
  const watch = useRef(null);
  const ref = useCallback((el) => {
    watch.current?.disconnect(); watch.current = null;
    if (!on || !el || typeof getComputedStyle !== 'function') return;
    const measure = () => setCols(gridColumnCount(getComputedStyle(el).gridTemplateColumns));
    measure();
    if (typeof ResizeObserver === 'function') { watch.current = new ResizeObserver(measure); watch.current.observe(el); }
  }, [on]);
  return [cols, ref];
}

// quickCount: 자주 사용 줄에 보일 최대 개수(기본은 모두). quickFit: 판의 한 줄 칸 수보다 많으면 그만큼만(폰: 한 개가 다음 줄로 혼자 넘어가지 않게, 단추는 손가락 크기 그대로).
export default function EmojiPicker({ onPick, selected = new Set(), menu = false, quickCount = QUICK_EMOJI.length, quickFit = false }) {
  const { t, locale } = useT();
  const [quickCols, quickRef] = useGridColumns(quickFit);
  const quickShown = quickFit && quickCols > 0 ? Math.min(quickCount, quickCols) : quickCount;
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('Smileys & Emotion');
  const [limit, setLimit] = useState(96);
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    loadCatalog().then((rows) => { if (active) setCatalog(rows); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const recent = readRecentEmoji();
  const search = emojiSearchText(query.trim());
  const words = search.split(/\s+/);
  const matches = (catalog || []).filter((row) => (search ? words.every((word) => row.search.includes(word)) : !group || row.group === group) && emojiDrawable(row.emoji));
  const pickInput = query.trim();
  return <div className="emoji-picker" aria-label={t('chat.emoji.pick')}>
    <input className="input emoji-search" aria-label={t('chat.emoji.search')} placeholder={t('chat.emoji.search')} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(96); }} autoFocus={menu} />
    {(isEmoji(pickInput) || catalog?.some((row) => row.emoji === pickInput)) && <button type="button" className="emoji-use-input" onClick={() => { rememberEmoji(pickInput); onPick(pickInput); }}>{t('chat.emoji.use', { emoji: pickInput })}</button>}
    {!query && recent.length > 0 && <div className="emoji-group"><div className="emoji-group-title">{t('chat.emoji.recent')}</div><div className="emoji-row">{recent.map((emoji) => <EmojiButton key={`recent-${emoji}`} emoji={emoji} selected={selected.has(emoji)} menu={menu} onPick={onPick} />)}</div></div>}
    {!search && <>
      <div className="emoji-group"><div className="emoji-group-title">{t('chat.emoji.frequent')}</div><div className="emoji-grid" ref={quickRef}>{QUICK_EMOJI.slice(0, quickShown).map((emoji) => <EmojiButton key={emoji} emoji={emoji} selected={selected.has(emoji)} menu={menu} onPick={onPick} />)}</div></div>
      <select className="input" aria-label={t('chat.emoji.category')} value={group} onChange={(e) => { setGroup(e.target.value); setLimit(96); }}>
        <option value="">{t('chat.emoji.all')}</option>
        {Object.keys(GROUP_KO).map((value) => <option key={value} value={value}>{t(`chat.emoji.group.${GROUP_ID[value]}`)}</option>)}
      </select>
    </>}
    {/* 분류는 위 고르기 칸이 이미 보여 주므로, 소제목은 검색 결과일 때만(같은 말이 두 번 보이지 않게) */}
    <div className="emoji-group">{search && <div className="emoji-group-title">{t('chat.emoji.results')}</div>}
      <div className="emoji-grid">{matches.slice(0, limit).map(({ emoji, name }) => <EmojiButton key={emoji} emoji={emoji} name={localEmojiName(locale, emoji) || name} selected={selected.has(emoji)} menu={menu} onPick={onPick} />)}</div>
    </div>
    {matches.length === 0 && <p className="hint" role="status">{failed ? t('chat.emoji.loadFail') : catalog ? t('chat.emoji.none') : <LoadingText text={t('chat.emoji.loading')} />}</p>}
    {matches.length > limit && <button type="button" className="emoji-more" onClick={() => setLimit(value => value + 96)}>{t('chat.emoji.more')}</button>}
    {/* 안내는 맨 아래 작은 글자로(맨 위 두 줄을 차지해 이모지가 덜 보였음) */}
    <p className="emoji-device-hint">{t('chat.emoji.deviceHint')}</p>
  </div>;
}
function EmojiButton({ emoji, name, selected, onPick, menu }) {
  const { t, locale } = useT();
  return <button type="button" role={menu ? 'menuitem' : undefined} className={`emoji-btn${selected ? ' on' : ''}`} aria-label={`${name || localEmojiName(locale, emoji) || t('chat.emoji.label', { emoji })}${selected ? ` ${t('chat.emoji.removeReaction')}` : ''}`} aria-pressed={selected} onClick={() => { rememberEmoji(emoji); onPick(emoji); }}>{emoji}</button>;
}

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { emojiSearchText, isEmoji } from '../../core/emoji.mjs';
import LoadingText from './LoadingText.jsx';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';

export const QUICK_EMOJI = ['👍', '✅', '👀', '🙏', '❤️', '😄', '🎉', '🤔'];
export const EMOJI_NAMES = { '👍': '좋아요 엄지', '✅': '확인 완료 체크', '👀': '눈 보기', '🙏': '기도 감사', '❤️': '하트 사랑', '😄': '웃음 기쁨', '🎉': '축하 파티', '🤔': '생각 고민', '👏': '박수', '🙌': '만세', '👋': '인사 손', '💪': '힘내기', '🤝': '협력 약속', '👌': '좋아요 확인', '💯': '백점', '💡': '아이디어', '🔥': '불꽃 인기', '🚀': '로켓 시작', '⭐': '별 중요', '⚡': '번개 빠름', '🎯': '목표', '📌': '고정', '💬': '대화', '❗': '느낌표', '🌱': '새싹 식물', '🌞': '햇빛 해', '🌈': '무지개', '🌊': '파도 바다', '☕': '커피', '🍕': '피자', '🍰': '케이크', '🍎': '사과 과일', '🍀': '클로버 행운', '🐱': '고양이', '😀': '웃음 기쁨', '😂': '웃음 눈물', '🤣': '웃음', '😊': '미소', '😍': '사랑 하트', '🥳': '축하 파티', '😎': '선글라스', '🤗': '포옹', '😢': '슬픔 울음', '😡': '화남', '✌️': '브이 승리', '🤞': '행운' }; // hangul-ok: Korean search keywords and ko labels, phase 3.3
// 언어별 이모지 이름표(지금은 한국어만). 없는 언어는 이모지 목록의 이름을 써요.
const EMOJI_LABELS = { ko: EMOJI_NAMES };
const localEmojiName = (locale, emoji) => (Object.hasOwn(EMOJI_LABELS, locale) ? EMOJI_LABELS[locale][emoji] : '');
const GROUP_ID = { 'Smileys & Emotion': 'smileys', 'People & Body': 'people', 'Component': 'component', 'Animals & Nature': 'animals', 'Food & Drink': 'food', 'Travel & Places': 'travel', 'Activities': 'activities', 'Objects': 'objects', 'Symbols': 'symbols', 'Flags': 'flags' };
// 판에 보이는 차례와 종류 아이콘. 구성 요소(피부색·머리 모양 조각)는 사람 뒤에 이어 보여요.
const SECTIONS = [['smileys', 'Smile'], ['people', 'Hand'], ['animals', 'Paw'], ['food', 'Cup'], ['travel', 'Plane'], ['activities', 'Ball'], ['objects', 'Bulb'], ['symbols', 'Heart'], ['flags', 'Flag']];
const sectionOf = (group) => (group === 'Component' ? 'people' : GROUP_ID[group]);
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
        const draw = (text) => { ctx.clearRect(0, 0, 32, 32); ctx.fillText(text, 0, 0); return new Uint32Array(ctx.getImageData(0, 0, 32, 32).data.buffer); };
        probe = { ctx, draw, tofu: draw('\u{10FFFD}'), width: ctx.measureText('😀').width };
      }
    }
    if (probe.ctx) {
      const wide = probe.ctx.measureText(emoji).width > probe.width * 1.6; // ZWJ 묶음을 모르면 여러 글자로 쪼개져 넓어짐
      ok = !wide && probe.draw(emoji).some((dot, i) => dot !== probe.tofu[i]);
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

// 목록 전체(수천 개)를 한 판에 이어 보여요: 보이는 줄과 위아래 몇 줄만 그리고, 그릴 수 있는 글자인지는 연 뒤 조금씩 확인해요(여는 동작이 멈추지 않게).
const EXTRA = 4;
const CHECK_MS = 6;
const drawn = new Map(); // 종류 → 이 기기가 그릴 수 있는 것만
const listOf = (catalog, id) => {
  if (!drawn.has(id)) drawn.set(id, catalog.filter((row) => sectionOf(row.group) === id && emojiDrawable(row.emoji)));
  return drawn.get(id);
};
/** 이어 보이는 판의 줄: 제목 줄과 cols 개씩의 이모지 줄, 자리(y)와 높이(h) */
export function emojiRows(sections, cols, { title, pitch }) {
  const rows = [];
  let y = 0;
  const add = (row) => { rows.push({ ...row, y }); y += row.h; };
  for (const { id, list } of sections) {
    if (!list.length) continue;
    add({ key: id, id, h: title });
    for (let i = 0; i < list.length; i += cols) add({ key: `${id}-${i}`, id, list: list.slice(i, i + cols), h: pitch });
  }
  return { rows, height: y };
}
const linesOf = (key, list, cols) => Array.from({ length: Math.ceil(list.length / cols) }, (_, i) => ({ key: `${key}-${i * cols}`, list: list.slice(i * cols, (i + 1) * cols) }));
/** 글쇠로 옮겨 갈 자리 { line, col }: 그려지지 않은 줄까지 모두 센 줄 목록(lines)에서 찾아요. 위로 더 갈 곳이 없으면 line -1(검색칸) */
export function emojiStep(lines, { line, col }, key) {
  const last = lines.length - 1;
  const at = (n, c) => ({ line: n, col: Math.min(c, lines[n].list.length - 1) });
  if (key === 'Home') return at(0, 0);
  if (key === 'End') return at(last, Infinity);
  if (key === 'ArrowUp') return line > 0 ? at(line - 1, col) : { line: -1, col: 0 };
  if (key === 'ArrowDown') return at(Math.min(line + 1, last), col);
  if (key === 'ArrowLeft') return col > 0 ? at(line, col - 1) : line > 0 ? at(line - 1, Infinity) : { line, col };
  return col < lines[line].list.length - 1 ? at(line, col + 1) : line < last ? at(line + 1, 0) : { line, col };
}
const STEP_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

// findText: 찾는 칸에 보일 글(폰은 어느 찾는 칸이나 "검색"). 화면 읽기 이름은 그대로예요.
// quickCount: 자주 사용 줄에 보일 최대 개수(기본은 모두). quickFit: 판의 한 줄 칸 수보다 많으면 그만큼만(폰: 한 개가 다음 줄로 혼자 넘어가지 않게, 단추는 손가락 크기 그대로).
export default function EmojiPicker({ onPick, selected = new Set(), menu = false, quickCount = QUICK_EMOJI.length, quickFit = false, findText = '' }) {
  const { t, locale } = useT();
  const [quickCols, quickRef] = useGridColumns(true);
  const quickShown = quickFit && quickCols > 0 ? Math.min(quickCount, quickCols) : quickCount;
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(1); // 확인을 마친 종류의 수
  const [size, setSize] = useState({ title: 28, pitch: 38, top: 0, view: 400 });
  const [scroll, setScroll] = useState(0);
  const box = useRef(null);
  const list = useRef(null);
  useEffect(() => {
    let active = true;
    loadCatalog().then((rows) => { if (active) setCatalog(rows); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!catalog || ready >= SECTIONS.length) return undefined;
    const left = catalog.filter((row) => sectionOf(row.group) === SECTIONS[ready][0]);
    let timer;
    const check = () => {
      const until = performance.now() + CHECK_MS;
      while (left.length && performance.now() < until) emojiDrawable(left.pop().emoji);
      if (left.length) timer = setTimeout(check); else setReady((n) => Math.max(n, ready + 1));
    };
    timer = setTimeout(check, ready === 1 ? 200 : 0); // 판이 뜨는 움직임이 끝난 뒤에
    return () => clearTimeout(timer);
  }, [catalog, ready]);
  const [recent] = useState(() => readRecentEmoji().filter((e) => !QUICK_EMOJI.includes(e))); // 자주 사용에 있는 것은 두 번 보이지 않게
  const search = emojiSearchText(query.trim());
  const found = useMemo(() => {
    if (!catalog || !search) return null;
    const words = search.split(/\s+/);
    return catalog.filter((row) => words.every((word) => row.search.includes(word)) && emojiDrawable(row.emoji));
  }, [catalog, search]);
  const cols = quickCols || (quickFit ? quickCount : QUICK_EMOJI.length);
  const { rows, height } = useMemo(() => emojiRows(!catalog ? [] : found ? [{ id: 'results', list: found }] : SECTIONS.slice(0, ready).map(([id]) => ({ id, list: listOf(catalog, id) })), cols, size), [catalog, found, ready, cols, size]);
  // 줄 높이·판 높이는 그려진 것에서 재요(폰은 단추가 크고, 글자 크기 설정도 따라요)
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const measure = () => {
      const button = el.querySelector('.emoji-btn');
      const next = { title: el.querySelector('.emoji-group-title')?.offsetHeight || 28, pitch: (button?.offsetHeight || 36) + (parseFloat(getComputedStyle(button?.parentElement || el).rowGap) || 0), top: list.current?.offsetTop || 0, view: el.clientHeight };
      setSize((was) => (Object.keys(next).every((k) => was[k] === next[k]) ? was : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const x of [el, ...el.children]) watch.observe(x);
    return () => watch.disconnect();
  }, [!!search, !!catalog]);
  const from = scroll - size.top - EXTRA * size.pitch;
  const to = scroll - size.top + size.view + EXTRA * size.pitch;
  const jump = (id) => {
    const el = box.current;
    if (!el) return;
    const i = SECTIONS.findIndex(([x]) => x === id);
    if (i < 0) { el.scrollTop = 0; return; }
    if (i >= ready) { goal.current = id; setReady(i + 1); return; } // 아직 확인하지 않은 종류: 그 자리까지 바로
    const row = rows.find((r) => r.key === id);
    if (row) el.scrollTop = size.top + row.y;
  };
  const goal = useRef('');
  useEffect(() => { if (goal.current) { const id = goal.current; goal.current = ''; jump(id); } }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = scroll > 0 && ready >= SECTIONS.length && scroll + size.view >= size.top + height - 2;
  const here = search ? '' : end ? SECTIONS.at(-1)[0] : rows.findLast((r) => r.y + size.top <= scroll + 1)?.id || 'frequent';
  const pickInput = query.trim();
  const typed = isEmoji(pickInput) || !!catalog?.some((row) => row.emoji === pickInput);
  const pick = (emoji) => { rememberEmoji(emoji); onPick(emoji); };
  // 자주 사용·최근·목록을 한 줄 목록으로: 글쇠로 옮기기와 화면 읽기 프로그램의 "몇 개 가운데 몇째"가 같이 써요(그려진 것만 보지 않게)
  const quick = useMemo(() => (search ? [] : linesOf('quick', QUICK_EMOJI.slice(0, quickShown), cols)), [search, quickShown, cols]);
  const lately = useMemo(() => (search ? [] : linesOf('recent', recent, cols)), [search, recent, cols]);
  const { lines, first, total } = useMemo(() => {
    const all = [...quick, ...lately, ...rows.filter((r) => r.list)];
    const starts = new Map();
    let n = 0;
    for (const line of all) { starts.set(line.key, n); n += line.list.length; }
    return { lines: all, first: starts, total: n };
  }, [quick, lately, rows]);
  const [held, setHeld] = useState(''); // 초점이 있는 줄: 굴려서 멀어져도 그려 둬요(초점이 사라지지 않게)
  const want = useRef(''); // 초점을 옮길 자리(그린 뒤에)
  const go = ({ line, col }) => {
    if (line < 0) { box.current.parentNode.querySelector('.emoji-search')?.focus(); return; }
    if (!lines[line]) return;
    want.current = `${lines[line].key}:${col}`;
    if (!settle()) setHeld(lines[line].key);
  };
  const settle = () => {
    const el = want.current && box.current?.querySelector(`[data-cell="${want.current}"]`);
    if (!el) return false;
    want.current = '';
    el.focus();
    return true;
  };
  const whole = !catalog || !!search || ready >= SECTIONS.length;
  const toEnd = () => go(emojiStep(lines, { line: 0, col: 0 }, 'End'));
  useLayoutEffect(() => { if (want.current !== 'end') settle(); else if (whole) toEnd(); });
  const goEnd = () => { if (whole) { toEnd(); return; } want.current = 'end'; setReady(SECTIONS.length); setHeld('end'); }; // 아직 확인하지 않은 종류까지 채운 뒤 맨 끝으로
  const cell = (line, col) => ({ 'data-cell': `${line.key}:${col}`, ...(menu ? { 'aria-setsize': total, 'aria-posinset': first.get(line.key) + col + 1 } : {}) });
  const button = (line, col, emoji, name) => <EmojiButton key={emoji} emoji={emoji} name={name} selected={selected.has(emoji)} menu={menu} onPick={pick} place={cell(line, col)} />;
  const onSearchKey = (e) => {
    if (menu && e.key === 'ArrowUp' && !e.nativeEvent.isComposing && lines.length) { e.preventDefault(); e.stopPropagation(); goEnd(); return; }
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !search) return;
    e.preventDefault();
    if (typed) pick(pickInput); else if (found?.length) pick(found[0].emoji);
  };
  const onGridKey = (e) => {
    const [key, col] = (STEP_KEYS.has(e.key) && e.target.closest?.('.emoji-btn')?.dataset.cell?.split(':')) || [];
    const line = lines.findIndex((x) => x.key === key);
    if (line < 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'End') goEnd(); else go(emojiStep(lines, { line, col: Number(col) }, e.key));
  };
  return <div className="emoji-picker" aria-label={t('chat.emoji.pick')}>
    <div className="emoji-top menu-search">
      <Icon.Search size={14} />
      <input className="input emoji-search" aria-label={t('chat.emoji.search')} placeholder={findText || t('chat.emoji.search')} value={query} onChange={(e) => { setQuery(e.target.value); setScroll(0); if (box.current) box.current.scrollTop = 0; }} onKeyDown={onSearchKey} autoFocus={menu} />
      {quickFit && query && <button type="button" className="search-clear" aria-label={t('ai.chat.clear')} onClick={(e) => { setQuery(''); setScroll(0); e.currentTarget.parentNode.querySelector('input').focus(); }}><Icon.Close size={14} /></button>}
    </div>
    {!search && <div className="emoji-tabs" role="group" aria-label={t('chat.emoji.category')}>
      {[['frequent', 'Clock'], ...SECTIONS].map(([id, icon]) => {
        const name = id === 'frequent' ? t('chat.emoji.frequent') : t(`chat.emoji.group.${id}`);
        return <button key={id} type="button" className="emoji-tab" aria-label={name} title={name} aria-current={here === id || undefined} onClick={() => jump(id)}>{React.createElement(Icon[icon], { size: 18 })}</button>;
      })}
    </div>}
    <div className="emoji-scroll" ref={box} onScroll={(e) => setScroll(e.currentTarget.scrollTop)} onKeyDown={onGridKey}
      onFocus={(e) => setHeld(e.target.dataset?.cell?.split(':')[0] || '')} onBlur={(e) => { if (e.relatedTarget && !want.current) setHeld(''); }}>
      {typed && <button type="button" className="emoji-use-input" onClick={() => pick(pickInput)}>{t('chat.emoji.use', { emoji: pickInput })}</button>}
      {!search && <div className="emoji-group"><div className="emoji-group-title">{t('chat.emoji.frequent')}</div><div className="emoji-grid" ref={quickRef}>{quick.map((line) => line.list.map((emoji, i) => button(line, i, emoji)))}</div></div>}
      {!search && recent.length > 0 && <div className="emoji-group"><div className="emoji-group-title">{t('chat.emoji.recent')}</div><div className="emoji-grid">{lately.map((line) => line.list.map((emoji, i) => button(line, i, emoji)))}</div></div>}
      <div className="emoji-list" ref={list} style={{ height }}>
        {rows.filter((r) => (r.y + r.h > from && r.y < to) || r.key === held).map((r) => (r.list
          ? <div key={r.key} className="emoji-grid" style={{ top: r.y }}>{r.list.map(({ emoji, name }, i) => button(r, i, emoji, localEmojiName(locale, emoji) || name))}</div>
          : <div key={r.key} className="emoji-group-title" style={{ top: r.y }}>{r.id === 'results' ? t('chat.emoji.results') : t(`chat.emoji.group.${r.id}`)}</div>))}
      </div>
      {!rows.length && <p className="hint" role="status">{failed ? t('chat.emoji.loadFail') : catalog ? t('chat.emoji.none') : <LoadingText text={t('chat.emoji.loading')} />}</p>}
    </div>
  </div>;
}
function EmojiButton({ emoji, name, selected, onPick, menu, place }) {
  const { t, locale } = useT();
  return <button type="button" role={menu ? 'menuitem' : undefined} className={`emoji-btn${selected ? ' on' : ''}`} aria-label={`${name || localEmojiName(locale, emoji) || t('chat.emoji.label', { emoji })}${selected ? ` ${t('chat.emoji.removeReaction')}` : ''}`} aria-pressed={selected} {...place} onClick={() => onPick(emoji)}>{emoji}</button>;
}

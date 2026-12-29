// 게임 고르기·설정 화면의 작은 부품. Mac(components/Game.jsx)과 폰(mobile/src/ui/Game.jsx)이 같이 써요.
//   useLiveGames·PickNotice·PickMore  고르기 창: 지금 진행 중인 게임 수, 자리가 찼을 때의 한 줄, 1:1 에서 나머지 게임이 있는 곳
//   GameRules                설정 창 맨 위: 무엇을 하는 게임인지 한 줄 + [규칙 보기]로 펼치는 규칙
//   ItemsCount·Stepper·AddTitle  이름 옆 개수(3/12) · − n + · 눌러야 열리는 제목 칸
//   NamePick               사람 고르기(많으면 몇 줄 + 찾기)
import React, { useEffect, useId, useState } from 'react';
import { GAMES_PER_ROOM, GAME_CATALOG, GAME_GROUPS, LIVE_STATUSES } from '../../core/games/index.mjs';
import { groupLabel } from '../lib/gameNames.js';
import { setupDesc, setupLead } from '../lib/games.js';
import { Icon } from '../lib/icons.jsx';
import { PICK_SHOWN, picksByFind } from '../lib/ladder.js';
import { useT } from '../lib/i18n.jsx';
import { SlideGroup } from '../ui/slide.jsx';
import './gameSetup.css';
import { num } from '../lib/format.js';

// 수를 받지 못하면 창이 열려 있는 동안 이 간격으로 조용히 다시 받아요. 그동안에도 고를 수 있고, 가득 찼으면 올릴 때 서버가 알려요(D-24).
const RETRY_MS = [3000, 8000, 20000];

/**
 * 이 대화에서 모집·진행 중인 게임 수(서버 목록으로 셈). live 가 null 이면 아직 모르는 것이라 수를 말하지 않아요.
 * get(path): 방 서버 읽기. on: 고르기 창이 열려 있는지. 답: { live, old(게임을 모르는 옛 서버) }
 */
export function useLiveGames(get, roomId, on = true) {
  const [state, setState] = useState({ live: null, old: false });
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    let timer = null;
    const load = async (tries) => {
      try {
        const r = await get(`/api/rooms/${roomId}/games?limit=50`);
        if (alive) setState({ live: (r?.games || []).filter((g) => LIVE_STATUSES.includes(g.status)).length, old: false });
      } catch (e) {
        if (!alive) return;
        const old = e?.code === 'not_found';
        setState({ live: null, old });
        if (!old && tries < RETRY_MS.length) timer = setTimeout(() => load(tries + 1), RETRY_MS[tries]);
      }
    };
    load(0);
    return () => { alive = false; clearTimeout(timer); };
  }, [on, roomId]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

/** 이 대화에서 열 수 있는 칸인지. 1:1 은 두 사람이 하는 것만, 게임을 모르는 옛 서버면 사다리만(D-24). */
const canPick = (e, { old, dm }) => (!old || e.legacy) && (!dm || e.dmOk);
/** 고르기 창의 묶음과 칸: 열 수 없는 칸은 두지 않아요(1:1 에서 아홉 칸이 같은 까닭을 되풀이했어요). */
export const pickGroups = (opts) => GAME_GROUPS.map((group) => ({ ...group, label: groupLabel(group), entries: GAME_CATALOG.filter((e) => e.group === group.id && canPick(e, opts)) })).filter((g) => g.entries.length);

/** 고르기 창 아래의 한 줄(1:1): 나머지 게임은 채널에 있어요. 다른 데서는 알 길이 없어 하나만 남겨요. */
export function PickMore({ pick, dm }) {
  const { t } = useT();
  const more = GAME_CATALOG.filter((e) => !e.dmOk).length;
  return dm && !pick.old && more ? <p className="game-pick-more">{t('games.gameUi.pickMore', { n: more })}</p> : null;
}

/** 고르기 창 위의 한 줄: 세 판이 다 찼음. 볼 일이 없으면 아무것도 두지 않아요. */
export function PickNotice({ pick }) {
  const { t } = useT();
  if (pick.live >= GAMES_PER_ROOM) return <p className="game-pick-say" role="status">{t('games.gameUi.pickFull', { max: GAMES_PER_ROOM })}</p>;
  return null;
}

/** 문장마다 줄을 나눠요: 긴 규칙을 한 덩어리로 읽지 않게 */
const sentences = (text) => String(text || '').split(/(?<=[.!?])\s+/).filter(Boolean);

/** 설정 창 맨 위 설명: 한 줄만 보이고, 규칙은 눌러서 그 아래에 펼쳐요. */
export function GameRules({ type, onTap = null }) {
  const { t } = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [type]);
  return (
    <div className="gs-lead">
      <p>{setupLead(type)} <button type="button" className="gs-rules-btn" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { onTap?.(); setOpen(!open); }}>{t(open ? 'games.setup.rulesHide' : 'games.setup.rules')}</button></p>
      {open ? <ul id={id} className="gs-rules">{sentences(setupDesc(type)).map((s) => <li key={s}>{s}</li>)}</ul> : null}
    </div>
  );
}

/** 항목·사람 수: 칸 이름 옆에 작게(3/12). 넘치면 붉게 */
export function ItemsCount({ n, max }) {
  const { t } = useT();
  return <small className={`gs-count${n > max ? ' over' : ''}`}>{t('games.gameUi.setup.itemsText', { n, max })}</small>;
}

/** − n + : 작은 수를 고르는 칸(당첨 수). 가운데 수를 눌러 바로 쳐도 돼요(범위 밖은 가까운 값). less·more: 두 단추의 이름(화면 읽기) */
export function Stepper({ label, less, more, value, min = 1, max = 99, disabled = false, onChange }) {
  const [draft, setDraft] = useState(null); // 치는 동안의 글(지웠다 다시 칠 수 있게)
  const type = (text) => {
    const digits = text.replace(/\D/g, '').slice(0, String(max).length + 1);
    setDraft(digits);
    if (digits) onChange(Math.max(min, Math.min(max, Number(digits))));
  };
  return (
    <span className="gs-step" role="group" aria-label={label}>
      <button type="button" aria-label={less} disabled={disabled || value <= min} onClick={() => onChange(value - 1)}><Icon.Minus size={14} /></button>
      <input className="gs-step-n" inputMode="numeric" enterKeyHint="done" autoComplete="off" aria-label={label} disabled={disabled} value={draft ?? value} style={{ width: `${Math.max(2, String(draft ?? value).length) + 1}ch` }}
        onFocus={(e) => e.target.select()} onChange={(e) => type(e.target.value)} onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
          const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
          if (step) { e.preventDefault(); setDraft(null); onChange(Math.max(min, Math.min(max, value + step))); }
        }} />
      <span className="sr-only" aria-live="polite">{draft == null ? value : ''}</span>
      <button type="button" aria-label={more} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}><Icon.Plus size={14} /></button>
    </span>
  );
}

/**
 * 사람 고르기(돌림판·핀볼·오목 상대·사다리, 두 앱 같이). 선택한 사람을 앞에 두고, 많으면 몇 줄만 보인 뒤 찾기 칸으로 더해요.
 * 누르는 동안 자리가 바뀌지 않게 차례는 창을 열 때 정하고, 찾아서 더한 사람만 맨 앞에 와요.
 * people: [{ key, name, label }], chosen: 고른 key, onPick(key, 골라져 있었는지), radio: 한 사람만, full: 더 고를 수 없음(찾기는 돼요),
 * own: 구성원이 아닌 이름도 쓸 수 있을 때(사다리, key 가 이름) { text, onText, onAdd(이름), max, placeholder, add }. Enter 는 찾은 사람, [추가]는 쓴 글자 그대로예요.
 */
export function NamePick({ people, chosen, label, onPick, radio = false, full = false, disabled = false, phone = false, own = null }) {
  const { t } = useT();
  const [mine, setMine] = useState('');
  const text = own ? own.text : mine;
  const setText = own ? own.onText : setMine;
  const [first] = useState(() => new Set(chosen));
  const [found, setFound] = useState([]);
  const [said, setSaid] = useState(''); // 칸에서 더한 사람을 화면 읽기에 한 번 알려요(눈에는 맨 앞에 보임)
  const [all, setAll] = useState(false); // 선택한 사람이 몇 줄을 넘으면 +n 으로 접어 둬요
  const find = picksByFind(people);
  const q = (find ? text : '').trim().toLocaleLowerCase();
  const order = find ? [...found.map((k) => people.find((p) => p.key === k)).filter(Boolean), ...[...people].sort((a, b) => first.has(b.key) - first.has(a.key)).filter((p) => !found.includes(p.key))] : people;
  const top = find ? Math.max(PICK_SHOWN, found.length) : order.length;
  const more = q ? [] : order.slice(top).filter((p) => chosen.includes(p.key));
  const hits = q ? order.filter((p) => p.name.toLocaleLowerCase().includes(q)) : [];
  const shown = q ? hits.slice(0, PICK_SHOWN) : [...order.slice(0, top), ...(all ? more : [])];
  const front = (key) => setFound((cur) => [key, ...cur.filter((k) => k !== key)]);
  const pick = (p, on) => {
    if (q) { if (!on) front(p.key); setText(''); }
    onPick(p.key, on);
  };
  const say = (name) => setSaid(t('games.gameUi.setup.added', { name }));
  const addTyped = () => {
    const name = text.trim();
    if (!name || full) return;
    if (!chosen.includes(name)) say(name);
    front(name);
    own.onAdd(name);
    setText('');
  };
  // 똑같은 이름이 있으면 그 사람, 없으면 맨 앞에 보이는 아직 고르지 않은 사람. 아무도 맞지 않을 때만 쓴 이름을 더해요
  const enter = () => {
    if (!hits.length) { if (own) addTyped(); return; }
    const p = (hits.some((x) => x.name === text.trim()) ? hits.filter((x) => x.name === text.trim()) : hits).find((x) => !chosen.includes(x.key));
    if (p && !full) { pick(p, false); say(p.name); }
  };
  const ph = own ? own.placeholder : t('games.gameUi.setup.find');
  const field = own || find ? <input className={`input${own ? '' : ' game-people-find'}`} value={text} maxLength={own?.max} disabled={disabled} placeholder={ph} aria-label={ph} enterKeyHint={own ? 'done' : 'search'} autoComplete="off" onChange={(e) => { setSaid(''); setText(e.target.value); }}
    onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); enter(); } }} /> : null;
  const Box = radio ? SlideGroup : 'div';
  return (
    <>
      <Box {...(radio ? { variant: 'ring', role: 'radiogroup' } : { role: 'group' })} className="game-people" aria-label={label}>
        {shown.map((p) => {
          const on = chosen.includes(p.key);
          return <button key={p.key} type="button" {...(radio ? { role: 'radio', 'aria-checked': on } : { 'aria-pressed': on })} className={`game-person${on ? ' on' : ''}`} disabled={disabled || (!on && full)} onClick={() => pick(p, on)}>
            {on ? <Icon.Check size={phone ? 14 : 12} /> : null}{p.label ?? p.name}</button>;
        })}
        {more.length && !all ? <button type="button" className="game-person" disabled={disabled} aria-label={t('games.gameUi.setup.moreChosen', { n: more.length })} onClick={() => setAll(true)}>+{num(more.length)}</button> : null}
        {q && !shown.length && !own ? <p className="game-people-none" role="status">{t('nav.people.noMatch', { q: text.trim() })}</p> : null}
      </Box>
      {own ? <div className="ladder-add">{field}<button type="button" className="btn" disabled={disabled || full || !text.trim()} onClick={addTyped}>{own.add}</button></div> : field}
      {field ? <span className="sr-only" role="status">{said}</span> : null}
    </>
  );
}

/** "+ 제목 붙이기": 늘 맨 끝 한 줄이고, 누르면 그 자리에 칸이 열려요. 쓰던 제목이 있으면 처음부터 열려 있어요. */
export function AddTitle({ value, max, label, add, placeholder, disabled = false, onChange, onTap = null, className = 'field' }) {
  const { t } = useT();
  const id = useId();
  const [open, setOpen] = useState(!!value);
  const [byTap, setByTap] = useState(false);
  if (value && !open) setOpen(true); // 쓰던 값이 창이 열린 뒤에 채워질 때(폰 시트)
  if (!open) return <button type="button" className="gs-add" disabled={disabled} onClick={() => { onTap?.(); setByTap(true); setOpen(true); }}><Icon.Plus size={14} />{add}</button>;
  return (
    <div className={className}>
      <label htmlFor={id}>{label}<span className="optional">{t('ui.optional')}</span></label>
      <input id={id} className="input" autoFocus={byTap} value={value} maxLength={max} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

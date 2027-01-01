// 글 속의 사람 이름: 잠긴 글에는 이름 대신 "누구인지"(사람 번호)만 넣고, 이름은 보일 때마다 서버가 준 지금 이름으로 그려요.
// 그래서 프로필을 비공개로 바꾸거나 이름을 고치면 전에 쓴 글의 @이름·인용한 글쓴이도 함께 바뀌어요(docs/e2ee-design.md "글 속의 이름").
// 순수 모듈이에요. 이 파일의 사본이 server/test/support/ 에 있어요. 고치면 사본도 같게 맞춰요.
//
// 잠그는 쪽: hidePeople(content, 방 사람들) → 이름 자리를 표시(PERSON)로 바꿈, peopleIn(content) → 서버에 알릴 사람 번호(글자·자리는 알리지 않음)
// 여는 쪽:   drawPeople(content, names) → 표시를 지금 이름으로. names 는 서버가 글마다 싣는 { 번호: 그 자리에서 보이는 이름 }
// 열린 화면: renamePerson(값, { userId, name }) → 이미 그린 글·줄의 이름을 새 이름으로
// 보내지 않은 글: saidNames(글, 방 사람들) → 글에 적은 @이름이 누구인지 함께 남김, followNames(글, 남긴 것, 방 사람들) → 그사이 바뀐 이름을 따라감
import { i18nFor } from './i18n/index.mjs';
import { l10nLang, l10nMatches } from './l10n.mjs';
import { LADDER_LABEL_MAX, LADDER_TITLE_MAX, ladderText } from './ladder.mjs';
import { POLL_OPTION_MAX, POLL_QUESTION_MAX } from './poll.mjs';

/** 한 글에 담는 사람 수의 상한(서버 PEOPLE_MAX 와 같음) */
export const PEOPLE_MAX = 200;
// 사람이 칠 수 없는 글자(유니코드 사용자 영역)로 감싸요. 본문에 이 모양을 직접 넣은 글은 잠글 때 감싼 글자를 떼요.
const OPEN = '\uE000', CLOSE = '\uE001';
const PERSON = /\uE000(\d{1,15})\uE001/g, MARKS = /[\uE000\uE001]/g;
const personMark = (id) => `${OPEN}${id}${CLOSE}`;
const UNKNOWN = '알 수 없음'; // hangul-ok: 서버가 이름을 주지 않은 사람(본문은 AI 로 가고 색인에 저장되어 언어를 고정해요)
const NOT_TEXT = new Set(['files', 'threadFiles', 'mid', 'game', 'l10n', 'prints']); // 파일 이름·열쇠·글 식별자·지문은 사람 이름을 찾지 않아요
const NAME_PARAMS = ['name', 'asker']; // 앱이 올리는 안내 글(notes.question.*)에서 사람 이름이 드는 칸
const CODE = /(\x60{3}[\s\S]*?(?:\x60{3}|$)|\x60[^\x60\n]*\x60)/; // 백틱(\x60)으로 감싼 코드 안의 @는 이름이 아니에요(말풍선도 색을 칠하지 않아요)
const ALL_WORDS = '(?:all|everyone|전체|모두)'; // hangul-ok: 모두를 부르는 말(app/src/lib/mentions.js ALIASES)

const isId = (v) => Number.isSafeInteger(v) && v > 0;
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = (v) => (typeof v === 'string' ? v : '');

// 바뀐 것이 없으면 같은 값을 돌려줘요(화면이 다시 그리지 않게)
function mapText(v, fn, skip = null) {
  if (typeof v === 'string') return fn(v);
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = v.map((x) => mapText(x, fn, skip));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  let out = v;
  for (const [k, x] of Object.entries(v)) {
    if (skip?.has(k)) continue;
    const y = mapText(x, fn, skip);
    if (y !== x) { if (out === v) out = { ...v }; out[k] = y; }
  }
  return out;
}

/** 이 글을 잠그려면 방 사람들의 이름이 필요한지 */
export const needsPeople = (content) => !!content && (!!content.ladder || (content.l10n?.key || '').startsWith('notes.question.') || hasAt(content));
const hasAt = (content) => {
  let hit = false;
  mapText(content, (s) => { hit ||= s.includes('@'); return s; }, NOT_TEXT);
  return hit;
};

// 글에서 "@이름"을 찾는 식. 긴 이름부터 맞춰요("@가온유"를 "@가온"으로 보지 않게 함께 나올 수 있는 이름을 모두 넣어요).
// 메일 주소(me@kim.com)·다른 낱말(@kimberly)·모두를 부르는 말은 이름이 아니에요
function atNames(names) {
  const source = [...new Set(names)].filter((n) => nameOf(n).trim()).sort((a, b) => b.length - a.length).map((n) => {
    const over = new RegExp(`^${ALL_WORDS}`, 'i').test(n) ? '' : `(?!${ALL_WORDS}(?![\\p{Script=Latin}\\p{N}_]))`;
    return `${over}${escaped(n)}${/(?:\p{Script=Latin}|\p{N})$/u.test(n) ? '(?![\\p{Script=Latin}\\p{N}_])' : ''}`;
  }).join('|');
  return source ? new RegExp(`(?<![\\p{L}\\p{N}_@])@(${source})`, 'giu') : null;
}
// 찾은 이름 자리를 fn(이름)이 준 글자로 바꿔요(없으면 그대로). 백틱으로 감싼 코드는 건너뛰어요
const swapAt = (s, at, fn) => (at && s.includes('@') ? s.split(CODE).map((part, i) => (i % 2 ? part : part.replace(at, (all, name) => {
  const to = fn(name);
  return to ? `@${to}` : all;
}))).join('') : s);

/**
 * 본문의 @이름을 표시로 바꾸는 함수를 만들어요. 긴 이름부터 맞춰 "@김민수"가 "김민"이 되지 않고, 같은 이름이 여럿이면 부른 사람(called)부터 나온 차례대로예요.
 * "@가온님의 봇" 처럼 이름으로 시작하는 봇 부르기도 이름 자리만 바뀌어요.
 */
function hider(people, called, seen) {
  const byName = new Map();
  for (const p of [...people].sort((a, b) => called.includes(b.userId) - called.includes(a.userId))) {
    if (!isId(p?.userId) || !nameOf(p.name).trim()) continue;
    const ids = byName.get(p.name) || byName.set(p.name, []).get(p.name);
    if (!ids.includes(p.userId)) ids.push(p.userId);
  }
  const turns = new Map();
  // 이미 담을 만큼 담은 글에 새 사람을 더하지 않아요(이름을 모르는 표시가 남지 않게)
  const markFor = (name) => {
    const ids = byName.get(name), nth = turns.get(name) || 0;
    const id = ids[Math.min(nth, ids.length - 1)];
    if (!seen.has(id) && seen.size >= PEOPLE_MAX) return null;
    turns.set(name, nth + 1);
    seen.add(id);
    return personMark(id);
  };
  const at = atNames([...byName.keys()]);
  return {
    text: (s) => swapAt(s, at, (name) => (byName.has(name) ? markFor(name) : null)),
    exact: (s) => (byName.has(s) ? markFor(s) ?? s : s),
    id: (id) => { if (!seen.has(id) && seen.size >= PEOPLE_MAX) return false; seen.add(id); return true; },
  };
}

/**
 * 잠글 내용에서 사람 이름을 표시로 바꿔요. 글을 고칠 때처럼 이미 표시가 든 값을 다시 넣어도 그대로 남아요(typed: 사람이 방금 친 글은 앞에서 cleanTyped 로 떼요).
 * people: [{ userId, name }] 방 사람들(고치는 글이면 그 글에 있던 사람도) · called: 부른 사람 번호(같은 이름이 여럿일 때 먼저)
 */
export function hidePeople(content, people, called = []) {
  const seen = new Set(peopleIn(content));
  const h = hider(people || [], called, seen);
  const { quotes, ladder, l10n, ...rest } = content;
  const out = mapText(rest, h.text, NOT_TEXT);
  const next = out === rest ? { ...rest } : out;
  // 인용: 글쓴이는 번호(authorId)가 이미 있어 이름 자리도 그 번호로 둬요
  if (quotes !== undefined) next.quotes = Array.isArray(quotes) ? quotes.map((q) => (isId(q?.authorId) && h.id(q.authorId) ? { ...q, author: personMark(q.authorId), text: h.text(nameOf(q.text)) } : q)) : quotes;
  // 사다리: 참가자 칸에는 @ 없이 이름이 들어요. 본문은 사다리에서 만든 글이라 다시 만들어요
  if (ladder !== undefined) {
    next.ladder = { ...ladder, players: ladder.players.map(h.exact) };
    next.text = ladderText(next.ladder);
  }
  // 안내 글: 본문은 사전 글에 이름을 넣어 만든 것이라, 이름 자리를 바꾼 값으로 다시 만들어요(조사도 그릴 때 새 이름에 맞아요)
  if (l10n !== undefined) {
    next.l10n = l10n;
    if (String(l10n?.key || '').startsWith('notes.question.')) {
      const params = { ...l10n.params };
      for (const k of NAME_PARAMS) if (typeof params[k] === 'string') params[k] = h.exact(params[k]);
      const text = drawnBy({ ...l10n, params });
      if (text !== null && l10nMatches(l10n, content.text)) { next.l10n = { ...l10n, params }; next.text = text; }
    } else {
      // 그 밖의 안내 글은 본문과 재료를 똑같이 바꿔요. 맞지 않게 되면(재료의 글을 사전이 잘라 쓴 때 등) 본문만 남겨요
      const params = mapText(l10n.params || {}, h.text);
      if (next.text !== content.text || params !== l10n.params) {
        const text = drawnBy({ ...l10n, params });
        if (text !== null && l10nMatches(l10n, content.text)) { next.l10n = { ...l10n, params }; next.text = text; }
        else delete next.l10n;
      }
    }
  }
  return next;
}
const drawnBy = (l10n) => {
  const tr = i18nFor(l10nLang(l10n));
  try { const text = tr?.has(l10n.key) ? tr.t(l10n.key, l10n.params) : null; return typeof text === 'string' ? text : null; } catch { return null; }
};

/** 사람이 친 글에 표시를 감싸는 글자가 있으면 모두 떼요(남의 이름을 불러오지 못하게. 겹쳐 넣어 떼고 나면 표시가 되는 것도 막아요) */
export const cleanTyped = (v) => mapText(v, (s) => s.replace(MARKS, ''));

/**
 * 글에 적은 @이름이 누구인지 { 번호: 이름 }. 보내기 전에 그 사람이 이름을 바꾸거나 비공개로 돌려도 알아보게 글과 함께 남겨요.
 * 같은 이름이 여럿이면 고른 사람(picked: [{ userId }])만, 고르지 않았으면 남기지 않아요.
 */
export function saidNames(text, members, picked = []) {
  const out = {};
  if (!nameOf(text).includes('@')) return out;
  const said = new Set();
  swapAt(text, atNames(members.map((m) => m?.name)), (name) => { said.add(name); });
  for (const name of said) {
    const same = members.filter((m) => m.name === name && isId(m.userId));
    const one = same.length > 1 ? same.filter((m) => picked.some((p) => p.userId === m.userId)) : same;
    if (one.length === 1) out[one[0].userId] = name;
  }
  return out;
}

/** 쓰던 글의 @옛 이름을 지금 이름으로. saved: 글과 함께 남긴 saidNames → { text, names } */
export function followNames(text, saved, members, picked = []) {
  const kept = Object.entries(saved || {}).filter(([, name]) => nameOf(name) && text.includes(`@${name}`));
  const now = new Map(members.map((m) => [m?.userId, m?.name]));
  const moved = new Map(kept.filter(([id, name]) => nameOf(now.get(Number(id))).trim() && now.get(Number(id)) !== name).map(([id, name]) => [name, now.get(Number(id))]));
  const at = moved.size ? atNames([...moved.keys(), ...now.values()]) : null;
  const next = swapAt(text, at, (name) => moved.get(name));
  // 나간 사람의 이름은 그대로 들고 있어요(보낼 때 누구인지 알게)
  return { text: next, names: { ...Object.fromEntries(kept.filter(([id]) => !now.has(Number(id)))), ...saidNames(next, members, picked) } };
}

/** 내용에 든 사람 번호들(서버에는 이 번호만 알려요) */
export function peopleIn(...values) {
  const ids = new Set();
  for (const v of values) mapText(v, (s) => { if (s.includes(OPEN)) for (const m of s.matchAll(PERSON)) ids.add(Number(m[1])); return s; });
  return [...ids].filter(isId).slice(0, PEOPLE_MAX);
}

/** 글자의 표시를 지금 이름으로. 서버가 모르는 사람이면 unknown */
export const drawText = (s, names, unknown = UNKNOWN) => (typeof s === 'string' && s.includes(OPEN)
  ? s.replace(PERSON, (_, id) => nameOf(names?.[id]).trim() || unknown) : s);

/** 잠긴 내용의 표시를 모두 지금 이름으로. 표시가 없으면 같은 값 */
export function drawPeople(content, names) {
  if (!content || !peopleIn(content).length) return content;
  const draw = (s) => drawText(s, names);
  const { quotes, ladder, poll, l10n, ...rest } = content;
  const out = { ...mapText(rest, draw) };
  if (quotes !== undefined) out.quotes = Array.isArray(quotes) ? quotes.map((q) => ({ ...mapText(q, draw), ...(typeof q?.author === 'string' ? { author: drawText(q.author, names, '') } : {}) })) : quotes;
  // 이름이 길어져 칸의 상한을 넘으면 줄여요(넘친 채로 두면 모양 확인에서 걸려 카드가 사라져요)
  if (poll !== undefined) out.poll = poll && typeof poll === 'object' ? { ...poll, question: cut(draw(poll.question), POLL_QUESTION_MAX), options: Array.isArray(poll.options) ? apart(poll.options.map(draw), POLL_OPTION_MAX) : poll.options } : poll;
  if (ladder !== undefined) {
    out.ladder = ladder && typeof ladder === 'object' && Array.isArray(ladder.players)
      ? { ...mapText(ladder, draw), ...(ladder.title ? { title: cut(draw(ladder.title), LADDER_TITLE_MAX) } : {}), players: apart(ladder.players.map(draw), LADDER_LABEL_MAX) } : ladder;
    try { out.text = ladderText(out.ladder); } catch { /* 모양이 맞지 않는 사다리는 여는 쪽이 걸러요 */ }
  }
  // 안내 글은 잠긴 그대로 본문과 맞는지 먼저 보고, 맞을 때만 새 이름으로 다시 만들어요
  if (l10n !== undefined) {
    if (peopleIn(l10n).length) {
      const next = { ...l10n, params: mapText(l10n.params, draw) };
      const text = l10nMatches(l10n, content.text) ? drawnBy(next) : null;
      if (text !== null) { out.l10n = next; out.text = text; }
    } else out.l10n = l10n;
  }
  return out;
}
const cut = (v, max) => (typeof v === 'string' && v.length > max ? v.slice(0, max).replace(/[\ud800-\udbff]$/, '') : v);
// 같은 칸이 둘이 되지 않게 뒤엣것에 번호를 붙여요(둘 다 이름을 모르는 사람일 때 등)
function apart(list, max) {
  const used = new Set();
  return list.map((v) => {
    let out = cut(v, max);
    for (let n = 2; typeof out === 'string' && used.has(out); n++) out = `${cut(v, max - 1 - String(n).length)} ${n}`;
    used.add(out);
    return out;
  });
}

// 화면의 값에서 사람 번호와 이름이 짝인 칸들
const PAIRS = [['authorId', 'authorName'], ['authorId', 'author'], ['targetUserId', 'targetName'], ['decidedBy', 'decidedByName'], ['pinnedBy', 'pinnedByName'],
  ['ownerId', 'ownerName'], ['updatedBy', 'updatedByName'], ['userId', 'userName'], ['userId', 'name']];
const PERSON_KEYS = new Set(['by', 'owner', 'previous', 'people']); // { id, name } 이 사람인 칸(그 밖의 id·name 은 파일·봇일 수 있어요)

/**
 * 열려 있는 화면의 값(방·스레드·목록 줄)에서 한 사람의 이름을 새 이름으로 바꿔요. 바뀐 것이 없으면 같은 값을 돌려줘요.
 * 글 속의 @이름은 그 글에 실린 names 로 누구인지 아는 것만 바꿔요. said·saidPlayers: 이름을 그리기 전의 본문과 사다리 참가자(core/content.mjs openMessage)
 */
export function renamePerson(value, { userId, name } = {}) {
  if (!isId(userId) || !nameOf(name).trim()) return value;
  const walk = (v, key) => {
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      const out = v.map((x) => walk(x, key));
      return out.some((x, i) => x !== v[i]) ? out : v;
    }
    let out = v;
    const put = (k, x) => { if (x !== out[k]) { if (out === v) out = { ...v }; out[k] = x; } };
    const old = nameOf(v.names?.[userId]);
    if (old && old !== name) {
      // "@가온"을 바꾸면서 "@가온유"까지 건드리지 않게, 이 글에 나오는 이름을 긴 것부터 맞춰 봐요
      const at = atNames(Object.values(v.names)), names = { ...v.names, [userId]: name };
      const said = (s) => swapAt(s, at, (n) => (n === old ? name : null));
      for (const [k, x] of Object.entries(v)) if (!['names', 'said', 'saidPlayers', 'l10n', 'thread', 'threadRoot', 'decision'].includes(k)) put(k, mapText(x, said, NOT_TEXT));
      // 이름이 같은 사람이 한 글에 함께 나와도 그 사람 자리만 바뀌게, 이름을 그리기 전의 글이 있으면 그것으로 다시 그려요
      if (nameOf(v.said) && drawText(v.said, v.names) === v.body) put('body', drawText(v.said, names));
      // 사다리: 참가자 칸에는 @ 없이 이름이 들어요
      const players = v.meta?.ladder?.players;
      if (Array.isArray(players) && (v.saidPlayers?.includes?.(personMark(userId)) || players.includes(old))) {
        const drawn = (by) => apart(v.saidPlayers.map((p) => drawText(p, by)), LADDER_LABEL_MAX);
        const sure = Array.isArray(v.saidPlayers) && drawn(v.names).join('\n') === players.join('\n'); // 같은 이름이 둘이어도 그 사람 칸만 바뀌게
        const ladder = { ...out.meta.ladder, players: sure ? drawn(names) : apart(players.map((p) => (p === old ? name : p)), LADDER_LABEL_MAX) };
        put('meta', { ...out.meta, ladder });
        try { put('body', ladderText(ladder)); } catch { /* 모양이 맞지 않는 사다리는 본문을 그대로 둬요 */ }
      }
      if (v.l10n) {
        const params = { ...mapText(v.l10n.params || {}, said) };
        for (const k of NAME_PARAMS) if (params[k] === old) params[k] = name;
        put('l10n', { ...v.l10n, params });
        put('body', drawnBy(out.l10n) ?? out.body);
      }
      put('names', names);
    }
    for (const [id, field] of PAIRS) if (out[id] === userId && typeof out[field] === 'string') put(field, name);
    if (PERSON_KEYS.has(key) && out.id === userId && typeof out.name === 'string') put('name', name);
    for (const [k, x] of Object.entries(out)) if (x && typeof x === 'object' && k !== 'names' && k !== 'l10n') put(k, walk(x, k));
    return out;
  };
  return walk(value, '');
}

// 일하는 중에 끼워 넣은 내 말(steered)을 보낸 자리에 그립니다(순수 함수, Mac·폰이 같이 씀. 시험: test/steerOrder.test.mjs).
// 기록은 그대로 두고 그릴 때만 다시 놓아요. 끼워 넣은 말은 그 차례의 답 줄보다 먼저 기록되지만(답 줄은 차례가 끝날 때 한 줄로 붙음),
// 화면에서는 그때까지 한 일 다음, 그 뒤에 한 일·답 앞에 보여요(Claude·Codex 앱과 같게).
// 자리 표시: 끼워 넣은 내 말의 streamId(그 차례)·afterPart(그때 마지막 조각의 번호, '' 면 조각이 하나도 없을 때).
// 폰이 받는 답 줄은 조각 번호를 새로 매겨, Mac 이 답 줄에 steers: [{ id: 내 말 번호, after: 폰 쪽 조각 번호 }] 를 따로 실어요.
// 자리 표시가 없는 옛 기록·옛 Mac 의 자료는 예전처럼(답 줄 위) 그려요.

import { askHomes } from './askRows.js';

const isTurn = (e) => e?.type === 'ai' || e?.type === 'error';
const hasSpot = (e) => e?.type === 'me' && e.steered === true && typeof e.afterPart === 'string';

/**
 * 조각을 끼워 넣은 자리마다 나눕니다. afters: 자리마다 그때 마지막 조각의 번호('' 면 맨 앞, 찾지 못하면 맨 끝).
 * 보조 AI 안의 조각(parent)은 부모 조각이 있는 묶음에, 승인한 요청은 그 도구가 있는 묶음에 둡니다(그 칸·그 줄 안에 그려지므로).
 * → afters.length + 1 개의 조각 묶음
 */
export function splitParts(parts, afters) {
  const list = Array.isArray(parts) ? parts : [];
  const index = new Map(list.map((p, i) => [p?.id, i]));
  const cuts = [];
  for (const a of afters) {
    const at = a === '' ? 0 : index.has(a) ? index.get(a) + 1 : list.length;
    cuts.push(Math.max(at, cuts.at(-1) || 0));
  }
  const out = Array.from({ length: cuts.length + 1 }, () => []);
  const segOf = new Map();
  const segs = list.map((p, i) => {
    let s = 0;
    while (s < cuts.length && i >= cuts[s]) s += 1;
    if (p?.parent && segOf.has(p.parent)) s = segOf.get(p.parent);
    segOf.set(p?.id, s);
    return s;
  });
  const homes = askHomes(list);
  list.forEach((p, i) => out[homes.has(p?.id) ? segOf.get(homes.get(p.id)[0]) : segs[i]].push(p));
  return out;
}

const timeOf = (e) => Date.parse(e?.at || '') || 0;

// 묶음 끝의 본 글 조각(답으로 보는 글: 끝에 붙은 승인·질문·알림·훅 줄은 건너뜀)
const skipEnd = (p) => (p?.kind === 'approval' && p.state === 'pending') || p?.kind === 'question' || p?.kind === 'notice' || (p?.kind === 'tool' && p.group === 'hook');
function endTexts(seg) {
  let end = seg.length;
  while (end > 0 && skipEnd(seg[end - 1])) end -= 1;
  let i = end;
  while (i > 0 && seg[i - 1]?.kind === 'text' && !seg[i - 1].parent) i -= 1;
  return seg.slice(i, end).filter((p) => String(p.text || '').trim());
}

/**
 * 답이 여럿인 차례(answerTexts, 기록 글은 그 답들을 빈 줄로 이은 것)에서 앞 묶음에 이미 보인 답을 가려요(순수).
 * 보이는 글을 앞에서부터 차례로 답과 견줘요(answerTexts[0..j]). 마지막 답은 늘 마지막 줄에 남겨요.
 * 잘리지 않은 조각이 답과 똑같으면 마지막 줄 글에서 그 답을 빼요(from: 글의 몇 번째 글자부터 그릴지).
 * 조각이 잘렸으면(폰, cut) 그 조각을 앞 묶음에서 빼고(hide) 답 전체는 마지막 줄에 둬요. 그 뒤로 맞은 조각도 앞 묶음에서 빼요(글은 앞에서부터만 뺌).
 * tail: 답 줄에 붙는 마지막 묶음(말을 끼워 넣지 않고 답이 여럿인 차례 포함). 글은 어디에 있든 모두 보이므로 모든 묶음의 글을 견줘요.
 * 주지 않으면 앞 묶음마다 끝의 글만 봐요(나머지 글을 접는 1.0.0 폰용).
 * cap: 마지막 줄에 실리는 글의 상한(폰). 그 안에 조각만큼 실리지 않는 답은 조각을 빼지 않아요(빼면 어디에도 안 보임).
 * → { from, hide: [조각 번호] }
 */
export function shownAnswer(heads, texts, tail = null, cap = Infinity) {
  const none = { from: 0, hide: [] };
  if (!Array.isArray(texts) || texts.length < 2) return none;
  let j = 0;
  let taken = 0; // 글에서 뺀 답 수
  let kept = false; // 잘린 조각이 맞아 그 뒤의 답은 마지막 줄에 둠
  let start = 0; // texts[j] 가 글에서 시작하는 자리
  const hide = [];
  const wrote = (p) => p?.kind === 'text' && !p.parent && !p.sub && String(p.text || '').trim();
  for (const list of tail ? [...heads, tail].map((seg) => seg.filter(wrote)) : heads.map(endTexts)) {
    for (const p of list) {
      if (j >= texts.length - 1) break;
      const have = String(p.text).trim();
      const want = String(texts[j] ?? '').trim();
      const same = p.cut !== true && have === want;
      if (!same && !(p.cut === true && want.startsWith(have))) continue;
      if (!same) kept = true;
      if (kept && Math.min(cap - start, want.length) >= have.length) hide.push(p.id);
      start += String(texts[j]).length + 2;
      j += 1;
      if (!kept) taken = j;
    }
  }
  const from = texts.slice(0, taken).reduce((n, x) => n + String(x).length + 2, 0);
  return { from, hide };
}
/** 기록 줄(Mac)의 답 여럿. 기록 글이 그 답들을 이은 것일 때만(아니면 null). 마지막 답이 앱이 뺀 목록뿐이면 빈 글이에요(core/delivery.mjs) */
export function answersOf(e) {
  const texts = Array.isArray(e.answerTexts) && e.answerTexts.length > 1 ? e.answerTexts.map((x) => String(x ?? '')) : null;
  return texts && String(e.text ?? '').trimEnd() === texts.join('\n\n').trimEnd() ? texts : null;
}
const answerDedupe = (e, segs) => shownAnswer(segs.slice(0, -1), answersOf(e), segs.at(-1));
// 끼워 넣은 말이 없어도 답이 여럿이라 조각에 앞의 답이 남은 줄
const manyAnswers = (e) => isTurn(e) && Array.isArray(e.parts) && (!!e.shown || !!answersOf(e));

/**
 * 차례의 펼침 열쇠: 도는 동안 펼친 목록이 끝난 뒤의 기록 줄에서도 펼친 채 이어지게, 두 자리가 같은 열쇠를 써요.
 * Mac 의 기록 줄은 차례 번호를 streamId 로, 폰이 받은 줄은 turn 으로 가져요(없으면 줄 번호). foldKey: 나누거나 합친 줄이 스스로 정한 열쇠
 */
export const foldOf = (e) => e?.foldKey || e?.streamId || e?.turn || e?.id || '';
/** 끼워 넣은 말로 나눈 앞 묶음의 열쇠. me: 그 묶음을 끝낸 말 */
export const segFold = (turn, me) => `${turn}:${me?.id ?? ''}`;

const cardedOf = new WeakMap(); // 내 말 줄 → 카드에 보이는 모양(같은 줄이면 같은 객체라 다시 그리지 않아요)
const cardId = (id) => String(id ?? '').slice(0, 80); // 폰의 조각 번호는 80자까지
/**
 * 질문 카드의 답으로 보낸 내 말(askRef: 그 카드의 조각 번호)에 inCard 를 정해요: 그 카드가 답과 함께 이 화면에 있을 때만 true 라 말풍선을 두지 않고, 없으면 말풍선으로 보여요.
 * 사람이 쓴 답은 어떤 경우에도 한 번은 보여야 해요: 카드가 든 줄은 다른 쪽에 있거나, 가져올 때 잘리거나, 앱이 갑자기 꺼져 남지 않을 수 있어요.
 * entries: 이 화면이 그릴 줄만(다시 한 요약의 앞선 줄은 뺀 뒤) · 폰의 줄은 카드를 questions 로 받아요 · live: 지금 도는 차례의 조각(답은 곧 채워짐)
 */
export function withCards(entries, live = []) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.some((e) => e?.type === 'me' && (e.askRef || e.inCard))) return list;
  const isCard = (p) => p?.kind === 'question';
  const seen = new Set((live || []).filter(isCard).map((p) => cardId(p.id)));
  for (const e of list) {
    if (!isTurn(e)) continue;
    for (const p of [...(Array.isArray(e.parts) ? e.parts : []), ...(Array.isArray(e.questions) ? e.questions : [])]) if (isCard(p) && p.answers && Object.keys(p.answers).length) seen.add(cardId(p.id));
  }
  return list.map((e) => {
    if (e?.type !== 'me' || !(e.askRef || e.inCard)) return e;
    const shown = !!e.askRef && seen.has(cardId(e.askRef));
    if (shown === !!e.inCard) return e;
    if (!shown) { const { inCard, ...rest } = e; return rest; }
    if (!cardedOf.has(e)) cardedOf.set(e, { ...e, inCard: true });
    return cardedOf.get(e);
  });
}
/** 지금 도는 차례의 질문 카드 번호들을 한 글로: 진행 조각이 올 때마다 기록을 다시 세지 않게 */
export const liveCards = (parts) => (parts || []).filter((p) => p?.kind === 'question').map((p) => p.id).join('\n');

/**
 * 기록 줄을 그릴 순서로 바꿉니다. liveStreamId: 지금 도는 차례(없으면 null).
 * - 끝난 차례: 답 줄(ai·error) 앞에 그 차례의 일을 끼워 넣은 자리마다 나눠 '한 일' 줄(type 'aiSteps')로 두고, 그 사이에 끼워 넣은 내 말을 둡니다.
 *   마지막 묶음은 원래 답 줄에(parts 만 바꿈, 모든 조각은 turnParts 에: 바뀐 파일 카드는 차례 전체로 셈).
 *   걸린 시간(took)을 알면 묶음마다 나눠요(시작→끼워 넣은 때→…→끝).
 * - 도는 차례: 그 차례에 끼워 넣은 내 말은 기록 줄에서 빼고 live 로 돌려줘요(화면이 진행 조각 사이에 그림).
 * → { rows, live: [{ entry, after }] }
 */
export function placeSteers(entries, { liveStreamId = null } = {}) {
  const all = Array.isArray(entries) ? entries : [];
  const inCard = (e) => e?.inCard === true && e.steered === true; // 질문 카드에 답으로 보이는 말(withCards)은 차례를 나누지 않아요
  const list = all.some(inCard) ? all.filter((e) => !inCard(e)) : all;
  if (!list.some((e) => hasSpot(e) || manyAnswers(e) || (isTurn(e) && Array.isArray(e.steers) && e.steers.length))) return { rows: list, live: [] };
  const byId = new Map(list.map((e) => [e?.id, e]));
  const order = new Map(list.map((e, i) => [e, i]));
  const links = new Map(); // 답 줄 → [{ me, after }]
  const moved = new Set();
  const link = (turn, me, after) => {
    if (!links.has(turn)) links.set(turn, []);
    links.get(turn).push({ me, after });
    moved.add(me);
  };
  // 1) 답 줄이 알려 준 자리(폰: 폰 쪽 조각 번호)
  for (const e of list) {
    if (!isTurn(e) || !Array.isArray(e.steers)) continue;
    for (const s of e.steers) {
      const me = byId.get(s?.id);
      if (me?.type === 'me' && me.steered === true && !moved.has(me) && typeof s.after === 'string' && order.get(me) < order.get(e)) link(e, me, s.after);
    }
  }
  // 2) 내 말이 가진 자리: 같은 차례(streamId)의 다음 답 줄, 아직 없고 그 차례가 도는 중이면 진행 칸
  const live = [];
  list.forEach((e, i) => {
    if (!hasSpot(e) || moved.has(e) || !e.streamId) return;
    let turn = null;
    for (let j = i + 1; j < list.length && !turn; j++) if (isTurn(list[j]) && list[j].streamId === e.streamId) turn = list[j];
    if (turn) link(turn, e, e.afterPart);
    else if (liveStreamId && e.streamId === liveStreamId) { live.push({ entry: e, after: e.afterPart }); moved.add(e); }
  });
  if (!moved.size && !list.some(manyAnswers)) return { rows: list, live };
  const rows = [];
  for (const e of list) {
    if (moved.has(e)) continue;
    const spots = links.get(e) || (manyAnswers(e) ? [] : null);
    if (!spots) { rows.push(e); continue; }
    spots.sort((a, b) => order.get(a.me) - order.get(b.me));
    const segs = splitParts(e.parts, spots.map((s) => s.after));
    // 끼워 넣은 말에 따로 답한 차례(답이 여럿): 앞 묶음에 이미 보인 답은 마지막 줄에 다시 그리지 않아요(shownAnswer).
    // 폰은 Mac 이 판단한 결과(shown, 옛 Mac 은 shownFrom·hideParts)를 받아 씀(remoteAi.mjs slimEntry)
    // shown 은 어느 묶음의 글이든 견준 것이라 늘 맞고, 옛 값은 끼워 넣은 말을 다 받지 않았으면(지난 쪽에 일부가 있음) 묶음이 Mac 의 판단과 달라 쓰지 않아요
    const linked = new Set(spots.map((s) => s.me.id));
    const whole = !Array.isArray(e.steers) || e.steers.every((s) => linked.has(s?.id));
    const told = e.shown || (typeof e.shownFrom === 'number' || Array.isArray(e.hideParts) ? { from: e.shownFrom, hide: e.hideParts } : null);
    const dedupe = told
      ? (whole || e.shown ? { from: Number(told.from) || 0, hide: Array.isArray(told.hide) ? told.hide : [] } : { from: 0, hide: [] })
      : answerDedupe(e, segs);
    if (!spots.length && !dedupe.from && !dedupe.hide.length) { rows.push(e); continue; }
    if (dedupe.hide.length) { const hide = new Set(dedupe.hide); for (let k = 0; k < segs.length; k++) segs[k] = segs[k].filter((p) => !hide.has(p?.id)); }
    // 걸린 시간: 시작(끝 시각 - took)부터 끼워 넣은 때마다. 시각이 어긋나면(모름·거꾸로) 나누지 않음
    const end = timeOf(e);
    const took = Number(e.took) || 0;
    const marks = [end - took, ...spots.map((s) => timeOf(s.me)), end];
    const timed = took > 0 && end > 0 && spots.every((s) => timeOf(s.me) > 0) && marks.every((m, k) => k === 0 || m >= marks[k - 1]);
    const span = (k) => (timed ? marks[k + 1] - marks[k] : 0);
    let dropped = e.partsDropped ? { partsDropped: e.partsDropped, ...(e.counts ? { counts: e.counts } : {}) } : null; // 폰: 앞에서 뺀 단계 수는 첫 묶음에
    const rewound = e.rewound ? { rewound: e.rewound } : {}; // 되돌린 차례는 나눈 줄도 흐리게
    let carry = 0; // 빈 묶음(그리지 않음)의 시간은 다음 묶음에 더해요(나눈 시간의 합 = 차례 전체)
    spots.forEach((s, k) => {
      carry += span(k);
      // 뺀 단계는 첫 끼워 넣은 말보다 앞(그 말의 자리가 뺀 조각 안이면 첫 묶음이 비어도 표시는 말풍선 위에)
      if (segs[k].length || (k === 0 && dropped)) {
        rows.push({ id: `${e.id}~${k}`, type: 'aiSteps', parts: segs[k], streamId: e.streamId, foldKey: segFold(foldOf(e), s.me), ...rewound, ...(s.me.at ? { at: s.me.at } : {}), ...(segs[k].length && carry > 0 ? { took: carry } : {}), ...(dropped || {}) });
        if (segs[k].length) carry = 0;
        dropped = null;
      }
      rows.push(s.me);
    });
    const tail = { ...e, parts: segs.at(-1), turnParts: Array.isArray(e.parts) ? e.parts : [] };
    if (!Array.isArray(e.parts)) delete tail.parts;
    if (timed) tail.took = Math.max(1, carry + span(spots.length));
    if (!dropped) { delete tail.partsDropped; delete tail.counts; }
    // 그릴 글만 따로(복사·공유·투표 제안은 원래 글 text 그대로)
    // 글을 다 뺐으면(마지막 답이 목록뿐) 빈 글. 폰에서 글이 잘린 줄은 어디까지인지 알 수 없어 그대로 둬요
    if (dedupe.from > 0 && (dedupe.from < String(e.text ?? '').length || !e.cut)) tail.shownText = String(e.text).slice(dedupe.from);
    rows.push(tail);
  }
  return { rows, live };
}

/**
 * 지금 도는 차례의 조각을 끼워 넣은 자리(placeSteers 의 live)마다 나눕니다 → [{ parts, me }] (마지막 묶음의 me 는 null)
 * dropped: 폰이 받지 않은(앞에서 뺀) 조각 번호. 자리가 그 안이면 맨 앞('')으로 봐요(끝난 줄의 폰 자리 규칙과 같게, remoteAi.mjs phoneSteers)
 */
export function liveSegments(parts, live, { dropped = null } = {}) {
  if (!live?.length) return [{ parts: parts || [], me: null }];
  const segs = splitParts(parts, live.map((s) => (dropped?.has?.(s.after) ? '' : s.after)));
  return segs.map((p, k) => ({ parts: p, me: live[k]?.entry || null }));
}

/** 지금 진행의 마지막 조각 번호(끼워 넣을 때 기록할 자리). 빈 글 조각은 건너뜀(기록에 남길 때 빠지므로). 조각이 없으면 '' */
export function steerAnchor(parts) {
  const list = Array.isArray(parts) ? parts : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i];
    if (!p?.id) continue;
    if (p.kind === 'text' && !String(p.text || '').trim()) continue;
    return String(p.id);
  }
  return '';
}

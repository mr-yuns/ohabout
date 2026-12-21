// 일하는 중에 끼워 넣은 내 말(steered)을 보낸 자리에 그립니다(순수 함수, Mac·폰이 같이 씀. 시험: test/steerOrder.test.mjs).
// 기록은 그대로 두고 그릴 때만 다시 놓아요. 끼워 넣은 말은 그 차례의 답 줄보다 먼저 기록되지만(답 줄은 차례가 끝날 때 한 줄로 붙음),
// 화면에서는 그때까지 한 일 다음, 그 뒤에 한 일·답 앞에 보여요(Claude·Codex 앱과 같게).
// 자리 표시: 끼워 넣은 내 말의 streamId(그 차례)·afterPart(그때 마지막 조각의 번호, '' 면 조각이 하나도 없을 때).
// 폰이 받는 답 줄은 조각 번호를 새로 매겨, Mac 이 답 줄에 steers: [{ id: 내 말 번호, after: 폰 쪽 조각 번호 }] 를 따로 실어요.
// 자리 표시가 없는 옛 기록·옛 Mac 의 자료는 예전처럼(답 줄 위) 그려요.

const isTurn = (e) => e?.type === 'ai' || e?.type === 'error';
const hasSpot = (e) => e?.type === 'me' && e.steered === true && typeof e.afterPart === 'string';

/**
 * 조각을 끼워 넣은 자리마다 나눕니다. afters: 자리마다 그때 마지막 조각의 번호('' 면 맨 앞, 찾지 못하면 맨 끝).
 * 보조 AI 안의 조각(parent)은 부모 조각이 있는 묶음에 둡니다(보조 AI 칸 안에 그려지므로).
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
  list.forEach((p, i) => {
    let s = 0;
    while (s < cuts.length && i >= cuts[s]) s += 1;
    if (p?.parent && segOf.has(p.parent)) s = segOf.get(p.parent);
    segOf.set(p?.id, s);
    out[s].push(p);
  });
  return out;
}

const timeOf = (e) => Date.parse(e?.at || '') || 0;

/**
 * 기록 줄을 그릴 순서로 바꿉니다. liveStreamId: 지금 도는 차례(없으면 null).
 * - 끝난 차례: 답 줄(ai·error) 앞에 그 차례의 일을 끼워 넣은 자리마다 나눠 '한 일' 줄(type 'aiSteps')로 두고, 그 사이에 끼워 넣은 내 말을 둡니다.
 *   마지막 묶음은 원래 답 줄에(parts 만 바꿈, 모든 조각은 turnParts 에: 바뀐 파일 카드는 차례 전체로 셈).
 *   걸린 시간(took)을 알면 묶음마다 나눠요(시작→끼워 넣은 때→…→끝).
 * - 도는 차례: 그 차례에 끼워 넣은 내 말은 기록 줄에서 빼고 live 로 돌려줘요(화면이 진행 조각 사이에 그림).
 * → { rows, live: [{ entry, after }] }
 */
export function placeSteers(entries, { liveStreamId = null } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.some((e) => hasSpot(e) || (isTurn(e) && Array.isArray(e.steers) && e.steers.length))) return { rows: list, live: [] };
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
  if (!moved.size) return { rows: list, live };
  const rows = [];
  for (const e of list) {
    if (moved.has(e)) continue;
    const spots = links.get(e);
    if (!spots) { rows.push(e); continue; }
    spots.sort((a, b) => order.get(a.me) - order.get(b.me));
    const segs = splitParts(e.parts, spots.map((s) => s.after));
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
        rows.push({ id: `${e.id}~${k}`, type: 'aiSteps', parts: segs[k], streamId: e.streamId, ...rewound, ...(s.me.at ? { at: s.me.at } : {}), ...(segs[k].length && carry > 0 ? { took: carry } : {}), ...(dropped || {}) });
        if (segs[k].length) carry = 0;
        dropped = null;
      }
      rows.push(s.me);
    });
    const tail = { ...e, parts: segs.at(-1), turnParts: Array.isArray(e.parts) ? e.parts : [] };
    if (!Array.isArray(e.parts)) delete tail.parts;
    if (timed) tail.took = Math.max(1, carry + span(spots.length));
    if (!dropped) { delete tail.partsDropped; delete tail.counts; }
    // 끼워 넣은 말로 답이 여럿(answerTexts, Claude 가 끼워 넣은 말에 따로 답함)이면 앞 묶음에 이미 보인 답 글은 마지막 줄의 글에서 빼요(같은 답이 두 번 보이지 않게)
    const texts = Array.isArray(e.answerTexts) && e.answerTexts.length > 1 ? e.answerTexts.map((x) => String(x ?? '')) : null;
    if (texts && String(e.text ?? '') === texts.join('\n\n')) {
      const shown = segs.slice(0, -1).flat().filter((p) => p?.kind === 'text' && !p.parent && String(p.text || '').trim());
      const seen = (x) => shown.some((p) => { const t = String(p.text).trim(); return x.trim() === t || (p.cut === true && x.trim().startsWith(t)); }); // 폰은 긴 글을 잘라 받음(cut)
      const keep = texts.filter((x) => !seen(x));
      if (keep.length && keep.length < texts.length) { tail.text = keep.join('\n\n'); tail.answerTexts = keep; }
    }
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

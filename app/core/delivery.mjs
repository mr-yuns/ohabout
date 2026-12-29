// 에이전트 답에서 전달 항목 목록(```deliver {"items":[…]}```)을 떼어 내요. 앱이 부탁한 블록(app/electron/prompts.mjs DELIVER_BLOCK_RULE)이라 사람에게는 보이지 않아요.
// 에이전트의 답에만 써요(기록에 남길 때·그릴 때·복사·공유·내보내기·폰). 사람이 쓴 글에는 쓰지 않아요. 목록을 읽는 것은 relay.mjs splitDelivery 예요.
// 맨 바깥에 있고 이름이 deliver 이고 items 배열이 든 블록만 떼요. 다른 코드 블록 안에 든 것과 모양이 다른 것은 그대로 둬요.
// 순수 함수(시험: test/delivery.test.mjs)

// \x60 은 ` 예요
const FENCE = /^[ \t]*(\x60{3,}|~{3,})(.*)$/;
const onlyClose = (s) => /^[\x60~]*$/.test(s.trim()); // 비었거나 닫는 울타리가 오는 중(trim 뒤라 긴 빈칸에서도 한 번만 훑어요)
const SHAPE = '{"items":[';

/** 줄 끝의 닫는 울타리(표지 size 개부터) 앞의 글. 없으면 null. 표지가 가득한 긴 줄에서도 한 번만 훑어요 */
function beforeClose(line, mark, size) {
  let end = line.length;
  while (end && (line[end - 1] === ' ' || line[end - 1] === '\t')) end -= 1;
  let at = end;
  while (at && line[at - 1] === mark) at -= 1;
  return end - at >= size ? line.slice(0, at) : null;
}
/** 여는 중괄호에서 시작한 JSON 이 끝나는 자리(닫히지 않았으면 -1) */
function jsonEnd(s) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) { if (c === '\\') i += 1; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth += 1;
    else if ((c === '}' || c === ']') && (depth -= 1) === 0) return i + 1;
  }
  return -1;
}
const isList = (json) => { try { return Array.isArray(JSON.parse(json)?.items); } catch { return false; } };
/** 앱이 부탁한 모양으로 시작하는지. open: 아직 받는 중이라 앞부분만 와도 됨 */
function looksLike(body, open) {
  const s = body.replace(/\s+/g, '');
  return s.startsWith(SHAPE) || (open && SHAPE.startsWith(s));
}

/** 전달 항목 목록 블록을 뺀 글. 뺄 것이 없으면 받은 글 그대로. lists 를 넘기면 뺀 블록을 담아 줘요 */
export function withoutDelivery(value, lists = null) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  if (!/deliver/i.test(text)) return text;
  const cuts = [];
  let open = null; // { mark, size, start, body }(body: 목록 안의 글이 시작하는 자리, 다른 코드 블록이면 -1)
  let pos = 0;
  const lines = text.split('\n');
  const at = [];
  for (const raw of lines) { at.push(pos); pos += raw.length + 1; }
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const start = at[i];
    const line = raw.replace(/\r$/, '');
    if (open) {
      const last = beforeClose(line, open.mark, open.size);
      const said = last?.trimEnd();
      if (last === null || (said && !(open.body >= 0 && /[}\]]$/.test(said)))) continue;
      if (open.body >= 0) {
        const body = text.slice(open.body, start + last.length).trim();
        const rest = isList(body) ? '' : text.slice(open.body, start);
        const end = rest ? jsonEnd(rest) : -1;
        if (end > 0 && isList(rest.slice(0, end)) && rest.slice(end).trim()) { // 닫는 울타리를 빠뜨림: 목록까지만 빼고 그 뒤부터 다시 봐요
          cuts.push([open.start, open.body + end]);
          let next = open.line + 1;
          while (next < i && at[next] < open.body + end) next += 1;
          i = next - 1;
          open = null;
          continue;
        }
        if (isList(body) || looksLike(body, false)) cuts.push([open.start, start + line.length]);
      }
      open = null;
      continue;
    }
    const hit = FENCE.exec(line);
    if (!hit) continue;
    const mark = hit[1][0];
    const named = /^[ \t]*deliver[ \t]*(?=\{|$)/i.exec(hit[2]);
    if (mark === '`' && hit[2].includes('`')) { // 한 줄로 쓴 것(```deliver {…}```)
      const one = named && beforeClose(hit[2].slice(named[0].length), mark, 3);
      if (one && isList(one)) cuts.push([start, start + line.length]);
      continue;
    }
    open = { mark, size: hit[1].length, line: i, start, body: named ? start + line.length - hit[2].length + named[0].length : -1 };
  }
  // 닫히지 않은 마지막 블록: 받는 중이거나 닫는 것을 빠뜨림. 목록 뒤에 글이 이어지면 목록까지만 빼요
  if (open?.body >= 0) {
    const body = text.slice(open.body);
    const end = jsonEnd(body);
    if (end > 0 && isList(body.slice(0, end))) cuts.push([open.start, onlyClose(body.slice(end)) ? text.length : open.body + end]);
    else if (end < 0 && looksLike(body, true)) cuts.push([open.start, text.length]);
  }
  if (!cuts.length) return text;
  lists?.push(...cuts.map(([from, to]) => text.slice(from, to)));
  let out = '';
  let last = 0;
  for (const [from, to] of [...cuts, [text.length, text.length]]) {
    const piece = text.slice(last, from);
    out = last ? [out.trimEnd(), piece.replace(/^\s*\n/, '').trimEnd()].filter(Boolean).join('\n\n') : piece.trimEnd();
    last = to;
  }
  return out;
}

/**
 * 답 줄(ai·error)의 글·답 여럿(answerTexts)·글 조각에서 함께 빼요. 셋을 서로 견주는 곳(steerOrder·내보내기)이 있어 늘 같이 고쳐요.
 * deliver: 글에서 뺀 마지막 목록(JSON 글). 화면에는 없고, 고치지 않고 [채널에 공유]할 때 봇에게 함께 넘겨요(AiChat.jsx → orchestrator.share)
 */
export function withoutDeliveryRow(e) {
  if (!e || (e.type !== 'ai' && e.type !== 'error')) return e;
  const out = { ...e };
  let changed = false;
  if (Array.isArray(e.parts)) {
    out.parts = e.parts.map((p) => {
      const text = p?.kind === 'text' && typeof p.text === 'string' ? withoutDelivery(p.text) : p?.text;
      if (text === p?.text) return p;
      changed = true;
      return { ...p, text };
    });
  }
  if (typeof e.text === 'string') {
    const lists = [];
    out.text = withoutDelivery(e.text, lists);
    const json = lists.length ? lists.at(-1).slice(lists.at(-1).indexOf('{'), lists.at(-1).lastIndexOf('}') + 1) : '';
    if (json && isList(json)) out.deliver = json;
  }
  if (Array.isArray(e.answerTexts)) {
    const texts = e.answerTexts.map((x) => withoutDelivery(x));
    if (texts.some((x, i) => x !== e.answerTexts[i])) {
      changed = true;
      const left = texts.filter((x) => x.trim());
      if (e.text === e.answerTexts.join('\n\n')) out.text = left.join('\n\n');
      if (left.length && !texts.at(-1).trim()) left.push(''); // 마지막 답이 목록뿐: 빈 답으로 남겨요. 앞 묶음에 이미 보인 답을 마지막 줄에 다시 그리지 않게(steerOrder.js)
      if (left.length > 1) out.answerTexts = left; else delete out.answerTexts;
    }
  }
  return changed || out.text !== e.text ? out : e;
}

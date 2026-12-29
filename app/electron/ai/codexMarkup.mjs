// Codex 앱(공식 화면)만 알아듣는 표시를 걷어 내고 사람이 볼 글만 남깁니다(순수 함수, 시험: test/codexMarkup.test.mjs).
// 규칙은 Codex 앱 코드(2026-12 판)로 확인했고, 다르게 한 곳은 그 자리에 적었습니다.
// - 예약 실행(heartbeat 자동화)의 요청: 사용자 쪽에 <heartbeat><automation_id>…<current_time_iso>…<instructions>…</heartbeat> 봉투가 옵니다.
//   Codex 앱은 instructions 만 내 말로 보이고 "Sent by scheduled task" 표시를 붙입니다(번호·시각은 보이지 않음).
// - 예약 실행의 답: <heartbeat><decision>NOTIFY|DONT_NOTIFY</decision><message>…</message></heartbeat> 봉투가 답 끝에 옵니다.
//   Codex 앱은 봉투를 뺀 글을 보이고, 그 글이 비면 message 를, 그것도 없고 DONT_NOTIFY 면 "알릴 내용 없이 끝남" 한 줄을 보입니다.
// - 답 전체가 ::SKIP_COMPLETION:: 이나 skip_notification 이면 Codex 앱은 답을 그리지 않습니다(자동화 차례면 "이번 실행은 알릴 것 없음" 한 줄).
// - final_answer 가 "<![CDATA[ " … " ]]>" 로 감싸여 오면 Codex 앱은 감싼 것을 풀고 봅니다.
// - 지시 줄(::이름{속성}): Codex 앱은 이름마다 카드·버튼으로 그리거나 아무것도 그리지 않습니다. 우리 화면에는 그 부품이 없어서,
//   Codex 앱이 아무것도 그리지 않는 이름과 browser-complete 만 숨기고(이것은 OhAbout 의 선택), 모르는 이름은 그대로 둡니다.
//   코드 블록 안의 줄, 줄 첫머리가 아닌 "::" 는 건드리지 않습니다.
import { innerText, replaceSpans } from '../../core/blockTags.mjs';
import { t as tr } from '../../core/i18n/index.mjs';

// 숨기는 지시 이름: Codex 앱이 답 글에서 아무것도 그리지 않는 이름 + browser-complete.
// browser-complete 는 Codex 앱이 브라우저를 쓴 차례에서만 첫 줄을 빼는 표시인데, 우리 화면에는 그릴 부품이 없어 늘 숨깁니다(OhAbout 의 선택).
export const HIDDEN_DIRECTIVES = new Set([
  'browser-complete', 'inbox-item', 'archive-thread', 'thread-purpose-changed', 'created-thread', 'code-comment',
  'git-stage', 'git-commit', 'git-create-branch', 'git-push', 'git-create-pr', 'pr-auto-fix-progress', 'codex-realtime-inline',
]);

// 코드 블록 시작·끝 줄. 목록 안에서 더 들여 쓴 것(4칸 이상)도 코드 블록으로 봅니다(그 안의 줄은 건드리지 않는 쪽이 안전함).
const FENCE = /^([ \t]*)(`{3,}(?!`)|~{3,}(?!~))(.*)$/;
const NAME = /[A-Za-z0-9_-]/;
const indentOf = (ws) => ws.replace(/\t/g, '    ').length;
// 닫는 줄: CommonMark 처럼 여는 줄과 같은 문자로 같거나 긴 길이, 뒤에 글 없음, 들여쓰기는 여는 줄보다 3칸 넘게 깊지 않음
// (```md 블록 안에 4칸 들여 쓴 ``` 예시가 있어도 블록이 일찍 닫히지 않게).
const closesFence = (marker, fence) => marker && marker[2][0] === fence.mark[0] && marker[2].length >= fence.mark.length && !marker[3].trim() && indentOf(marker[1]) - fence.indent <= 3;

/** 줄 첫머리(앞 공백 3칸까지)의 "::이름{…}" 를 읽습니다. 따옴표 안의 } 는 끝으로 보지 않습니다. 못 읽으면 null. */
function readDirective(line, from) {
  if (!line.startsWith('::', from) || line.startsWith(':::', from)) return null;
  let i = from + 2;
  while (i < line.length && NAME.test(line[i])) i++;
  const name = line.slice(from + 2, i);
  if (!name || line[i] !== '{') return { name, open: true, end: i };
  let quote = '';
  for (let j = i + 1; j < line.length; j++) {
    const c = line[j];
    if (quote) { if (c === '\\') j++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '}') return { name, open: false, end: j + 1 };
  }
  return { name, open: true, end: line.length };
}

/** 한 줄이 알려진 지시로만 되어 있는지(여러 개가 띄어쓰기로 이어져도 됨). last·streaming 이면 아직 쓰는 중인 앞부분도 숨깁니다. */
function hiddenLine(line, { streaming = false, last = false } = {}) {
  const lead = /^ {0,3}/.exec(line)[0].length;
  if (!line.startsWith('::', lead)) return false;
  let at = lead;
  let seen = 0;
  while (at < line.length) {
    const d = readDirective(line, at);
    if (!d) return false;
    if (d.open) {
      // 쓰는 중인 마지막 줄: "::git" 처럼 이름의 앞부분이거나, 알려진 이름의 속성을 아직 쓰는 중이면 잠깐 숨깁니다.
      if (!(streaming && last)) return false;
      if (d.end === line.length && [...HIDDEN_DIRECTIVES].some((n) => n.startsWith(d.name))) return true;
      return HIDDEN_DIRECTIVES.has(d.name) && line[d.end] === '{';
    }
    if (!HIDDEN_DIRECTIVES.has(d.name)) return false;
    seen++;
    at = d.end;
    while (at < line.length && /[ \t]/.test(line[at])) at++;
  }
  return seen > 0;
}

/** 알려진 지시 줄을 뺀 글. 코드 블록 안은 그대로 둡니다(빈 줄 정리도 코드 블록 밖에서만). */
export function withoutDirectives(text, { streaming = false } = {}) {
  const raw = String(text ?? '');
  if (!/(?:^|\n) {0,3}::/.test(raw)) return raw; // 지시 줄이 될 수 있는 줄이 없으면 그대로(긴 글을 받는 중에도 빠르게)
  const lines = raw.split('\n');
  const kept = []; // { line, code }
  let fence = null;
  let cut = false;
  lines.forEach((line, i) => {
    const marker = FENCE.exec(line);
    if (fence) {
      if (closesFence(marker, fence)) fence = null;
      kept.push({ line, code: true });
      return;
    }
    if (marker) { fence = { mark: marker[2], indent: indentOf(marker[1]) }; kept.push({ line, code: true }); return; }
    if (hiddenLine(line.replace(/\r$/, ''), { streaming, last: i === lines.length - 1 })) { cut = true; return; }
    kept.push({ line, code: false });
  });
  if (!cut) return raw;
  // 빠진 줄 자리에 빈 줄이 겹치지 않게: 코드 블록 밖의 맨 앞·맨 뒤 빈 줄은 빼고, 이어진 빈 줄은 하나로
  const blank = (k) => !k.code && !k.line.trim();
  const out = [];
  for (const k of kept) {
    if (blank(k) && (!out.length || blank(out.at(-1)))) continue;
    out.push(k);
  }
  while (out.length && blank(out.at(-1))) out.pop();
  return out.map((k) => k.line).join('\n');
}

// ---------- 예약 실행(heartbeat)

/** 사용자 쪽 예약 실행 요청 봉투 → { automationId, currentTimeIso, instructions }. 봉투가 글 전체가 아니면 null(Codex 앱과 같은 조건). */
export function codexAutomationRequest(text) {
  const t = String(text ?? '').trim();
  if (!t.startsWith('<heartbeat>') || !t.endsWith('</heartbeat>')) return null;
  const currentTimeIso = innerText(t, 'current_time_iso');
  const instructions = innerText(t, 'instructions');
  if (currentTimeIso == null || instructions == null) return null;
  return { automationId: innerText(t, 'automation_id'), currentTimeIso, instructions };
}

// ---------- 정해진 시각 자동화(cron)
// Codex 앱이 cron 실행에 넣는 요청은 두 모양입니다(앱 코드로 확인).
// - "Automation: 이름\nAutomation ID: …\nAutomation memory: …\nLast run: …\n\n지시" 글(automation_run 맥락).
//   Codex 앱은 agent 쪽 기록(automation_run)은 내 말로 그리지 않고, codex_app 쪽(automation_update)은 글 전체를 내 말로 그립니다.
// - <codex_automation_message><automation_id>…</automation_id><title>…</title><body>지시</body></codex_automation_message>
//   (Codex 앱은 body 를 내 말로 보이고 "Sent via scheduled task" 표시를 붙임)
// 우리 화면은 모두 heartbeat 처럼 지시만 내 말로 넣고 "예약 실행이 보냄" 표시를 붙입니다(소유자 결정).

const unescapeXml = (s) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const CRON_MESSAGE = /^<codex_automation_message>\s*<automation_id>([^<]*)<\/automation_id>\s*(?:<run_id>[^<]*<\/run_id>\s*)?<title>([^<]*)<\/title>\s*<body>([^<]*)<\/body>\s*(?:<hidden_context>[^<]*<\/hidden_context>\s*)?<\/codex_automation_message>$/;
const CRON_HEAD = /^(Automation|Automation ID|Automation memory|Last run): ?(.*)$/;

/** <codex_automation_message> 봉투가 글 전체일 때 { automationId, title, instructions }. 아니면 null. */
function codexAutomationMessage(text) {
  const m = CRON_MESSAGE.exec(String(text ?? '').trim());
  return m ? { automationId: unescapeXml(m[1]).trim(), title: unescapeXml(m[2]).trim(), instructions: unescapeXml(m[3]).trim() } : null;
}

/** "Automation: …" 요청 글 → { automationId, title, instructions }. 머리 줄(이름·번호·메모 경로·지난 실행) 뒤의 글이 지시입니다. 아니면 null. */
export function codexCronRequest(text) {
  const t = String(text ?? '').trim();
  if (!t.startsWith('Automation: ') || !t.includes('\nAutomation ID: ')) return null;
  const lines = t.split('\n');
  const head = {};
  let i = 0;
  for (; i < lines.length; i++) {
    const h = CRON_HEAD.exec(lines[i]);
    if (!h) break;
    head[h[1]] = h[2].trim();
  }
  const instructions = lines.slice(i).join('\n').trim() || head.Automation || '';
  return instructions ? { automationId: head['Automation ID'] || '', title: head.Automation || '', instructions } : null;
}

const outputText = (out) => (typeof out === 'string' ? out : Array.isArray(out) ? out.filter((c) => typeof c?.text === 'string').map((c) => c.text).join('\n') : '');

/**
 * 스레드 항목이 자동화 요청인지: 맞으면 { kind: 'heartbeat' | 'cron', instructions, … }, 아니면 null.
 * - 내 말(userMessage): heartbeat 봉투는 Codex 앱처럼 clientId 가 없고 automation_id 가 있을 때만(사람이 보낸 말에는 보통 clientId 가 있음),
 *   <codex_automation_message> 는 글 전체일 때. 사람이 쓴 "Automation:" 글은 그대로 둡니다.
 * - automation_run 도구 결과(agent): heartbeat 봉투나 "Automation: …" 글
 * - automation_update 도구 결과(codex_app): 위 셋 중 하나(Codex 앱이 내 말로 바꾸는 조건과 같음)
 * 도구 결과는 그 차례를 시작한 입력일 때만 봅니다(opensTurn: 차례의 첫 항목, 앞에 내 말 없음). Codex 앱도 차례의 입력만 내 말로 바꿔요.
 * 보통 차례 중간에 자동화를 만들거나 고친 도구 결과는 원래대로 도구 줄로 둡니다.
 */
export function codexAutomationItem(item, { opensTurn = false } = {}) {
  if (!item || typeof item !== 'object') return null;
  const heartbeat = (text) => { const r = codexAutomationRequest(text); return r && { kind: 'heartbeat', ...r }; };
  const message = (text) => { const r = codexAutomationMessage(text); return r && { kind: 'cron', ...r }; };
  const cron = (text) => { const r = codexCronRequest(text); return r && { kind: 'cron', ...r }; };
  if (item.type === 'userMessage') {
    const text = (Array.isArray(item.content) ? item.content : []).filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
    const hb = item.clientId == null ? heartbeat(text) : null;
    return (hb?.automationId ? hb : null) || message(text);
  }
  if (item.type !== 'functionCallOutput' || !opensTurn) return null;
  const text = outputText(item.output);
  if (item.namespace === 'agent' && item.name === 'automation_run') return heartbeat(text) || cron(text);
  if (item.namespace === 'codex_app' && item.name === 'automation_update') return heartbeat(text) || cron(text) || message(text);
  return null;
}

// ---------- 답 글

// 봉투마다 each(글, 봉투 전체). 돌려주는 값은 봉투를 뺀 글
const eachEnvelope = (text, each) => replaceSpans(text, /<heartbeat>/gi, /<\/heartbeat>/gi, each);
const DECISION = /<decision>\s*(NOTIFY|DONT_NOTIFY)\s*<\/decision>/i;

// 봉투(코드 블록으로 감싼 것 포함)를 뺀 글. 봉투가 없으면 null.
function outsideEnvelopes(text) {
  const t = text.trim();
  const r = eachEnvelope(replaceSpans(t, /```(?:xml)?\s*<heartbeat>/gi, /<\/heartbeat>\s*```/gi)).trim();
  return r === t ? null : r;
}
function envelopes(text) {
  const all = [];
  eachEnvelope(text, (_, whole) => { all.push(whole); return ''; });
  return all;
}
const lastEnvelope = (text) => envelopes(text.trim()).at(-1) ?? null;
function envelopeMessage(envelope) {
  const m = innerText(envelope, 'message') ?? '';
  return /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(m)?.[1]?.trim() ?? m;
}
const decisionOf = (d) => (d[1].toUpperCase() === 'NOTIFY' ? 'NOTIFY' : 'DONT_NOTIFY');

/** 예약 실행의 답 봉투 → { decision, visibleText, notificationMessage }. 봉투나 decision 이 없으면 null(Codex 앱과 같음). */
export function codexHeartbeat(text) {
  const raw = String(text ?? '');
  const visibleText = outsideEnvelopes(raw);
  const envelope = lastEnvelope(raw);
  if (visibleText == null || envelope == null) return null;
  const d = DECISION.exec(envelope);
  if (!d) return null;
  const message = envelopeMessage(envelope);
  return { decision: decisionOf(d), visibleText, notificationMessage: message || null };
}

// 예약 실행이 아닌 차례: 답 전체가 봉투 하나일 때만 봅니다(봉투를 설명하는 글 속 예시가 사라지지 않게). Codex 앱보다 좁게 본 OhAbout 의 선택입니다.
function wholeEnvelope(text) {
  const t = text.trim();
  if (!/^<heartbeat>[\s\S]*<\/heartbeat>$/i.test(t)) return null;
  const all = envelopes(t);
  if (all.length !== 1 || all[0] !== t) return null;
  const d = DECISION.exec(t);
  if (!d) return null;
  return { decision: decisionOf(d), visibleText: '', notificationMessage: envelopeMessage(t) || null };
}

// Codex 앱의 "<![CDATA[ … ]]>" 풀기(final_answer 만). 받는 중에는 앞의 "<![CDATA[ " 만 떼어 봅니다.
function unwrapCdata(text, streaming) {
  const m = /^<!\[CDATA\[ ([\s\S]*) \]\]>$/.exec(text);
  if (m) return m[1] ?? '';
  return streaming && text.startsWith('<![CDATA[ ') ? text.slice('<![CDATA[ '.length) : text;
}

// Codex 앱이 그리지 않는 답(건너뛴 완료): ::SKIP_COMPLETION::, skip_notification(낱말이나 {"type":"skip_notification"}).
// 자동화 차례(wrapped)면 코드 블록·<escape>·`…`·JSON 글로 감싼 것도 네 겹까지 풀어 봅니다. reason 이 있으면 건너뛰지 않습니다.
function skippedCompletion(text, wrapped) {
  let r = text.trim();
  if (/^::\s*SKIP_COMPLETION\s*::$/.test(r)) return true;
  if (wrapped) {
    for (let n = 0; n < 4; n++) {
      const inner = /^(?<fence>`{3,}|~{3,})[ \t]*(?:json[ \t]*)?\r?\n(?<body>[\s\S]*?)\r?\n[ \t]*\k<fence>$/i.exec(r)?.groups?.body
        ?? /^<escape>([\s\S]*)<\/escape>$/i.exec(r)?.[1]
        ?? /^(`{1,2})([^`](?:[\s\S]*[^`])?)\1$/.exec(r)?.[2];
      if (inner != null) r = inner.trim();
      else if (r.startsWith('"')) {
        try { const s = JSON.parse(r); if (typeof s !== 'string') return false; r = s.trim(); } catch { return false; }
      } else break;
    }
  }
  if (r === 'skip_notification') return true;
  if (!r.startsWith('{') || !r.endsWith('}')) return false;
  try {
    const o = JSON.parse(r);
    if (!o || typeof o !== 'object' || Array.isArray(o) || o.type !== 'skip_notification') return false;
    return o.reason === undefined; // reason 이 있으면(빈 글이 아니면) 그 JSON 을 그대로 보임
  } catch { return false; }
}

// 받는 중인 예약 실행 답: 봉투가 열리면 거기서 끊고, 아직 봉투가 없으면 끝에 열린 ```xml 표시도 뗍니다(Codex 앱과 같음).
function cutStreamingEnvelope(u) {
  const lower = u.toLowerCase();
  let p = lower.indexOf('<heartbeat>');
  if (p < 0) { const lt = u.lastIndexOf('<'); p = lt >= 0 && '<heartbeat>'.startsWith(lower.slice(lt)) ? lt : u.length; }
  if (p !== u.length) return u.slice(0, p).replace(/```(?:xml)?\s*$/i, '').trim();
  const q = u.search(/```(?:x(?:m(?:l)?)?)?\s*$/i);
  return q < 0 || (u.slice(0, q).match(/```/g)?.length ?? 0) % 2 !== 0 ? u : u.slice(0, q).trim();
}

/**
 * 답 글 하나를 화면에 보일 글로(순수 함수). → { text, quiet }
 * automation: 이 차례가 자동화 실행인지('heartbeat' | 'cron', 같은 차례에 요청이 있었는지). heartbeat 는 Codex 앱과 똑같이 봉투를 읽고,
 *   아니면 답 전체가 봉투 하나일 때만 읽습니다. (heartbeat: true 는 automation: 'heartbeat' 와 같음)
 * phase: Codex 의 agentMessage phase. final_answer 면 감싼 CDATA 를 풉니다.
 * quiet: 자동화가 알릴 것 없이 끝나 보일 글이 없음(화면은 "알릴 내용 없이 끝남" 한 줄, 글은 각 기기 언어로 그림).
 * streaming: 아직 받는 중인 글(쓰는 중인 지시 줄 앞부분을 잠깐 숨김)
 */
export function codexReplyText(raw, { automation = null, heartbeat = false, phase = null, streaming = false } = {}) {
  const kind = automation || (heartbeat ? 'heartbeat' : null);
  let text = String(raw ?? '');
  if (phase === 'final_answer') text = unwrapCdata(text, streaming);
  if (skippedCompletion(text, !!kind && phase !== 'commentary')) return { text: '', quiet: !!kind && !streaming };
  // 받는 중인 "::SKIP_COMP…" 앞부분도 잠깐 숨깁니다(다 받으면 위에서 판단).
  if (streaming && text.length < 64) { const s = text.replace(/\s+/g, ''); if (s.length >= 3 && '::SKIP_COMPLETION::'.startsWith(s)) return { text: '', quiet: false }; }
  text = withoutDirectives(text, { streaming });
  if (streaming) return { text: kind === 'heartbeat' ? cutStreamingEnvelope(text) : text, quiet: false };
  if (kind !== 'heartbeat') {
    if (!/<heartbeat>/i.test(text)) return { text, quiet: false };
    const parsed = wholeEnvelope(text);
    if (!parsed) return { text, quiet: false };
    const out = parsed.notificationMessage?.trim() || '';
    return { text: out, quiet: !out && parsed.decision === 'DONT_NOTIFY' };
  }
  // 봉투 없이 DONT_NOTIFY 한 낱말만 답한 경우(CDATA 로 감싼 것도)
  if ((/^<!\[CDATA\[ ([\s\S]*) \]\]>$/.exec(text)?.[1] ?? text).trim() === 'DONT_NOTIFY') return { text: '', quiet: true };
  const parsed = codexHeartbeat(text);
  let shown = text;
  if (parsed) shown = parsed.visibleText;
  else {
    const outside = outsideEnvelopes(text);
    if (outside != null) shown = outside || (lastEnvelope(text) ? envelopeMessage(lastEnvelope(text)) : '');
  }
  if (!parsed) return { text: shown, quiet: false };
  const out = shown.trim() || parsed.notificationMessage?.trim() || '';
  return { text: out, quiet: !out && parsed.decision === 'DONT_NOTIFY' };
}

/** 알릴 내용 없이 끝난 자동화의 한 줄(기기마다 그 기기 언어로 그림: 기록 줄은 quiet 표시를 들고 다님). */
export const quietRunText = (t = tr) => t('agents.codex.quietRun');

/** 화면에 둘 답 글(실행 중 조각·최종 답처럼 표시를 실을 수 없는 곳): 알릴 내용 없이 끝난 자동화는 그 한 줄로. */
export function codexReplyShown(raw, options = {}) {
  const r = codexReplyText(raw, options);
  return r.quiet ? quietRunText() : r.text;
}

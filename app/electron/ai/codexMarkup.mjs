// Codex 앱(공식 화면)만 알아듣는 표시를 걷어 내고 사람이 볼 글만 남깁니다(순수 함수, 시험: test/codexMarkup.test.mjs).
// Codex 앱이 같은 글을 어떻게 그리는지 앱 코드로 확인해 그대로 따랐습니다(2026-12 판).
// - 예약 실행(heartbeat 자동화)의 요청: 사용자 쪽에 <heartbeat><automation_id>…<current_time_iso>…<instructions>…</heartbeat> 봉투가 옵니다.
//   Codex 앱은 instructions 만 내 말로 보이고 "예약 실행이 보냄" 표시를 붙입니다(번호·시각은 보이지 않음).
// - 예약 실행의 답: <heartbeat><decision>NOTIFY|DONT_NOTIFY</decision><message>…</message></heartbeat> 봉투가 답 끝에 옵니다.
//   Codex 앱은 봉투를 뺀 글을 보이고, 그 글이 비면 message 를, 그것도 없고 DONT_NOTIFY 면 "알릴 내용 없이 끝남" 한 줄을 보입니다.
// - 지시 줄(::이름{속성}): Codex 앱이 카드·버튼으로 바꾸거나 숨기는 줄입니다. 우리 화면에는 그 부품이 없어 알려진 이름만 숨기고, 모르는 이름은 그대로 둡니다.
//   코드 블록 안의 줄, 줄 첫머리가 아닌 "::" 는 건드리지 않습니다.
import { t as tr } from '../../core/i18n/index.mjs';

// Codex 앱이 답 글에서 그리지 않는(빈 부품으로 바꾸는) 지시 이름. browser-complete 는 브라우저 작업 끝의 중간 답 한 줄입니다.
export const HIDDEN_DIRECTIVES = new Set([
  'browser-complete', 'inbox-item', 'archive-thread', 'thread-purpose-changed', 'created-thread', 'code-comment',
  'git-stage', 'git-commit', 'git-create-branch', 'git-push', 'git-create-pr', 'pr-auto-fix-progress', 'codex-realtime-inline',
]);

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const NAME = /[A-Za-z0-9_-]/;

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

/** 알려진 지시 줄을 뺀 글. 코드 블록 안은 그대로 둡니다. */
export function withoutDirectives(text, { streaming = false } = {}) {
  const raw = String(text ?? '');
  if (!raw.includes('::')) return raw;
  const lines = raw.split('\n');
  const kept = [];
  let fence = '';
  let cut = false;
  lines.forEach((line, i) => {
    const marker = FENCE.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
      kept.push(line);
      return;
    }
    if (marker) { fence = marker[1]; kept.push(line); return; }
    if (hiddenLine(line.replace(/\r$/, ''), { streaming, last: i === lines.length - 1 })) { cut = true; return; }
    kept.push(line);
  });
  if (!cut) return raw;
  // 빠진 줄 자리에 빈 줄이 겹치지 않게(코드 블록 밖의 앞뒤 빈 줄만 정리)
  return kept.join('\n').replace(/^(?:[ \t]*\r?\n)+/, '').replace(/\n(?:[ \t]*\r?\n){2,}/g, '\n\n').trimEnd();
}

// ---------- 예약 실행(heartbeat)

const tagText = (text, tag) => new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(text)?.[1].trim() ?? null;

/** 사용자 쪽 예약 실행 요청 봉투 → { automationId, currentTimeIso, instructions }. 봉투가 글 전체가 아니면 null(Codex 앱과 같은 조건). */
export function codexAutomationRequest(text) {
  const t = String(text ?? '').trim();
  if (!t.startsWith('<heartbeat>') || !t.endsWith('</heartbeat>')) return null;
  const currentTimeIso = tagText(t, 'current_time_iso');
  const instructions = tagText(t, 'instructions');
  if (currentTimeIso == null || instructions == null) return null;
  return { automationId: tagText(t, 'automation_id'), currentTimeIso, instructions };
}

/** 스레드 항목이 예약 실행 요청인지: 내 말(userMessage)의 글이나 automation_run 도구 결과(functionCallOutput)가 봉투일 때 그 봉투 글. */
export function codexAutomationItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.type === 'userMessage') {
    const text = (Array.isArray(item.content) ? item.content : []).filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
    return codexAutomationRequest(text);
  }
  if (item.type === 'functionCallOutput' && item.namespace === 'agent' && item.name === 'automation_run') {
    const out = item.output;
    const text = typeof out === 'string' ? out : Array.isArray(out) ? out.filter((c) => typeof c?.text === 'string').map((c) => c.text).join('\n') : '';
    return codexAutomationRequest(text);
  }
  return null;
}

const ENVELOPE = /<heartbeat>[\s\S]*?<\/heartbeat>/gi;
const DECISION = /<decision>\s*(NOTIFY|DONT_NOTIFY)\s*<\/decision>/i;

// 봉투(코드 블록으로 감싼 것 포함)를 뺀 글. 봉투가 없으면 null.
function outsideEnvelopes(text) {
  const t = text.trim();
  const r = t.replace(/```(?:xml)?\s*<heartbeat>[\s\S]*?<\/heartbeat>\s*```/gi, '').replace(ENVELOPE, '').trim();
  return r === t ? null : r;
}
const lastEnvelope = (text) => Array.from(text.trim().matchAll(ENVELOPE)).at(-1)?.[0] ?? null;
function envelopeMessage(envelope) {
  const m = /<message>\s*([\s\S]*?)\s*<\/message>/i.exec(envelope)?.[1]?.trim() ?? '';
  return /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(m)?.[1]?.trim() ?? m;
}

/** 예약 실행의 답 봉투 → { decision, visibleText, notificationMessage }. 봉투나 decision 이 없으면 null(Codex 앱과 같음). */
export function codexHeartbeat(text) {
  const raw = String(text ?? '');
  const visibleText = outsideEnvelopes(raw);
  const envelope = lastEnvelope(raw);
  if (visibleText == null || envelope == null) return null;
  const d = DECISION.exec(envelope);
  if (!d) return null;
  const message = envelopeMessage(envelope);
  return { decision: d[1].toUpperCase() === 'NOTIFY' ? 'NOTIFY' : 'DONT_NOTIFY', visibleText, notificationMessage: message || null };
}

// 예약 실행인지 모르는 차례에서는 더 엄격하게 봅니다: 코드 블록 밖에서 줄 하나를 통째로 차지하는 봉투만(설명 글 속 예시를 답으로 오해하지 않게).
function plainEnvelopes(text) {
  const out = [];
  let fence = '';
  let start = -1;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const marker = FENCE.exec(line);
    if (start < 0 && fence) { if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = ''; return; }
    if (start < 0 && marker) { fence = marker[1]; return; }
    if (start < 0 && /^ {0,3}<heartbeat>/i.test(line)) start = i;
    if (start >= 0 && /<\/heartbeat>[ \t]*\r?$/i.test(line)) { out.push([start, i]); start = -1; }
  });
  if (!out.length) return null;
  const drop = new Set(out.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)));
  const [a, b] = out.at(-1);
  return { outside: lines.filter((_, i) => !drop.has(i)).join('\n').trim(), last: lines.slice(a, b + 1).join('\n') };
}

/**
 * 답 글 하나를 화면에 보일 글로(순수 함수). → { text, quiet }
 * heartbeat: 이 차례가 예약 실행인지(같은 차례에 요청 봉투가 있었는지). 알면 Codex 앱과 똑같이, 모르면 코드 블록 밖의 온전한 봉투만 봅니다.
 * quiet: 예약 실행이 DONT_NOTIFY 로 끝나 보일 글이 없음(화면은 "알릴 내용 없이 끝남" 한 줄).
 * streaming: 아직 받는 중인 글(쓰는 중인 지시 줄 앞부분을 잠깐 숨김)
 */
export function codexReplyText(raw, { heartbeat = false, streaming = false } = {}) {
  let text = withoutDirectives(String(raw ?? ''), { streaming });
  if (streaming) {
    // 예약 실행의 답은 봉투가 열리면 거기서 끊어 보입니다(Codex 앱과 같음). 쓰는 중인 "<heart" 같은 앞부분도 숨깁니다.
    if (!heartbeat) return { text, quiet: false };
    const lower = text.toLowerCase();
    let at = lower.indexOf('<heartbeat>');
    if (at < 0) { const lt = text.lastIndexOf('<'); if (lt >= 0 && '<heartbeat>'.startsWith(lower.slice(lt))) at = lt; }
    if (at >= 0) text = text.slice(0, at).replace(/```(?:xml)?\s*$/i, '').trim();
    return { text, quiet: false };
  }
  if (!/<heartbeat>/i.test(text) && !heartbeat) return { text, quiet: false };
  let parsed = null;
  let shown = text;
  if (heartbeat) {
    // 봉투 없이 DONT_NOTIFY 한 낱말만 답한 경우(CDATA 로 감싼 것도)
    if ((/^<!\[CDATA\[ ([\s\S]*) \]\]>$/.exec(text)?.[1] ?? text).trim() === 'DONT_NOTIFY') return { text: '', quiet: true };
    parsed = codexHeartbeat(text);
    if (parsed) shown = parsed.visibleText;
    else {
      const outside = outsideEnvelopes(text);
      if (outside != null) shown = outside || (lastEnvelope(text) ? envelopeMessage(lastEnvelope(text)) : '');
    }
  } else {
    const found = plainEnvelopes(text);
    const d = found && DECISION.exec(found.last);
    if (!d) return { text, quiet: false };
    const message = envelopeMessage(found.last);
    parsed = { decision: d[1].toUpperCase() === 'NOTIFY' ? 'NOTIFY' : 'DONT_NOTIFY', visibleText: found.outside, notificationMessage: message || null };
    shown = found.outside;
  }
  if (!parsed) return { text: shown, quiet: false };
  const out = shown.trim() || parsed.notificationMessage?.trim() || '';
  return { text: out, quiet: !out && parsed.decision === 'DONT_NOTIFY' };
}

/** 화면에 둘 답 글: 알릴 내용 없이 끝난 예약 실행은 그 한 줄로(Codex 앱의 "Heartbeat completed quietly"). */
export function codexReplyShown(raw, options = {}) {
  const r = codexReplyText(raw, options);
  return r.quiet ? tr('agents.codex.quietRun') : r.text;
}

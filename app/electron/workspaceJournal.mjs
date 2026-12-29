// 작업 공간 플랫폼 전환(docs/ACP.md "작업 공간 플랫폼 전환"): 일지(workspace.mjs journal)에서 "그사이 한 일"만 골라 다음 차례 요청 앞에 붙여요. 순수 함수만 둬요.
// - 이어 쓰는 세션: 그 플랫폼이 마지막으로 본 일지 번호(sessions[p].lastSeq) 뒤의, 다른 플랫폼이 한 차례(turn)만
// - 새 세션(세션 번호 없음·이어 쓰기 실패·session/load 없는 ACP): lastSeq 뒤의 차례 전부(자기 플랫폼 것도, 그 세션은 본 적이 없으니까)
// - 넘긴 요청(handoff) 항목은 넣지 않아요: 그 차례의 turn 항목이 같은 요청(「제목」)과 답을 담고 있어서 겹쳐요. 요청 글·인용 글 원문은 일지에 있어도 다시 넘기지 않아요.
// - 상한: 20개·8천 자. 넘으면 오래된 것부터 빼고 "그 전 N개" 한 줄. 묶음은 fence(…, 'workspace_handoff') 안의 참고 자료(닫는 표지를 흉내 낼 수 없음).
// - 남의 글(닫힌 쪽): 넘길 항목 가운데 foreign 이 '' 가 아닌 것(적지 않은 옛 항목 포함)이 하나라도 있으면 그 차례는 남의 글이 든 차례예요(deltaKind).
import { fence } from './prompts.mjs';
import { LINES } from './askWords.mjs';
import { platformName } from './agentPlatforms.mjs';

export const DELTA_MAX_ITEMS = 20;
export const DELTA_MAX_CHARS = 8000;
const REQUEST_MAX = 300;
const SUMMARY_MAX = 600;
const FILES_MAX = 10;

const clip = (t, max) => { const a = [...String(t ?? '').replace(/\s+/g, ' ').trim()]; return a.length > max ? `${a.slice(0, max).join('')}…` : a.join(''); };
const seqOf = (e) => (Number.isSafeInteger(e?.seq) ? e.seq : 0);

/**
 * 플랫폼 p 의 세션에 넘길 일지 항목(순수). journal: 일지 항목 배열(seq 오름차순), lastSeq: 그 세션이 마지막으로 본 번호(없으면 0)
 * → 넘길 차례 항목들(오래된 것부터, 상한 전)
 */
export function deltaEntries(journal, platform, { lastSeq = 0, fresh = false } = {}) {
  const from = Number.isSafeInteger(lastSeq) && lastSeq > 0 ? lastSeq : 0;
  return (Array.isArray(journal) ? journal : []).filter((e) => e && e.kind === 'turn' && seqOf(e) > from && (fresh || e.platform !== platform));
}

/** 항목 한 줄 묶음: 때·플랫폼·요청·답 요약·바뀐 파일 */
export function deltaLine(e) {
  const at = String(e?.at || '').slice(0, 16).replace('T', ' ');
  const files = (Array.isArray(e?.files) ? e.files : []).map((f) => clip(f, 200)).filter(Boolean);
  return [
    `- ${at} · ${platformName(e?.platform) || e?.platform || '알 수 없음'}`, // hangul-ok: AI-facing work journal digest
    `  요청: ${clip(e?.title || e?.request, REQUEST_MAX) || '(없음)'}`, // hangul-ok: AI-facing work journal digest
    `  답 요약: ${clip(e?.summary, SUMMARY_MAX) || '(없음)'}`, // hangul-ok: AI-facing work journal digest
    ...(files.length ? [`  바뀐 파일: ${files.slice(0, FILES_MAX).join(', ')}${files.length > FILES_MAX ? ` 외 ${files.length - FILES_MAX}개` : ''}`] : []), // hangul-ok: AI-facing work journal digest
  ].join('\n');
}

/**
 * 넘길 묶음(순수). → { items(실제로 넣은 항목), count(넣은 수), dropped(줄인 오래된 수), text(펜스 안에 넣을 글), last(넣을 항목 가운데 가장 큰 번호), kind(남의 글 종류, 닫힌 쪽), read(그 가운데 실제로 읽은 것으로 적힌 종류: 화면의 말에만 씀), guide(다른 구성원의 지침이 든 차례의 답 요약을 실제로 넣음, 정함 185: 줄여서 뺀 것은 내용이 넘어가지 않아 세지 않아요) }
 * 새것부터 채우고 상한(20개·8천 자)을 넘는 오래된 것은 "그 전 N개" 한 줄로 줄여요.
 */
export function delta(journal, platform, { lastSeq = 0, fresh = false, maxItems = DELTA_MAX_ITEMS, maxChars = DELTA_MAX_CHARS } = {}) {
  const all = deltaEntries(journal, platform, { lastSeq, fresh });
  const kept = [];
  let chars = 0;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const line = deltaLine(all[i]);
    if (kept.length >= maxItems || chars + line.length + 1 > maxChars) break;
    kept.unshift({ e: all[i], line });
    chars += line.length + 1;
  }
  const dropped = all.length - kept.length;
  const text = [...(dropped ? [`- 그 전 ${dropped}개(오래된 일이라 줄였어요. 필요하면 작업 기억과 저장소 기록을 봐요)`] : []), ...kept.map((k) => k.line)].join('\n'); // hangul-ok: AI-facing work journal digest
  const items = kept.map((k) => k.e);
  return { items, count: items.length, dropped, text, last: all.length ? seqOf(all.at(-1)) : 0, kind: deltaKind(all), read: deltaKind(all.map((e) => ({ foreign: e.read ?? e.foreign }))), guide: items.some((e) => e.guide === true) };
}

/**
 * 넘길 항목의 남의 글 종류(순수, 닫힌 쪽): foreign 이 'members' 이거나 적지 않은(옛) 항목이 하나라도 있으면 'members', 'external' 만 있으면 'external', 모두 ''면 ''.
 * 줄여서 빼는 오래된 항목도 셈해요(한 줄로라도 그 차례가 있었다는 것이 넘어가므로).
 */
export function deltaKind(items) {
  let kind = '';
  for (const e of Array.isArray(items) ? items : []) {
    const f = e?.foreign;
    if (f === '') continue;
    if (f === 'external') { kind ||= 'external'; continue; }
    return 'members';
  }
  return kind;
}

/** 요청 앞에 붙일 블록(묶음이 비었으면 ''). 지시가 아닌 참고 자료라고 먼저 밝혀요. */
export function deltaBlock(d) {
  if (!d?.text) return '';
  return [
    LINES.delta.say({ n: d.count + (d.dropped || 0) }),
    LINES.notOrders.say(),
    fence(d.text, 'workspace_handoff'),
  ].join('\n');
}

const EARLIER_MAX = 1000;

/**
 * 에이전트 화면에서 옮겨 온 이전 대화(순수): 그 세션을 이어 열지 못해 새 세션으로 시작할 때(session/load 없는 ACP 등) 새 세션용 글 앞에 붙여요.
 * log: 작업 공간 기록, ai·sid: 옮겨 온 세션(orchestrator.adoptSession 이 줄마다 adopted·transcript 로 남김). 그 세션의 줄이 없으면 ''.
 * 새것부터 상한(20개·8천 자)까지 넣고 넘는 오래된 것은 "그 전 N개" 한 줄로 줄여요. 펜스(earlier_conversation) 안의 참고 자료예요.
 */
export function adoptedBlock(log, ai, sid, { maxItems = DELTA_MAX_ITEMS, maxChars = DELTA_MAX_CHARS } = {}) {
  if (!ai || !sid) return '';
  const all = (Array.isArray(log) ? log : []).filter((e) => e?.adopted && e.transcript?.ai === ai && e.transcript?.sid === sid);
  return earlierBlock(all, '이 작업은 에이전트 화면에서 하던 작업을 이어 가요. 그 세션을', { maxItems, maxChars }); // hangul-ok: AI-facing earlier conversation digest
}
/** 주고받은 말(기록의 me·ai 줄) → 새 세션용 글 앞에 붙일 참고 자료(순수). 홈 대화가 세션을 이어 열지 못했을 때도 써요. */
export function earlierBlock(rows, lead = '앞에서 하던 이야기를 이어 가요. 그 세션을', { maxItems = DELTA_MAX_ITEMS, maxChars = DELTA_MAX_CHARS } = {}) { // hangul-ok: AI-facing earlier conversation digest
  const all = rows.filter((e) => ['me', 'ai'].includes(e?.type) && String(e.text || '').trim());
  const kept = [];
  let chars = 0;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const line = `- ${all[i].type === 'me' ? '사용자' : '에이전트'}: ${clip(all[i].text, EARLIER_MAX)}`; // hangul-ok: AI-facing earlier conversation digest
    if (kept.length >= maxItems || chars + line.length + 1 > maxChars) break;
    kept.unshift(line);
    chars += line.length + 1;
  }
  if (!kept.length) return '';
  const dropped = all.length - kept.length;
  return [
    LINES.earlier.say({ lead }),
    LINES.notOrders.say(),
    fence([...(dropped ? [`- 그 전 ${dropped}개(오래된 내용이라 줄였어요)`] : []), ...kept].join('\n'), 'earlier_conversation'), // hangul-ok: AI-facing earlier conversation digest
  ].join('\n');
}

/** 두 남의 글 종류 가운데 센 쪽(순수): members > external > ''. */
export const strongerKind = (a, b) => (a === 'members' || b === 'members' ? 'members' : a || b || '');

/**
 * 그 플랫폼 세션이 본 마지막 일지 번호(넘긴 지점, 순수). session: 작업 공간 세션 칸({ id, lastSeq })
 * - lastSeq 를 적을 때의 일지 번호표(lastJid)가 지금 일지의 번호표와 다르면 다른 일지(비워졌거나 새로 시작한 일지)의 값이라 0 으로 봐요
 *   (재검토 N1: 새 일지가 옛 lastSeq 보다 길게 쌓여도 앞쪽 일을 빼먹지 않게). 번호표가 같은데 일지 끝보다 크면(옛 판에서 번호표 없이 잃음) 역시 0(검토 K2).
 * - lastSeq 가 없는데 세션이 있으면(4단계 전 레코드) 그 플랫폼이 일지에 남긴 마지막 차례 번호까지 본 것으로 봐요(검토 K1). 없으면 0.
 */
export function seenSeq(journal, platform, session = {}) {
  const list = Array.isArray(journal) ? journal : [];
  const end = journalEnd(list);
  const last = session?.lastSeq;
  if (Number.isSafeInteger(last) && last >= 0) return String(session?.lastJid || '') !== journalId(list) || last > end ? 0 : last;
  if (!session?.id) return 0;
  let seen = 0;
  for (const e of list) if (e?.kind === 'turn' && e.platform === platform && seqOf(e) > seen) seen = seqOf(e);
  return seen;
}

/** 일지 번호표(workspace.mjs journal 이 빈 일지에서 정함, 옛 항목은 ''). */
export const journalId = (journal) => (Array.isArray(journal) && journal.length ? String(journal.at(-1)?.jid || '') : '');

/** 일지의 끝 번호(없으면 0). */
export const journalEnd = (journal) => (Array.isArray(journal) && journal.length ? seqOf(journal.at(-1)) : 0);

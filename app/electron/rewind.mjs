import { t } from '../core/i18n/index.mjs';
import { normSessionId } from './soloScope.mjs';
// 대화 되감기("여기서부터 다시"): 내 말 하나를 골라 그 말과 그 뒤의 대화를 내 AI 가 잊게 하고, 고르면 그 뒤에 고친 파일도 되돌립니다.
// - Claude: 그 말 바로 앞까지만 담은 갈래 세션을 만들어(forkSession, upToMessageId) 같은 이름으로 이어 갑니다. 원래 세션은 보관으로 옮깁니다(지우지 않음).
//   그 말이 세션의 첫 말이면 다음 요청을 새 세션으로 시작합니다.
// - Codex: thread/revert(beforeTurnId)로 그 차례와 뒤의 기록을 지웁니다(파일은 되돌리지 않음).
// - 파일: 두 플랫폼 모두 ohabout 이 답마다 보관해 둔 수정 전 내용(undo.mjs)으로 되돌립니다(편집 도구로 고친 파일만, 명령으로 바꾼 파일은 빠짐).
// 여기는 순수 함수만 둡니다(시험: test/rewind.test.mjs). 실제 실행은 orchestrator.rewind 가 합니다.

function bad(message) {
  const e = new Error(message);
  e.friendly = true;
  e.local = true;
  return e;
}

/**
 * 되감을 범위: 고른 내 말부터 끝까지의 줄, 그 안의 되돌릴 수 있는 파일 보관(뒤의 것부터).
 * 그 말의 자리(세션과 번호)는 그 말에 대한 답 줄에 rewind: { ai, sid, ref, me(내 말의 id) } 로 적혀 있습니다.
 * @returns {{ target: object, rewind: object, ids: string[], undos: Array<{ entryId: string, id: string, files: number }> }}
 */
export function rewindPlan(entries, entryId) {
  const list = Array.isArray(entries) ? entries : [];
  const i = list.findIndex((e) => e?.id === entryId);
  if (i < 0) throw bad(t('main.rewind.couldntFindMessage'));
  const target = list[i];
  const rewind = list.slice(i + 1).find((e) => e?.rewind?.me === entryId)?.rewind;
  if (target.type !== 'me' || target.rewound || !rewind?.ref || !rewind?.sid) throw bad(t('main.rewind.cantGoBackMessage'));
  const after = list.slice(i);
  const undos = after.filter((e) => e.undo?.id && !e.undo.done).map((e) => ({ entryId: e.id, id: e.undo.id, files: (e.undo.files || []).length, legacy: e.undo.version !== 2 })).reverse();
  return { target, rewind, ids: after.map((e) => e.id), undos };
}

/**
 * 되감을 수 있는 내 말들의 id(순수 함수): 답 줄에 자리가 적혀 있고 아직 되감지 않은 것 가운데 지금 이어 가는 세션의 것만.
 * 끝난 앞 작업의 말은 눌러도 되감을 수 없어 보이지 않아요. 플랫폼마다 가장 나중에 쓴 세션이 지금 것이고, 끝낸 줄(fresh: 그 플랫폼 또는 'all') 앞의 것은 끝난 것이에요.
 */
export function rewindable(entries) {
  const out = new Set(), now = new Map(); // 플랫폼 → 지금 세션('' 끝남)
  const list = entries || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e?.fresh === 'all') break;
    if (e?.fresh && !now.has(e.fresh)) now.set(e.fresh, '');
    const at = e?.rewind?.sid ? e.rewind : e?.transcript?.sid ? e.transcript : null;
    if (!at || e.rewound) continue; // 되감은 줄은 옛 세션의 것이에요
    const sid = normSessionId(at.sid);
    if (!now.has(at.ai)) now.set(at.ai, sid);
    if (e.rewind?.me && now.get(at.ai) === sid) out.add(e.rewind.me);
  }
  return new Set([...out].reverse());
}

/** 화면에 보일 되돌릴 파일 수(순수 함수): 고른 말부터 끝까지의 답에서 아직 되돌리지 않은 파일 */
export function rewindFileCount(entries, entryId) {
  return rewindFileSelection(entries, entryId).files;
}

export function rewindFileSelection(entries, entryId) {
  try {
    const { undos } = rewindPlan(entries, entryId);
    return { files: undos.reduce((n, u) => n + u.files, 0), legacy: undos.some(u => u.legacy) };
  } catch { return { files: 0, legacy: false }; }
}

/**
 * Claude 세션의 메시지에서 갈래를 낼 자리(순수 함수). ref: 그 말을 보낼 때 정한 uuid.
 * → { first: true }(세션의 첫 말이라 새 세션으로) · { upTo: 바로 앞 메시지의 uuid } · null(찾지 못함)
 */
export function claudeForkPoint(messages, ref) {
  const list = Array.isArray(messages) ? messages : [];
  const i = list.findIndex((m) => m?.uuid === ref);
  if (i < 0) return null;
  if (i === 0) return { first: true };
  const prev = list[i - 1]?.uuid;
  return prev ? { upTo: prev } : null;
}

/**
 * 복사해 만든 Claude 세션(after: 앞에서부터 어디까지)의 말을 원래 세션(before)의 말과 짝지어요(순수 함수).
 * 복사하면 말마다 번호가 새로 붙고, 마지막 말의 때는 복사한 때가 돼요. times: 원래 세션에서 이미 바로잡아 쓰던 때({ 말 번호: 때 })
 * → { ids: Map(원래 번호 → 새 번호), times: { 새 번호: 원래 때 } }. 짝이 맞지 않으면 둘 다 비어요
 */
export function forkedMessages(before, after, times = {}) {
  const ids = new Map(), kept = {};
  for (const [i, m] of (after || []).entries()) {
    const old = before?.[i];
    if (old?.type !== m.type || (i < after.length - 1 && old.timestamp !== m.timestamp)) return { ids: new Map(), times: {} };
    ids.set(old.uuid, m.uuid);
    const at = times[old.uuid] || old.timestamp;
    if (at !== m.timestamp) kept[m.uuid] = at;
  }
  return { ids, times: kept };
}

/** 기록 한 줄이 가리키던 복사 앞의 Claude 세션(sid)과 말 번호를 복사한 것으로(순수 함수). ids: forkedMessages 의 짝. 다른 세션의 줄은 그대로 */
export function reboundRow(e, sid, next, ids) {
  const mine = (s) => s?.ai === 'claude' && normSessionId(s.sid || '') === sid;
  if (!mine(e.rewind) && !mine(e.transcript)) return e;
  const said = (ref) => ids.get(ref) || ref;
  const spot = (k) => (mine(e[k]) ? { [k]: { ...e[k], sid: next, ...(e[k].ref ? { ref: said(e[k].ref) } : {}) } } : {});
  return { ...e, ...spot('rewind'), ...spot('transcript'), ...(e.turnRef ? { turnRef: said(e.turnRef) } : {}), ...(e.terminalSourceId ? { terminalSourceId: e.terminalSourceId.replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i, said) } : {}) };
}

/** 대화에서 만든 되풀이·예약(CronCreate) 가운데 지우지 않은 것 [{ id, prompt }](순수 함수). 그 대화를 이어 열면 Claude Code 가 이것들을 되살려요 */
export function madeRepeats(messages) {
  const asked = new Map(), made = new Map();
  for (const m of messages || []) {
    for (const b of Array.isArray(m?.message?.content) ? m.message.content : []) {
      if (b?.type === 'tool_use' && b.name === 'CronCreate') asked.set(b.id, String(b.input?.prompt || ''));
      else if (b?.type === 'tool_use' && b.name === 'CronDelete') made.delete(b.input?.id);
      else if (b?.type === 'tool_result' && asked.has(b.tool_use_id) && b.is_error !== true) {
        // 번호는 구조로 온 결과(CronCreateOutput)에서, 없으면 결과 글에서. 글의 문구는 판마다 달라질 수 있어 번호의 모양으로도 찾아요
        const text = [b.content].flat().map((c) => c?.text ?? c).join('');
        const id = String((m.toolUseResult ?? m.tool_use_result)?.id || '') || /^Scheduled (?:recurring job|one-shot task) (\S+) \(/.exec(text)?.[1] || /\b[\da-f]{8}\b/.exec(text)?.[0];
        if (id) made.set(id, { id, prompt: asked.get(b.tool_use_id) });
      }
    }
  }
  return [...made.values()];
}

export const REWOUND_LINE = (text) => t('main.rewind.restartFrom', { text: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 40) || t('main.rewind.selectedMessage') });

// 채널 방향(단계마다 무엇을 만들고 누가 정하고 어떻게 끝나는지)의 순수 규칙. 메인 프로세스(runner)와 화면(src)이 같은 파일을 씁니다.
// 동의는 저장된 답으로만 셉니다. 시간·침묵·단계가 넘어간 것으로 동의를 짐작하지 않습니다(남을 대신해 동의하지 않음).
import { roleKey, roleText, stageMode, stageResponders } from './stageRoles.mjs';
import { cleanKind } from '../core/myStyle.mjs';

export const DIRECTION_ROWS_MAX = 12;
export const ROW_TEXT_MAX = 160;
export const ROW_QUOTES_MAX = 2;
const ROLE_MAX = 20;
const SRC_MAX = 200;

const line = (v, max) => String(v ?? '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** 받은 행 목록을 다듬습니다. 모르는 단계는 버리고, 순서는 단계 목록을 따릅니다(같은 단계는 먼저 온 행만). */
export function cleanRows(raw, stages) {
  if (!Array.isArray(raw)) return [];
  const byId = new Map();
  for (const r of raw) {
    if (!r || typeof r !== 'object' || typeof r.stageId !== 'string' || byId.has(r.stageId)) continue;
    byId.set(r.stageId, r);
  }
  const out = [];
  for (const st of stages || []) {
    const r = byId.get(st?.id);
    if (!r) continue;
    const produce = line(r.produce, ROW_TEXT_MAX);
    if (!produce) continue;
    const d = r.decider;
    const role = d && typeof d === 'object' ? roleText(line(d.role, ROLE_MAX)) : '';
    const decider = role ? { role } : Number.isSafeInteger(d?.userId) && d.userId > 0 ? { userId: d.userId } : { role: '' };
    const quotes = (Array.isArray(r.quotes) ? r.quotes : [])
      .map((q) => ({ src: line(q?.src, SRC_MAX), text: line(q?.text, ROW_TEXT_MAX) }))
      .filter((q) => q.src && q.text)
      .slice(0, ROW_QUOTES_MAX);
    out.push({ stageId: st.id, produce, decider, done: line(r.done, ROW_TEXT_MAX), ...(cleanKind(r.kind) ? { kind: cleanKind(r.kind) } : {}), ...(cleanKind(r.doneKind) ? { doneKind: cleanKind(r.doneKind) } : {}), quotes, certainty: r.certainty === 'sure' || r.certainty === 'habit' ? r.certainty : 'guess', ...(Number.isSafeInteger(r.since) && r.since >= 1 ? { since: r.since } : {}) }); // kind·doneKind 는 있을 때만 둡니다(예전 행과 withSince 로 견줄 때 모양이 같도록). since 는 withSince 가 붙입니다(없으면 잠그지 못함)
    if (out.length >= DIRECTION_ROWS_MAX) break;
  }
  return out;
}

const active = (members) => (members || []).filter((m) => m && !m.disabled && Number.isSafeInteger(m.userId));

/**
 * 이 행에서 이름이 오른 사람들의 번호: 그 단계의 담당자 + 정하는 사람(역할 담당자 또는 지정한 사람).
 * 담당 역할이 없거나 맡은 사람이 없는 단계는 구성원 모두가 응답할 수 있지만 이름이 오른 것은 아니라서, 정하는 사람만 셉니다.
 */
export function rowNeed(row, stage, members, last = false) {
  const ids = new Set(stage && stageMode(stage, members, last) === 'assigned' ? stageResponders(stage, members, last) : []);
  const d = row?.decider;
  if (Number.isSafeInteger(d?.userId)) {
    if (active(members).some((m) => m.userId === d.userId)) ids.add(d.userId);
  } else if (d?.role) {
    const key = roleKey(d.role);
    for (const m of active(members)) if (m.role && roleKey(m.role) === key) ids.add(m.userId);
  }
  return [...ids].sort((a, b) => a - b);
}

// 사람마다·행마다 가장 새 판의 답(이 방향 판보다 새 답은 없는 것으로 봄).
export function latestAnswers(answers, rev) {
  const out = new Map(); // userId → Map(stageId → {rev, value})
  for (const a of answers || []) {
    if (!a || !Number.isSafeInteger(a.userId) || !Number.isSafeInteger(a.rev) || a.rev > rev || !a.rows || typeof a.rows !== 'object') continue;
    const mine = out.get(a.userId) || new Map();
    for (const [stageId, value] of Object.entries(a.rows)) {
      const prev = mine.get(stageId);
      if (!prev || a.rev >= prev.rev) mine.set(stageId, { rev: a.rev, value });
    }
    out.set(a.userId, mine);
  }
  return out;
}

/**
 * 행마다·전체 동의 상태. 부르기 전에 방의 directionLocked 를 먼저 확인하세요(잠겨 있으면 direction 이 null 이라 계산할 것이 없음).
 * 행의 since 판 이후의 답만 셉니다. since 가 없거나 올바르지 않거나 방향 판(rev)보다 크면 rev 로 봅니다(닫힌 쪽: 예전 답을 잇지 않음).
 * 주의: since 는 올린 사람이 잠긴 안에 적은 값이라 받는 쪽이 맞는지 확인할 수 없습니다.
 * 행: 이름이 오른 사람이 모두 agree 면 agreed, 한 사람이라도 change·object 면 split, 아니면 proposed.
 *   이름이 오른 사람이 없는 행은 vacant(정할 사람 없음)이고 동의로 세지 않습니다. 이름이 오른 사람 본인의 답 없이는 동의가 없습니다.
 *   viewerId 를 주면 행마다 othersAgreed(나를 뺀 이름 오른 사람이 모두 동의, 나는 아직)를 더합니다. 상태는 그대로 proposed 입니다.
 * 전체: 알려진 활동 구성원이 없으면 unknown, 방향이 solo 이고 구성원이 한 명이면 solo, split 이 있으면 split,
 *   vacant 가 아닌 행이 하나 이상이고 그 행이 모두 agreed 면 agreed, 아니면 proposed. vacant: 비어 있는 행의 단계 번호.
 */
export function directionStatus(direction, answers, members, stages, viewerId = null) {
  const rows = Array.isArray(direction?.rows) ? direction.rows : [];
  const rev = int(direction?.rev);
  const latest = latestAnswers(answers, rev);
  const out = rows.map((row) => {
    const stageIndex = (stages || []).findIndex((s) => s?.id === row.stageId);
    const stage = stages?.[stageIndex];
    const need = stage ? rowNeed(row, stage, members, stageIndex === stages.length - 1) : [];
    const since = Number.isSafeInteger(row.since) && row.since >= 1 && row.since <= rev ? row.since : rev;
    const agreed = [], objected = [], waiting = [];
    for (const id of need) {
      const a = latest.get(id)?.get(row.stageId);
      if (a && a.rev >= since) (a.value === 'agree' ? agreed : a.value === 'change' || a.value === 'object' ? objected : waiting).push(id);
      else waiting.push(id);
    }
    const status = !need.length ? 'vacant' : objected.length ? 'split' : waiting.length === 0 ? 'agreed' : 'proposed';
    const rest = need.filter((id) => id !== viewerId);
    const othersAgreed = viewerId != null && need.includes(viewerId) && status === 'proposed' && waiting.includes(viewerId) && rest.length > 0 && rest.every((id) => agreed.includes(id));
    return { stageId: row.stageId, status, need, agreed, objected, waiting, ...(othersAgreed ? { othersAgreed: true } : {}) };
  });
  const named = out.filter((r) => r.status !== 'vacant');
  const vacant = out.filter((r) => r.status === 'vacant').map((r) => r.stageId);
  const count = active(members).length;
  let status;
  if (!count) status = 'unknown';
  else if (direction?.solo && count <= 1) status = 'solo';
  else if (out.some((r) => r.status === 'split')) status = 'split';
  else if (named.length && named.every((r) => r.status === 'agreed')) status = 'agreed';
  else status = 'proposed';
  return { status, rows: out, vacant };
}

/** 이 사람의 몫: 답할 행이 남았거나 반대한 행이 있으면 'wait', 이름이 오른 행을 모두 동의했으면 'agreed', 이름이 없으면 null. */
export function mineOf(status, meId) {
  const named = (status?.rows || []).filter((r) => r.need.includes(meId));
  if (!named.length) return null;
  return named.some((r) => r.waiting.includes(meId) || r.objected.includes(meId)) ? 'wait' : 'agreed';
}

/** 새 판의 행에 since 를 붙입니다: 바뀌지 않은 행은 이전 since 를 이어 받고, 바뀌었거나 새 행은 nextRev 부터 다시 동의를 받습니다. */
export function withSince(prevRows, nextRows, nextRev) {
  const prev = new Map((prevRows || []).map((r) => [r.stageId, r]));
  const sig = (r) => JSON.stringify({ ...r, since: 0 });
  return (nextRows || []).map((r) => {
    const p = prev.get(r.stageId);
    return { ...r, since: p && sig(p) === sig(r) ? int(p.since) : nextRev };
  });
}

/** 다른 방에 보여도 되는 모양: 단계 순서·만들 것·정하는 역할·끝 기준만(인용·이름·사람 번호 없음). */
export function agreedShape(direction, stages) {
  const rows = Array.isArray(direction?.rows) ? direction.rows : [];
  return rows.map((r) => ({ stage: (stages || []).findIndex((s) => s?.id === r.stageId), produce: r.produce, deciderRole: r.decider?.role || '', done: r.done }))
    .filter((r) => r.stage >= 0);
}

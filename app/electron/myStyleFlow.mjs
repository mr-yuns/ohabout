// "My style" in the channel direction flow (piece 4): which agreed rows become style candidates, which saved item fits which stage,
// and the habit mark. Pure: no files, no network. The safety filter itself lives in core/myStyle.mjs (styleSafe) and is only called here.
import { roleKey, stageRoles, storedRole } from './stageRoles.mjs';
import { cleanKind, styleFingerprint, styleSafe } from '../core/myStyle.mjs';

/** The stored role of the stage's first role, or ''. */
export const stageRoleOf = (stage) => {
  const first = stageRoles(stage)[0];
  return first ? storedRole(first) : '';
};

/** Where a stage sits in the channel's stage list. One stage is 'any'. */
export const positionOf = (index, count) => (count <= 1 ? 'any' : index <= 0 ? 'first' : index >= count - 1 ? 'last' : 'middle');

const int = (v) => (Number.isSafeInteger(v) ? v : 0);

// My newest answer per stage that is not newer than the direction itself (same rule as directionStatus).
function myLatest(answers, meId, rev) {
  const out = new Map();
  for (const a of answers || []) {
    if (!a || a.userId !== meId || !Number.isSafeInteger(a.rev) || a.rev > rev || !a.rows || typeof a.rows !== 'object') continue;
    for (const [stageId, value] of Object.entries(a.rows)) {
      const prev = out.get(stageId);
      if (!prev || a.rev >= prev.rev) out.set(stageId, { rev: a.rev, value });
    }
  }
  return out;
}

/**
 * Rows I agreed to (my latest answer for this rev is 'agree' and answer.rev >= the row's since) as style candidates, each through styleSafe.
 * ctx: { guide, links, sourceTexts, members } as styleSafe reads them; `roles` is always this channel's stage roles.
 * @returns {{stageId: string, fp: string, item: object}[]}
 */
export function styleRowsOf({ direction, answers, stages, members = [], meId, ctx = {} }) {
  const rows = Array.isArray(direction?.rows) ? direction.rows : [];
  const rev = int(direction?.rev);
  const list = Array.isArray(stages) ? stages : [];
  const mine = myLatest(answers, meId, rev);
  const roles = list.flatMap((s) => stageRoles(s));
  const out = [];
  for (const row of rows) {
    const index = list.findIndex((s) => s?.id === row.stageId);
    if (index < 0) continue;
    const since = Number.isSafeInteger(row.since) && row.since >= 1 && row.since <= rev ? row.since : rev;
    const a = mine.get(row.stageId);
    if (!a || a.value !== 'agree' || a.rev < since) continue;
    const kind = cleanKind(row.kind);
    const doneKind = cleanKind(row.doneKind);
    if (!kind || !doneKind) continue;
    const d = row.decider;
    const deciderRole = Number.isSafeInteger(d?.userId) ? (members || []).find((m) => m?.userId === d.userId)?.role || '' : d?.role || '';
    if (!String(deciderRole).trim()) continue;
    const item = styleSafe({ when: { stageRole: stageRoleOf(list[index]), position: positionOf(index, list.length) }, produceKind: kind, deciderRole, doneKind }, { members, ...ctx, roles });
    if (item) out.push({ stageId: row.stageId, fp: styleFingerprint(item), item });
  }
  return out;
}

const newer = (a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? 1 : -1);

/**
 * At most one saved item per stage. Match order: the stage's own role; else an item with no role whose position fits; else a no-role 'any' item.
 * Within one step the newest updatedAt wins.
 * @returns {{stageId: string, styleId: string, produceKind: string, deciderRole: string, doneKind: string}[]}
 */
export function pickPersonal(items, stages) {
  const live = (Array.isArray(items) ? items : []).filter((x) => x && !x.deleted && x.produceKind && x.when).sort(newer);
  const list = Array.isArray(stages) ? stages : [];
  const out = [];
  list.forEach((stage, i) => {
    const role = roleKey(stageRoleOf(stage));
    const pos = positionOf(i, list.length);
    const hit = (role && live.find((x) => x.when.stageRole && roleKey(x.when.stageRole) === role))
      || live.find((x) => !x.when.stageRole && x.when.position !== 'any' && x.when.position === pos)
      || live.find((x) => !x.when.stageRole && x.when.position === 'any');
    if (hit) out.push({ stageId: stage.id, styleId: hit.id, produceKind: hit.produceKind, deciderRole: hit.deciderRole, doneKind: hit.doneKind || '' });
  });
  return out;
}

const same = (a, b) => cleanKind(a).toLowerCase() === cleanKind(b).toLowerCase();

/**
 * Marks a draft row as a habit only when the AI named the id of a saved item that was really offered for that stage, the row has no quotes
 * and its shape equals that item. The AI's own `style` text never survives (deleted from every row).
 * @returns {{rows: object[], applied: string[]}}
 */
export function markHabit(rows, personal) {
  const byStage = new Map((Array.isArray(personal) ? personal : []).map((p) => [p.stageId, p]));
  const applied = [];
  const out = (rows || []).map((row) => {
    const { style, ...rest } = row;
    const p = byStage.get(row.stageId);
    const ok = p && typeof style === 'string' && style === p.styleId && !(row.quotes || []).length
      && same(row.kind, p.produceKind) && same(row.doneKind, p.doneKind)
      && !!row.decider?.role && roleKey(row.decider.role) === roleKey(p.deciderRole);
    if (!ok) return rest;
    applied.push(row.stageId);
    return { ...rest, certainty: 'habit' };
  });
  return { rows: out, applied };
}

const oneLine = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();

/** The lines of the my_style block: one per entry. */
export function myStyleLines(personal) {
  return (Array.isArray(personal) ? personal : [])
    .filter((p) => p && typeof p.stageId === 'string' && typeof p.styleId === 'string')
    .map((p) => `- ${oneLine(p.stageId)} · 만들 것 종류 ${oneLine(p.produceKind)} · 정할 역할 ${oneLine(p.deciderRole)} · 끝 ${oneLine(p.doneKind) || '미정'} · style: ${oneLine(p.styleId)}`) // hangul-ok: agent-facing prompt text
    .join('\n');
}

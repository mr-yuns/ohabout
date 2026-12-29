// Codex 의 알림을 앱이 제때 또는 늦게 읽는 차례를 만드는 도우미(undoLate.test.mjs·undoLateMix.test.mjs). 실제 Codex 처럼 알림을 보낸 뒤 기다리지 않고 파일을 써요. 실제 AI 는 부르지 않아요
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { showCodexEvent } from '../../electron/ai/codex.mjs';
import { liveFeed } from '../../electron/ai/feed.mjs';
import { undoKeeper, undoRestore } from '../../electron/undo.mjs';
import { changedFiles } from '../../src/lib/aiParts.js';
import support from './codexDiff.cjs';

const { codexDiff, turnDiffs } = support;
export const text = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
export const put = (path, s) => (s === null ? rmSync(path, { force: true }) : writeFileSync(path, s));
/** 사람의 편집기가 저장하는 법(새 파일로 쓰고 바꿔치기): 파일의 만든 때가 새로워져요 */
export const swapIn = (path, s) => { writeFileSync(`${path}.tmp~`, s); renameSync(`${path}.tmp~`, path); };

/**
 * Codex 와 앱 사이: 알림은 줄(queue)에 쌓이고 앱은 read 할 때만 읽어요. first: 처음 파일들
 * how: 'new'(0.180: 시각이 있고, 고침마다 자기가 쓴 내용으로 셈한 차례 diff 를 보냄) · 'old'(0.124: 시각이 없고, 디스크를 읽어 셈한 차례 diff) · 'none'(차례 diff 가 오지 않음)
 * clock: 알림에 적히는 시각(파일 시각과 어긋난 디스크·시계를 흉내 냄)
 */
export function desk(t, first, { how = 'new', clock = () => Date.now(), root = realpathSync(mkdtempSync(join(tmpdir(), 'undo-late-'))) } = {}) {
  const dir = join(root, 'w'), keep = join(root, 'u'), queue = [];
  if (t) t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(dir, { recursive: true });
  const at = (name) => join(dir, name);
  for (const [name, s] of Object.entries(first)) writeFileSync(at(name), s);
  const keeper = undoKeeper(keep, 's', { cwd: dir }), feed = liveFeed(), fileChanges = new Map(), turn = turnDiffs(dir, { exact: how !== 'old' });
  let ids = 0;
  const say = (method, params) => queue.push([method, { threadId: 't', turnId: 'u', ...params, ...(how === 'old' ? {} : { [method.endsWith('completed') ? 'completedAtMs' : 'startedAtMs']: clock() }) }]);
  const read = (n = Infinity) => { while (queue.length && n-- > 0) { const [m, p] = queue.shift(); showCodexEvent(feed, m, p, { cwd: dir, fileChanges, onEdit: keeper.keep, onEditDone: keeper.finished }); } };
  const kinds = { add: (s) => ({ kind: { type: 'add' }, diff: s }), delete: (s) => ({ kind: { type: 'delete' }, diff: s }), update: (a, b, to) => ({ kind: { type: 'update', move_path: to ? at(to) : null }, diff: codexDiff(a, b) + (to ? `\n\nMoved to: ${at(to)}` : '') }) };
  /**
   * 고침 하나를 알림 → { ok 검토가 허용함, write 씀, done 끝남 }. what: { 이름: 새 글(null 이면 지움) 또는 { to, text } · { over: 있던 파일을 Add 로 덮는 글 } }
   * write(over): 사람이 그사이 고쳐 실제로 쓰는 글이 다르면 { 이름: 글 }. work: 쓰는 일을 바꿔 끼움(무작위 시험)
   */
  const edit = (what) => {
    const id = `f${ids += 1}`, now = Object.fromEntries(Object.keys(what).map((n) => [n, text(at(n))]));
    const changes = Object.entries(what).map(([n, w]) => ({ path: at(n), ...(w?.to ? kinds.update(now[n], w.text ?? now[n], w.to) : typeof w?.over === 'string' ? kinds.add(w.over) : w === null ? kinds.delete(now[n]) : now[n] === null ? kinds.add(w) : kinds.update(now[n], w)) }));
    const item = { type: 'fileChange', id, changes }, review = (status) => ({ targetItemId: id, review: { status }, action: { type: 'applyPatch', cwd: dir, files: changes.map((c) => c.path) } });
    const list = changes.map((c) => ({ path: c.path, to: c.kind.move_path || '' }));
    let wrote = null;
    turn.begin(list);
    say('item/started', { item: { ...item, status: 'inProgress' } });
    const write = (over = {}, work = () => { for (const [n, w] of Object.entries(what)) { if (w?.to) { put(at(w.to), over[w.to] ?? w.text ?? now[n]); rmSync(at(n)); } else put(at(n), over[n] ?? w?.over ?? w); } }) => {
      const was = list.map((c) => ({ ...c, before: text(c.path), over: c.to ? text(c.to) : null })), r = work();
      wrote = was.map((c) => ({ ...c, after: text(c.to || c.path) }));
      return r;
    };
    return {
      id, changes, write,
      ask: () => say('item/autoApprovalReview/started', review('inProgress')), ok: () => say('item/autoApprovalReview/completed', review('approved')),
      done: (status = 'completed') => { say('item/completed', { item: { ...item, status } }); const diff = how === 'none' || (!wrote && status !== 'completed') ? null : turn.end(wrote || []); if (diff !== null) say('turn/diff/updated', { diff }); },
    };
  };
  const all = (what) => { const e = edit(what); e.write(); e.done(); };
  const save = () => { read(); const parts = keeper.mark(feed.parts()); return { saved: keeper.save('c'), shown: changedFiles(parts).files.map((f) => f.file) }; };
  return { root, dir, keep, keeper, at, edit, all, read, save, text: (n) => text(at(n)), back: (saved) => undoRestore(keep, saved.id) };
}
/** 저장하고 한 번 눌러 봄 → { saved, undone } */
export function press(x) {
  const { saved } = x.save();
  let undone = false;
  if (saved) try { x.back(saved); undone = true; } catch (e) { assert.equal(e.code, 'undo_conflict'); assert.ok(saved.unsure, '된다고 하고 못 되돌리지 않음'); }
  return { saved, undone };
}

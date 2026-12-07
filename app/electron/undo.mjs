// 편집 도구가 고치기 전의 원본을 보관합니다. 작업 뒤 상태는 내용 지문으로만 기억합니다.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

const FILE_MAX = 2 * 1024 * 1024;
const KEEP = 30;
const unavailable = Symbol('일반 파일 상태를 읽을 수 없음'); // hangul-ok: internal symbol description
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// null은 없는 파일입니다. 큰 출력은 추가 사본을 읽지 않고 파일 시스템의 변경 정보를 비교합니다.
function fileState(path) {
  try {
    const st = lstatSync(path, { throwIfNoEntry: false, bigint: true });
    if (!st) return { key: null };
    if (!st.isFile()) return { key: unavailable };
    const mode = Number(st.mode & 0o777n);
    if (st.size > FILE_MAX) return { key: `large:${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`, mode };
    const bytes = readFileSync(path);
    return { key: hash(bytes), mode, bytes };
  } catch {
    return { key: unavailable };
  }
}

export function readUndoRecord(dir, id) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw localError(t('main.undo.couldntFindRecordUndo'));
  const file = join(dir, `${id}.json`);
  if (!existsSync(file)) throw Object.assign(localError(t('main.undo.recordUndoNoLonger')), { code: 'undo_missing' });
  let records;
  try { records = JSON.parse(readFileSync(file, 'utf8')); } catch { throw localError(t('main.undo.couldntReadRecordUndo')); }
  if (!Array.isArray(records)) throw localError(t('main.undo.formatRecordUndoIsnt'));
  const paths = new Set();
  for (const r of records) {
    if (!r || typeof r.path !== 'string' || !isAbsolute(r.path) || paths.has(r.path) || typeof r.existed !== 'boolean'
      || (r.existed && typeof r.content !== 'string') || (r.after != null && typeof r.after !== 'string')) {
      throw localError(t('main.undo.recordUndoDamaged'));
    }
    paths.add(r.path);
  }
  return records;
}

function beforeKey(record) {
  return record.existed ? hash(Buffer.from(record.content, 'base64')) : null;
}

function parentOf(path) {
  try { return realpathSync(dirname(path)); } catch { return null; }
}

function requireMatch(record, current, before) {
  // 이미 원상 복구한 파일은 다시 쓰지 않습니다. 도중에 중단된 복원도 같은 기록으로 이어갈 수 있습니다.
  if ((!record.parent || record.parent === parentOf(record.path)) && current !== unavailable
      && (current === before || !Object.hasOwn(record, 'after') || current === record.after)) return;
  throw Object.assign(localError(t(record.after === 'unconfirmed' ? 'main.undo.conflictUnconfirmed' : 'main.undo.conflictChanged', { basename: basename(record.path) })), { code: 'undo_conflict' });
}

// 최신 작업부터 되감을 때 앞 작업의 복원 결과가 바로 이전 작업의 입력이 됩니다.
export function checkUndoSequence(dir, ids) {
  const virtual = new Map();
  for (const id of ids) {
    for (const record of readUndoRecord(dir, id)) {
      const canonical = join(parentOf(record.path) || dirname(record.path), basename(record.path));
      const current = virtual.has(canonical) ? virtual.get(canonical) : fileState(record.path).key;
      const before = beforeKey(record);
      requireMatch(record, current, before);
      virtual.set(canonical, before);
    }
  }
}

export function undoKeeper(dir, tag = 'ai') {
  const items = new Map();
  return {
    keep(path, { completionExpected = false } = {}) {
      if (!dir || typeof path !== 'string' || !isAbsolute(path)) return;
      const item = items.get(path);
      if (!item) {
        items.set(path, { original: fileState(path), parent: parentOf(path), pending: completionExpected });
      } else if (completionExpected) {
        // 앞 도구가 마친 후 다른 편집을 포함한 상태에서 다시 쓰면 한 차례 전체를 안전하게 되돌릴 수 없습니다.
        if (item.pending || (Object.hasOwn(item, 'last') && fileState(path).key !== item.last)) item.mixed = true;
        item.pending = true;
      }
    },
    finished(path) {
      const item = items.get(path);
      if (!item) return;
      item.last = fileState(path).key;
      item.pending = false;
    },
    save() {
      const files = [], skipped = [];
      for (const [path, item] of items) {
        const { original } = item;
        if (!original.bytes && original.key !== null) { skipped.push(basename(path)); continue; }
        const observed = Object.hasOwn(item, 'last');
        const key = observed && !item.pending ? item.last : fileState(path).key;
        if (key === original.key && !item.mixed) continue;
        if (key === unavailable && !original.bytes) { skipped.push(basename(path)); continue; }
        const uncertain = item.mixed || key === unavailable || (item.pending && (!observed || item.last !== key));
        const before = original.bytes ? { existed: true, content: original.bytes.toString('base64'), mode: original.mode } : { existed: false };
        files.push({ path, parent: item.parent || parentOf(path), ...before, after: uncertain ? 'unconfirmed' : key });
      }
      if (!files.length) return null;
      const id = `${String(tag || 'ai').replace(/[^\w-]/g, '').slice(0, 40) || 'ai'}-${randomUUID()}`;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, `${id}.json`), JSON.stringify(files), { mode: 0o600 });
      const old = readdirSync(dir).filter(n => n.endsWith('.json') && n !== id + '.json')
        .map(n => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(KEEP - 1);
      for (const o of old) rmSync(join(dir, o.n), { force: true });
      return { version: 2, id, files: files.map(f => basename(f.path)), skipped };
    },
  };
}

export function undoRestore(dir, id) {
  const records = readUndoRecord(dir, id);
  const planned = records.map(record => ({ record, before: beforeKey(record) }));
  for (const { record, before } of planned) requireMatch(record, fileState(record.path).key, before);
  for (const { record, before } of planned) {
    const current = fileState(record.path).key;
    requireMatch(record, current, before);
    if (current === before) continue;
    if (record.existed) writeFileSync(record.path, Buffer.from(record.content, 'base64'), { mode: record.mode ?? 0o666 });
    else rmSync(record.path);
  }
  rmSync(join(dir, `${id}.json`), { force: true });
  return records.length;
}

// 편집 도구가 고치기 전의 원본을 보관합니다. 작업 뒤 상태는 내용 지문으로만 기억합니다.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
import { fileKey } from './pathCase.mjs';
import { isPlanFile } from './planFiles.mjs';
import { codexEdits, lost } from './undoCodex.mjs';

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
    const at = { path, size: Number(st.size), changedMs: Number(st.ctimeNs) / 1e6 };
    if (st.size > FILE_MAX) return { key: `large:${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`, mode, ...at };
    const bytes = readFileSync(path);
    return { key: hash(bytes), mode, bytes, ...at };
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

// 디스크에 적힌 이름(대소문자·유니코드 모양 그대로). 가리지 않는 디스크에서는 다른 글자로 적어도 같은 파일이 열려서 폴더에서 찾아요. 없으면 ''.
function diskName(path) {
  try {
    const names = readdirSync(dirname(path)), dirs = new Map();
    return names.includes(basename(path)) ? basename(path) : names.find((n) => fileKey(join(dirname(path), n), dirs) === fileKey(path, dirs)) || '';
  } catch { return ''; }
}

// lost: 고치기 전 내용이나 그 뒤의 일을 확인하지 못한 파일(undoCodex.mjs). 까닭을 말하고 원본을 따로 저장하게 남긴 것이라, 지금 글이 원본과 같아 보여도 되돌렸다고 하지 않아요
// 이미 원상 복구한 파일은 다시 쓰지 않습니다. 도중에 중단된 복원도 같은 기록으로 이어갈 수 있습니다.
const matches = (record, current, before) => !record.lost && (!record.parent || record.parent === parentOf(record.path)) && current !== unavailable
  && (current === before || !Object.hasOwn(record, 'after') || current === record.after);

function requireMatch(record, current, before) {
  if (matches(record, current, before)) return;
  throw Object.assign(localError(t(record.after === 'unconfirmed' ? 'main.undo.conflictUnconfirmed' : 'main.undo.conflictChanged', { basename: basename(record.path) })), { code: 'undo_conflict' });
}

// 최신 작업부터 되감을 때 앞 작업의 복원 결과가 바로 이전 작업의 입력이 됩니다.
export function checkUndoSequence(dir, ids) {
  const virtual = new Map();
  for (const id of ids) {
    for (const record of readUndoRecord(dir, id)) {
      const canonical = fileKey(record.path); // 두 차례가 같은 파일을 다른 글자로 적었어도 이어서 판정(되돌릴 때 실제 파일로 한 번 더 확인함)
      const current = virtual.has(canonical) ? virtual.get(canonical) : fileState(record.path).key;
      const before = beforeKey(record);
      requireMatch(record, current, before);
      virtual.set(canonical, before);
    }
  }
}

/**
 * cwd: 그 차례의 작업 폴더. 플랫폼이 자기 폴더에 적는 계획 파일은 보관하지 않아요(바뀐 파일 카드와 같은 목록, planFiles.mjs)
 * wrote(견줄 값, 전 지문, 뒤 지문): 도구가 끝낸 고침 하나를 알려요(toolWrites.mjs). 누가 썼는지 분명한 것만
 * owner: 이 차례를 돌린 계정 { account(accountScope.mjs scopeKeyOf), gone }. 모든 계정이 한 폴더를 써서 줄마다 적어 둬요(undoOf 가 가림). gone 은 그 계정의 자료를 지운 뒤라, 늦게 끝난 차례가 새로 남기지 않아요
 */
export function undoKeeper(dir, tag = 'ai', { cwd = null, wrote = null, owner = null } = {}) {
  // 견줄 값(fileKey) → 보관한 것. 같은 파일을 다른 글자(대소문자·유니코드·링크 폴더)로 적어도 하나
  // open: 알렸지만 아직 끝나지 않은 고침(번호 → 그 고침이 쓰기 전의 내용). 처음 끝난 고침의 것이 되돌릴 원본(original)이 돼요
  // ended: 끝난 고침의 번호 → 쓰지 못하고 끝났으면(거절 등) 그 고침이 쓰기 전의 내용, 썼으면 null
  // 앱의 답을 기다리지 않고 쓰는 플랫폼(Codex: 고칠 내용 change 를 함께 알림)의 고침은 codex 가 따로 확인해요. 여기(items)는 도구가 쓰기 전에 앱을 기다리는 것(Claude 의 훅)
  const items = new Map(), codex = codexEdits({ stateOf: fileState, nameOf: diskName, parentOf, wrote });
  const blank = (path, ended = new Map()) => ({ path, original: null, parent: null, open: new Map(), ended });
  const idle = (item) => !item.original && !item.open.size; // 거절된 고침만 있던 파일: 되돌릴 것이 없음
  const baseOf = (item) => item.original || [...item.open.values()][0]?.state;
  // 도구가 이름의 대소문자·유니코드 모양만 바꿨는지: 내용이 같아도 되돌릴 것이 있어요
  const renamed = (item) => { const now = item.name && diskName(item.path); return !!now && now !== item.name; };
  return {
    // edit: 고침 하나의 번호. 이름의 대소문자만 바꾸면 한 고침이 같은 파일을 옛 이름과 새 이름으로 두 번 알려요
    // approved: 사람이 그 고침을 승인한 때(도구가 쓰기 직전). 승인을 기다리는 사이 사람이 고친 글을 되돌리기가 지우지 않게 다시 봐요
    // dropped: 그 고침이 쓰지 않고 끝남. 'denied' 는 거절(기다리는 사이 바뀐 내용은 사람의 것), 'failed' 는 실패(일부를 썼을 수 있어 내용이 그대로일 때만 없던 고침으로 보고, 아니면 기다리지만 않아요)
    // asking: 그 고침을 승인 카드로 묻기 시작함
    // change·waited·proof: Codex 의 고칠 내용, 승인 카드의 답을 받아야 쓰는지, 다 쓴 뒤 Codex 가 알린 전체 글의 지문(undoCodex.mjs)
    keep(path, { completionExpected = false, edit = '', approved = false, dropped = '', asking = false, change = null, waited = false, proof = null } = {}) {
      if (!dir || typeof path !== 'string' || !isAbsolute(path) || (cwd !== null && isPlanFile(path, cwd))) return;
      const key = fileKey(path);
      let item = items.get(key);
      if (!item && (change || proof || codex.has(key))) return void codex.keep(path, { edit, approved, waited, dropped, asking, change, proof });
      if (proof) return;
      if (change && item && !idle(item)) item.mixed = true; // 다른 플랫폼이 고치던 파일을 이어 고침: 섞인 것으로
      const now = fileState(path);
      if (asking || dropped) {
        const e = item?.open.get(edit);
        if (!e) return;
        if (asking) { e.asking = true; return; }
        if (dropped === 'failed' && now.key !== e.state.key) { e.over = true; return; }
        item.open.delete(edit);
        item.ended.set(edit, e);
        return;
      }
      if (approved && item?.ended.has(edit)) return; // 기다림이 먼저 끝난 고침을 늦게 승인함
      if (!item || idle(item)) items.set(key, item = blank(path, item?.ended));
      else if (item.name === undefined && baseOf(item).bytes && basename(path) !== basename(item.path)) item.name = diskName(path); // 처음 다른 글자로 적힌 때: 아직 고치기 전이라 원래 이름
      const state = { state: now, parent: parentOf(path) };
      if (!completionExpected) {
        if (!item.original) Object.assign(item, { original: now, parent: state.parent });
        else if (approved && now.key !== item.original.key) item.mixed = true;
        return;
      }
      const e = item.open.get(edit);
      if (e && !approved) { if (now.key !== e.state.key) e.unsure = true; } // 같은 고침을 또 알렸는데 그사이 바뀜: 누가 썼는지 모름
      else { item.ended.delete(edit); item.open.set(edit || Symbol('edit'), state); } // 끝난 번호가 다시 쓰이면 새 고침
    },
    finished(path, edit = '') {
      const item = items.get(fileKey(path));
      if (!item) return void codex.finished(path, edit);
      const { open, ended } = item, now = fileState(path).key;
      const ids = edit ? [edit] : [...open.keys()]; // 번호를 모르면 기다리던 것 모두
      const e = open.get(ids[0]) || ended.get(ids[0]);
      if (e && open.has(ids[0]) && ids.length === 1 && !e.unsure) wrote?.(fileKey(path), e.state.key, now);
      if (e) {
        // 거절했다고 알린 고침이 실제로 썼거나, 여러 고침이 겹쳤거나, 앞 고침이 끝난 뒤 다른 편집이 들어간 채 또 쓰면 한 차례 전체를 안전하게 되돌릴 수 없습니다.
        if (!open.has(ids[0]) || ids.length > 1 || e.unsure || (item.original && e.state.key !== (Object.hasOwn(item, 'last') ? item.last : item.original.key))) item.mixed = true;
        if (!item.original) {
          Object.assign(item, { original: e.state, parent: e.parent });
          for (const x of open.values()) if (x.state.key !== e.state.key) x.unsure = true; // 함께 기다리던 고침이 먼저 쓴 내용을 원본으로 봤을 수 있음
        }
        for (const id of ids) { open.delete(id); ended.set(id, null); }
      } else if (edit && (!ended.has(edit) || now !== item.last)) item.mixed = true; // 알리지 않은 고침이 썼거나, 끝남이 두 번 오는 사이 내용이 바뀜
      item.last = now;
    },
    /** 끝나지 않은 고침이 있는지. asking: 승인 카드의 답을 기다리는 것만 */
    waiting: ({ asking = false } = {}) => [...items.values()].some((item) => [...item.open.values()].some((e) => !e.over && (!asking || e.asking))) || codex.waiting({ asking }),
    /** settled: 끝난 고침까지만 기록하고, 끝나지 않은 고침은 지금 내용을 원본으로 이어서 보관해요(다음 save 에 나옴) */
    save(_name, { settled = false } = {}) {
      const files = [], paths = [], skipped = [], skippedPaths = [], gone = []; // gone: 고치기 전 내용을 모르는 파일
      const skip = (fid, path) => { skipped.push(basename(path)); skippedPaths.push(fid); };
      let unsure = false; // 지금 누르면 충돌로 되돌리지 못하는 파일이 있음(도구가 마친 뒤 명령 등이 또 고침, 폴더가 없어짐): 화면은 되돌릴 수를 말하지 않아요
      for (const [fid, item] of items) {
        if (idle(item)) continue;
        if (settled) {
          const state = fileState(item.path), left = [...item.open].filter(([, e]) => !e.over);
          if (left.length && state.key !== item.last) continue; // 아직 쓰지 않았거나 쓰는 중일 수 있음
          if (left.length) items.set(fid, { ...blank(item.path, item.ended), open: new Map(left.map(([id, e]) => [id, { ...e, state, unsure: false }])) });
          else items.delete(fid);
        }
        const { path } = item, waits = [...item.open.values()], original = baseOf(item);
        const mixed = item.mixed || waits.some((e) => e.unsure || (!item.original && e.state.key !== original.key));
        if (!original.bytes && original.key !== null) { skip(fid, path); continue; }
        const observed = Object.hasOwn(item, 'last');
        const now = fileState(path).key;
        const key = observed && !waits.length ? item.last : now;
        const rename = renamed(item);
        if (!rename && ((now === original.key && !(mixed && waits.length)) || (key === original.key && !mixed))) continue; // 이미 처음 내용이면 되돌릴 것이 없음
        if (key === unavailable && !original.bytes) { skip(fid, path); continue; }
        const uncertain = mixed || key === unavailable || (waits.length && (!observed || item.last !== key));
        const before = original.bytes ? { existed: true, content: original.bytes.toString('base64'), mode: original.mode } : { existed: false };
        const record = { path: rename ? join(dirname(path), item.name) : path, parent: (item.original ? item.parent : waits[0].parent) || parentOf(path), ...before, ...(rename ? { rename } : {}), after: uncertain ? 'unconfirmed' : key };
        if (uncertain || !matches(record, now, original.key)) unsure = true;
        files.push(record);
        paths.push(fid);
      }
      for (const { fid, path, name } of codex.files()) {
        if (settled && !codex.ready(fid)) continue; // 아직 쓰지 않았거나 쓰는 중일 수 있음
        const found = codex.judge(fid), rename = codex.renamed(fid), parent = codex.parentOf(fid) || parentOf(path);
        if (settled) codex.forget(fid);
        if (!found) continue;
        const { original, after, sure } = found, now = fileState(path).key;
        if (original.key === lost) { gone.push({ fid, path, parent, existed: false, lost: true, after: 'unconfirmed' }); continue; }
        if (sure && !rename && (now === original.key || after === original.key)) continue; // 처음 내용이면 되돌릴 것이 없음
        if (!original.bytes && original.key !== null) { skip(fid, path); continue; }
        const before = original.bytes ? { existed: true, content: original.bytes.toString('base64'), mode: original.mode } : { existed: false };
        files.push({ path: rename ? join(dirname(path), name) : path, parent, ...before, ...(rename ? { rename } : {}), ...(sure ? { after } : { after: 'unconfirmed', lost: true }) });
        paths.push(fid);
        if (!matches(files.at(-1), now, original.key)) unsure = true;
      }
      // 고치기 전 내용을 모르는 파일은 "그대로 남음"으로. 되돌릴 파일이 하나도 없으면 단추가 말없이 빠지지 않고, 누르면 까닭을 말하게 그 파일을 남겨요
      const alone = !files.length;
      for (const { fid, ...record } of gone) if (!alone) skip(fid, record.path); else { files.push(record); paths.push(fid); unsure = true; }
      if (!files.length) return null;
      // unknown: 눌렀을 때 막는 첫 파일이 확인하지 못한 것이면 그 이름. 다른 수정이 있었다고 하지 않고 가려낼 수 없다고 말하게(화면의 useUndo)
      const stop = unsure ? files.find((f) => !matches(f, fileState(f.path).key, beforeKey(f))) : null, unknown = stop?.lost ? basename(stop.path) : '';
      const id = `${String(tag || 'ai').replace(/[^\w-]/g, '').slice(0, 40) || 'ai'}-${randomUUID()}`;
      if (owner?.gone) return null;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, `${id}.json`), JSON.stringify(owner?.account ? files.map((f) => ({ ...f, account: owner.account })) : files), { mode: 0o600 });
      const old = readdirSync(dir).filter(n => n.endsWith('.json') && n !== id + '.json')
        .map(n => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t).slice(KEEP - 1);
      for (const o of old) rmSync(join(dir, o.n), { force: true });
      return { version: 2, id, files: files.map(f => basename(f.path)), paths, skipped, ...(skippedPaths.length ? { skippedPaths } : {}), ...(unsure ? { unsure } : {}), ...(unknown ? { unknown } : {}) };
    },
    /** 차례가 끝났을 때 처음과 같은 파일(만들었다가 지움, 처음 내용으로 돌아옴)의 조각에 same 을 붙인 사본: 바뀐 파일 카드에서 빼요(aiParts.js changedFiles) */
    mark(parts) {
      const same = new Map();
      const isSame = (fid) => {
        if (!same.has(fid) && codex.has(fid)) {
          const file = codex.files().find((f) => f.fid === fid), found = codex.judge(fid);
          same.set(fid, !!found?.sure && !codex.changing(fid) && fileState(file.path).key === found.original.key && !codex.renamed(fid));
        }
        if (!same.has(fid)) { const item = items.get(fid); same.set(fid, !!item?.original && !item.open.size && item.original.key !== unavailable && fileState(item.path).key === item.original.key && !renamed(item)); }
        return same.get(fid);
      };
      return (parts || []).map(p => {
        if (p?.kind !== 'diff') return p;
        const fids = p.fids || [p.path, p.from].filter(Boolean);
        return fids.length && fids.every(isSame) ? { ...p, same: true } : p;
      });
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
    if (record.rename) { // 대소문자·유니코드 모양만 바뀐 이름을 처음 이름으로
      const name = diskName(record.path);
      if (name && name !== basename(record.path)) renameSync(join(dirname(record.path), name), record.path);
    }
    if (current === before) continue;
    if (record.existed) writeFileSync(record.path, Buffer.from(record.content, 'base64'), { mode: record.mode ?? 0o666 });
    else rmSync(record.path);
  }
  rmSync(join(dir, `${id}.json`), { force: true });
  return records.length;
}

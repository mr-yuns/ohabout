// 붙여 두고 아직 보내지 않은 파일을 앱이 꺼져도 남기는 보관(D-18, 2026-12-23). 채널·다이렉트 메시지·스레드·작업 공간·에이전트·새 작업이 함께 써요.
// - 고른 원본이 옮겨지거나 지워져도 되게 따로 둬요. 사진·동영상은 찍은 자리를 뺀 것이나, 남아도 두겠다고 사용자가 답한 것만 받아요(put 의 placeOk).
// - 자리는 이 계정의 기록 폴더 안(files/)이고, 내용과 목록(이름·크기·올린 번호·열쇠) 모두 기록 열쇠로 잠가요(privateLog.sealLocal). 잠글 수 없으면 디스크에 쓰지 않아요.
//   어느 입력칸·어느 보내지 못한 글의 것인지는 화면이 초안 옆에 번호만 적어 둬요(src/lib/keptFiles.js).
// - 내용을 다 쓴 뒤에 목록에 적어요. 목록에 없는 파일(쓰다가 꺼짐)은 다음에 열 때 치워요. 둘 다 디스크에 내려간 뒤 이름을 바꿔 반쪽이 남지 않아요(aside.mjs).
// - "비어 있음"과 "모름"을 구분해요. 목록을 제대로 읽은 뒤(ready)에만 지우고, 상한 목록이면 지우지 않고 폴더째 옆에 치워 두고(broken-<시각>/files), 이번에만 못 읽은 것이면 이번 실행 동안 손대지 않아요.
// - 보냄·뺌·지움이면 바로 지우고, 로그아웃·계정 삭제면 폴더째 지워요(clear). 로그인이 만료됐거나 계정을 바꾸면 남겨 두고 닫아요(close).
// Electron 을 부르지 않습니다(폴더·잠그기·풀기를 받음). 시험: test/fileKeep.test.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { asideDir, trimAsides, writeWhole, writeWholeAsync } from './aside.mjs';
import { localError } from './localError.mjs';

export const KEEP_MAX = 2 * 1024 * 1024 * 1024; // 한 계정이 이 Mac 에 둘 수 있는 양(20MB 파일 100개)
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const refuse = (code, key) => Object.assign(localError(t(key)), { code });

export class FileKeep {
  #rows = new Map(); // 번호 → { id, size, at, ...화면과 부른 쪽이 적은 것 }: 다 쓴 것
  #writing = new Map(); // 번호 → { size, done } 쓰는 중인 것
  #missed = new Set(); // 읽지 못해 옆에 치워 둔 것의 번호(화면에 한 번 알림, missed)
  #old = new Set(); // 이번에 켜기 전부터 있던 것 가운데 아직 주인을 확인하지 않은 것(only)
  #known = false; // 무엇을 남겨 뒀는지 아는지(목록을 읽었거나 아직 아무것도 두지 않음)
  #turn = 0; // 계정이 바뀔 때마다 올려, 늦게 끝난 쓰기가 다른 계정에 적히지 않게 해요

  /** dir(): 이 계정의 기록 폴더(없으면 ''), seal(번호, 바이트)·open(번호, 잠긴 것): 기록 열쇠로 잠그기·풀기(약속도 됨), sealList·openList: 목록 것(바로 끝남), warn(글, 오류) */
  constructor({ dir, seal, open, sealList, openList, max = KEEP_MAX, now = Date.now, warn = () => {} }) {
    Object.assign(this, { dir, seal, unseal: open, sealList, openList, max, now, warn });
  }

  #dir() { const dir = this.dir(); return dir ? join(dir, 'files') : ''; }
  /** 남겨 둔 것을 알고 새로 둘 수 있는지(로그인했고 기록 열쇠가 열려 있고 목록을 읽음). 아니면 이번 실행에는 쓰지도 지우지도 않아요 */
  get ready() { return this.#known && !!this.dir(); }

  /** 로그인해 기록 열쇠가 열린 뒤: 남겨 둔 목록을 읽고, 목록에 없는 파일은 치워요. aside: 기록 열쇠가 풀리지 않아 파일까지 옮겨 둔 폴더(privateLog.mjs) */
  load(aside = '') {
    this.#reset();
    if (aside) this.#miss(join(aside, 'files'));
    const dir = this.#dir();
    if (!dir) return;
    const missed = (e) => this.warn('남겨 둔 파일 목록을 읽지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
    try {
      const names = this.#names(dir);
      const rows = names.length ? this.#read(dir, names, missed) : [];
      for (const r of rows || []) if (ID.test(r?.id) && r.size >= 0 && names.includes(`${r.id}.bin`)) { this.#rows.set(r.id, r); this.#old.add(r.id); }
      if (rows) for (const n of names) if (n !== 'list.bin' && !this.#rows.has(n.replace(/\.bin$/, ''))) rmSync(join(dir, n), { recursive: true, force: true });
      if (!rows) { this.#miss(dir); renameSync(dir, join(asideDir(this.dir()), 'files')); }
      this.#known = true;
      trimAsides(this.dir(), this.max, this.now());
    } catch (e) { missed(e); this.#reset(); } // 이번에만 못 읽은 것일 수 있어 그대로 둬요
  }
  #miss(dir) { try { for (const n of readdirSync(dir)) if (ID.test(n.replace(/\.bin$/, ''))) this.#missed.add(n.replace(/\.bin$/, '')); } catch { /* 파일은 없었음 */ } }
  /** 화면이나 줄이 가리키는 번호(ids) 가운데 읽지 못해 치워 둔 것이 있는지. 한 번만 알리게 물으면 잊어요 */
  missed(ids) {
    const hit = ids.some((id) => this.#missed.has(String(id)));
    this.#missed.clear();
    return hit;
  }
  #names(dir) { try { return readdirSync(dir); } catch (e) { if (e?.code === 'ENOENT') return []; throw e; } }
  /** 목록의 줄들. 상했거나 파일만 있고 목록이 없으면 null, 디스크가 읽어 주지 않으면 던져요 */
  #read(dir, names, missed) {
    let raw = null;
    try { raw = readFileSync(join(dir, 'list.bin')); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
    if (!raw && !names.some((n) => ID.test(n.replace(/\.bin$/, '')))) return []; // 첫 파일을 쓰다가 꺼짐
    try {
      const rows = JSON.parse(Buffer.from(this.openList(raw)).toString('utf8'));
      if (Array.isArray(rows)) return rows;
    } catch (e) { missed(e); return null; }
    missed(new Error('shape'));
    return null;
  }

  get(id) { return this.#rows.get(String(id)) || null; }
  list() { return [...this.#rows.values()]; }
  /** 방에 올린 번호로 찾아요(다시 올려 번호가 바뀌었으면 옛 번호로도). */
  byUp(roomId, fileId) { return this.list().find((r) => r.roomId === roomId && r.ups?.includes(String(fileId))) || null; }

  /** size 만큼 더 둘 자리가 있는지 봐요. 없으면 까닭이 든 오류를 던져요(내용을 다듬기 전에 먼저). */
  check(size) {
    let used = size;
    for (const r of this.#rows.values()) used += r.size;
    for (const w of this.#writing.values()) used += w.size;
    if (used > this.max) throw refuse('keep_full', 'main.fileKeep.full');
  }

  /** 파일 하나를 잠가 둬요. info: 함께 적을 것(이름·종류·자리 등). placeOk 는 꼭 줘요: 찍은 자리를 본 답(content.mjs checkPlace, 남지 않았으면 빈 글)이고, 없으면 묻지 않은 것이라 남기지 않아요. 자리가 없거나 쓰지 못하면 까닭이 든 오류를 던져요. 잠글 수 없는 Mac 이면 두지 않고 null */
  async put(id, bytes, info) {
    const dir = this.#dir();
    if (!this.ready || !ID.test(id)) return null;
    if (typeof info?.placeOk !== 'string') throw refuse('keep_failed', 'main.fileKeep.failed');
    if (this.#rows.has(id)) return this.#rows.get(id);
    if (this.#writing.has(id)) return this.#writing.get(id).done;
    this.check(bytes.length);
    const mine = { size: bytes.length };
    this.#writing.set(id, mine);
    mine.done = this.#write(dir, id, bytes, info, mine).finally(() => {
      if (this.#writing.get(id) === mine) this.#writing.delete(id);
      if (this.#known && !this.#rows.size && !this.#writing.size) this.#note();
    });
    return mine.done;
  }
  async #write(dir, id, bytes, info, mine) {
    const turn = this.#turn;
    const path = join(dir, `${id}.bin`);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const sealed = await this.seal(id, bytes);
      if (!sealed || turn !== this.#turn || this.#writing.get(id) !== mine) return null; // 그사이 뺐거나 로그인이 끝남
      if (!existsSync(join(dir, 'list.bin'))) this.#save(); // 목록이 먼저 있어야, 목록 없이 파일만 있는 것을 상한 것으로 알아봐요
      await writeWholeAsync(path, sealed);
      if (turn !== this.#turn || this.#writing.get(id) !== mine) { await rm(path, { force: true }); return null; }
      const row = { ...info, id, size: bytes.length, at: this.now() };
      this.#rows.set(id, row);
      this.#save();
      return row;
    } catch (e) {
      this.warn('파일을 남기지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
      this.#rows.delete(id);
      await rm(path, { force: true }).catch(() => {});
      const space = ['ENOSPC', 'EDQUOT'].includes(e?.code);
      throw refuse(space ? 'no_space' : 'keep_failed', space ? 'main.fileKeep.noSpace' : 'main.fileKeep.failed');
    }
  }

  /** 적어 둔 것을 고쳐요(올린 번호·자리 바꿈). */
  note(id, patch) {
    const row = this.#rows.get(id);
    if (!row) return null;
    Object.assign(row, patch);
    this.#note();
    return row;
  }

  /** 남겨 둔 내용. 없거나 풀리지 않으면 null */
  async read(id) {
    const dir = this.#dir();
    if (!dir || !this.#rows.has(id)) return null;
    try { return Buffer.from(await this.unseal(id, await readFile(join(dir, `${id}.bin`)))); } catch (e) {
      this.warn('남겨 둔 파일을 읽지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
      return null;
    }
  }

  /** 지워요(보냄·뺌·지움). 쓰는 중이던 것은 다 쓴 뒤 스스로 지워요. */
  drop(ids) {
    const dir = this.#dir();
    let changed = false;
    for (const raw of ids || []) {
      const id = String(raw);
      this.#writing.delete(id);
      this.#old.delete(id);
      if (!this.#rows.delete(id)) continue;
      changed = true;
      if (dir) try { rmSync(join(dir, `${id}.bin`), { force: true }); } catch { /* 다음에 켤 때 치움 */ }
    }
    if (changed) this.#note();
  }

  /** 화면이 가리키는 번호(ids)를 알려 주면, 켜기 전부터 있던 것 가운데 어디에도 없는 것(주인 없는 파일)을 지워요. 이번에 새로 둔 것은 그대로 둬요. sure: 주인을 다 아는지. 줄 서 있던 지시가 상했으면 지우지 않고 옆에 치워 둬요 */
  only(ids, sure = true) {
    const mine = new Set(ids.map(String));
    const loose = [...this.#old].filter((id) => !mine.has(id));
    this.#old.clear();
    if (!loose.length) return;
    if (sure) { this.drop(loose); return; }
    try {
      const [from, to] = [this.#dir(), join(asideDir(this.dir()), 'files')];
      mkdirSync(to, { recursive: true, mode: 0o700 });
      writeWhole(join(to, 'list.bin'), this.#sealed(loose.map((id) => this.#rows.get(id))));
      for (const id of loose) { renameSync(join(from, `${id}.bin`), join(to, `${id}.bin`)); this.#rows.delete(id); }
      trimAsides(this.dir(), this.max, this.now());
    } catch (e) { this.warn('남겨 둔 파일을 옮기지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(appLog)
    this.#note();
  }

  #sealed(rows) { return this.sealList(Buffer.from(JSON.stringify(rows), 'utf8')); }
  /** 목록을 써요. 남긴 것도 쓰는 중인 것도 없으면 폴더째 없애요(폴더가 없으면 비어 있는 것). */
  #save() {
    const dir = this.#dir();
    if (!dir || !this.#known) return;
    if (this.#rows.size || this.#writing.size) writeWhole(join(dir, 'list.bin'), this.#sealed(this.list())); else rmSync(dir, { recursive: true, force: true });
  }
  #note() { try { this.#save(); } catch (e) { this.warn('남겨 둔 파일 목록을 쓰지 못했어요', e); } } // hangul-ok: 이 Mac 의 기록(appLog)

  #reset() {
    this.#turn += 1;
    this.#known = false;
    this.#rows.clear();
    this.#writing.clear();
    this.#old.clear();
    this.#missed.clear();
  }
  /** 계정을 바꾸거나 로그인이 만료됨(기록 열쇠를 닫기 전에 부름): 남겨 두고 닫아요. */
  close() { this.#reset(); }
  /** 로그아웃(기록 열쇠를 닫기 전에 부름): 폴더째 지우고 닫아요. */
  clear() {
    const dir = this.#dir();
    this.#reset();
    this.#known = !!dir; // 같은 계정으로 이어 쓰면(내 자료 지우기) 비어 있는 데서 시작해요
    if (dir) try { rmSync(dir, { recursive: true, force: true }); } catch (e) { this.warn('남겨 둔 파일을 지우지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(appLog)
  }
}

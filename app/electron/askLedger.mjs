// 폰이 보낸 지시의 번호(askId) 가운데 이 Mac 이 받은 것을 기억해요. 답만 끊긴 지시를 폰이 다시 보내도 두 번 일하지 않게(remoteAi.mjs #once), Mac 을 다시 켠 뒤에도요.
//   · 번호와 받은 자리·때만 둬요(글도 파일 이름도 없음). 자리에 작업 이름이 들어가 이 계정의 기록 열쇠로 잠가 기록 폴더의 asks.bin 하나에 둬요. 잠글 수 없으면 메모리에만 둬요.
//   · 폰이 보내지 못한 글을 두는 동안(30일, mobile draftStore.js DRAFT_KEEP_MS) 새것부터 ASKS_MAX 개를 둬요.
// Electron 을 부르지 않습니다(폴더·잠그기·풀기를 받음). 시험: test/askLedger.test.mjs
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readKept } from './readKept.mjs';

export const ASKS_MAX = 500;
export const ASKS_KEEP_MS = 30 * 24 * 3600e3;

export class AskLedger {
  #at = null; // 지금 읽어 둔 폴더(계정이 바뀌면 다시 읽음)
  #rows = []; // [번호, 자리, 때], 오래된 것부터
  #unread = false; // 파일이 있는데 읽지 못함: 그동안 받은 것은 메모리에만 두고 덮지 않으며, 부를 때마다 다시 읽어 합쳐요

  /** dir(): 이 계정의 기록 폴더(없으면 ''), seal(bytes)·open(blob): 기록 열쇠로 잠그기·풀기, warn(글, 오류) */
  constructor({ dir, seal, open, now = Date.now, warn = () => {} }) {
    Object.assign(this, { dir, seal, unseal: open, now, warn });
  }

  #open() {
    const dir = this.dir(), again = this.#unread && dir === this.#at;
    if (dir === this.#at && !again) return dir;
    const late = again ? this.#rows : [];
    this.#at = dir;
    this.#rows = late;
    this.#unread = false;
    if (!dir) return dir;
    let raw;
    try { raw = readKept(join(dir, 'asks.bin')); } catch (e) {
      this.#unread = true;
      if (!again) this.warn('폰에서 받은 지시의 번호를 읽지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
      return dir;
    }
    if (raw) try {
      const rows = JSON.parse(Buffer.from(this.unseal(raw)).toString('utf8'));
      this.#rows = [...rows.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && x[2] > this.now() - ASKS_KEEP_MS), ...late];
    } catch (e) {
      this.warn('폰에서 받은 지시의 번호를 읽지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
    }
    if (late.length) this.#save(dir);
    return dir;
  }

  has(scope, id) { this.#open(); return this.#rows.some((x) => x[0] === id && x[1] === scope); }
  /** 이 자리에서 받은 지시의 번호들 */
  list(scope) { this.#open(); return this.#rows.filter((x) => x[1] === scope).map((x) => x[0]); }

  add(scope, id) {
    const dir = this.#open();
    if (this.has(scope, id)) return;
    this.#rows = [...this.#rows, [id, scope, this.now()]].slice(-ASKS_MAX);
    if (dir && !this.#unread) this.#save(dir);
  }

  #save(dir) {
    const file = join(dir, 'asks.bin');
    try {
      writeFileSync(`${file}.tmp`, this.seal(Buffer.from(JSON.stringify(this.#rows), 'utf8')), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (e) {
      this.warn('폰에서 받은 지시의 번호를 남기지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
    }
  }

  /** 이 계정의 자료를 지움(기록 폴더와 함께) */
  clear() {
    const dir = this.dir();
    if (dir) rmSync(join(dir, 'asks.bin'), { force: true });
    this.#rows = [];
  }
}

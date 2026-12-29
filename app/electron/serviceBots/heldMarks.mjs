// 잠근 파일(home.mjs 의 .memory-held.bin·.held-<봇>.bin·.files-held.bin)의 살아 있는 번호. 잠근 파일은 실행이 떠 두었다가 나중에 다시 놓을 수 있어요(열쇠는 맞으니 그대로 풀려요).
// 그래서 쓸 때마다 새 번호를 글 안에 넣고, 지금 받을 번호를 봇 폴더 밖(실행의 샌드박스가 쓸 수 없는 윗폴더)의 이 파일에 적어요. 되돌린 뒤에는 번호를 지워요.
//   { v: 1, bots: { <봇>: { m: 기억의 번호들, f: 지키는 파일의 번호들, r: 주인이 아직 답하지 않은 확인(memoryReview·memoryLost) } } }
// r 은 bot.json 에도 있어요. bot.json 은 실행이 고칠 수 있어, 둘 가운데 하나라도 있으면 확인이 남은 것으로 봐요(home.mjs #stateOf)
// 번호가 여럿이면 앞의 것이 새것: 새 번호를 먼저 적고 파일을 쓰고, 다 쓴 뒤에 옛 번호를 빼요. 어디서 꺼져도 디스크에 있는 진짜 파일의 번호는 늘 여기에 있어요.
// '' 는 번호를 쓰기 전 앱이 남긴 파일. 칸이 생긴 봇에서는 번호 없는 파일을 받지 않아요
import { randomBytes } from 'node:crypto';
import { existsSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { badName, forceDurable, freed, readBytes } from './botFiles.mjs';

export const MARKS = '.held-live.json';
const list = (v) => (Array.isArray(v) ? v.filter((n) => typeof n === 'string').slice(0, 8) : undefined);

export class HeldMarks {
  /** @param {string} base 봇 폴더들의 윗폴더(계정마다 하나) */
  constructor(base) { this.path = join(base, MARKS); this.ready = false; this.bots = new Map(); this.disk = ''; }

  /** 읽지 못하면 던져요(번호가 없는 것으로 보면 진짜 기억을 버려요) */
  #open() {
    const { path } = this;
    if (this.ready) {
      if (this.disk && !existsSync(path)) { this.disk = ''; for (const [id, b] of this.bots) this.bots.set(id, { ...b, r: undefined }); } // 이 계정의 자료를 지움
      return;
    }
    const bytes = freed(path, () => readBytes(path));
    const bots = new Map();
    if (bytes) {
      let v = null;
      try { v = JSON.parse(bytes.toString('utf8')).bots; } catch {}
      if (v && typeof v === 'object') for (const [id, b] of Object.entries(v)) bots.set(Number(id), { m: list(b?.m), f: list(b?.f), r: list(b?.r) });
      else renameSync(path, badName(path)); // 망가짐: 칸이 없는 봇으로 봐요
    }
    this.bots = bots;
    this.disk = bytes?.toString('utf8') ?? '';
    this.ready = true;
  }

  /** 받을 번호들(앞이 새것). undefined: 아직 번호를 쓰지 않은 봇 */
  of(id, kind) { this.#open(); return this.bots.get(id)?.[kind]; }

  static fresh() { return randomBytes(12).toString('hex'); }

  /** rows: [봇, 'm'|'f'|'r', 번호들]. 디스크에 적지 못하면 던져요(이 앱에는 loose 일 때만 바뀐 채로 남아, 다음에 적을 때 함께 적혀요) */
  put(rows, { loose = false } = {}) {
    this.#open();
    const was = this.bots;
    this.bots = new Map(was);
    for (const [id, kind, numbers] of rows) this.bots.set(id, { ...this.bots.get(id), [kind]: numbers });
    if (loose && !existsSync(dirname(this.path))) return; // 이 계정의 자료를 지웠으면 다시 만들지 않아요
    try { this.#save(); } catch (e) { if (loose) return; this.bots = was; throw e; }
  }

  drop(id) { this.#open(); if (this.bots.delete(id) && existsSync(this.path)) try { this.#save(); } catch {} }

  #save() {
    const text = JSON.stringify({ v: 1, bots: Object.fromEntries(this.bots) });
    if (text === this.disk && existsSync(this.path)) return;
    forceDurable(this.path, text);
    this.disk = text;
  }
}

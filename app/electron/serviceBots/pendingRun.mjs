// 끝나지 않은 실행이 어디까지 갔는지(요청마다 파일 하나, 봇 폴더의 pending/<요청 번호>). 앱이 꺼지거나 서버에 알리지 못해 같은 요청을 다시 받으면 여기부터 이어서,
// PR·메일·일정이 두 번 나가지 않게 해요. [다시 시도]는 실행 번호가 바뀌지만 요청 번호는 그대로라 요청마다 둬요.
//   { run: 이 일을 시작한 실행 번호(작업 폴더·브랜치 이름. 실패한 것을 새로 하면 그 번호로 바뀜),
//     did: 바깥에 쓴 일. 시작하기 전에 { at } 를 적고 끝나면 번호를 더해요: push { at, head, own?(함께 올라가는 봇이 만들지 않은 커밋 수), commits?, files? } · pr { at, url?, number? } · draft { at, draftId?, extId? } · send { at, done? } · note { at, extId? } · reply { at }
//     noCommit: 주인이 봇의 git commit 을 거절했고 그 뒤 허용하지 않음(앱도 커밋·push·PR 을 하지 않아요, runner.mjs #askNoting),
//     turn: 봇의 답과 작업 폴더(커밋·push·PR 이 남음), outcome: 끝난 결과(서버에 알릴 것이 남음), replied: 원본 답의 결과(sent·held·failed·unsure), 그 밖에 카드·기록을 이어 그릴 것(runner.mjs #save) }
// 봇의 답이 들어 있어 실행 요약과 같은 방법(core/sealed.mjs, 주인의 열쇠와 서명)으로 잠가요. 봇 폴더는 에이전트가 쓸 수 있으므로 서명이 맞지 않으면 쓰지 않아요.
// 서버가 끝(done)을 받으면 지워요. 실패한 것은 [다시 시도]할 수 있어 남겨요. 지운 봇의 것과 오래된 것은 연결될 때(tidyPending), 계정 자료를 지우면 봇 폴더와 함께 지워요.
// 있는데 읽지 못하면(unread) 바깥에 무엇을 썼는지 알 수 없어 새로 하지 않고 멈춰요(runner.mjs lost_track). 쓰지 못하는 것은 기록에만 남기고 실행은 계속해요.
import { closeSync, constants as C, fsyncSync, lstatSync, lutimesSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { look, readBytes, rooms, seat } from './botFiles.mjs';
import { openOwned, sealAtRest, sealOwned } from '../../core/sealed.mjs';

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const KEEP_MS = 9 * 864e5; // 서버는 끝난 요청을 7일 뒤 지우고([다시 시도]는 그때까지), 기다리는 요청은 하루 뒤 끝내요
const LONG = 8000;
/** 폴더를 한 번만 짚어요 → 그 폴더를 여는 길(파일 번호) | ''. 에이전트가 다른 곳을 가리키는 링크로 바꿔 둔 것이면 '' 이고, 짚은 뒤에 바꿔도 따라가지 않아요(정함 206) */
const folder = (path) => { try { const it = look(path); return it?.dir ? it.at : ''; } catch { return ''; } };
const shorter = (v) => (typeof v === 'string' ? v.slice(0, LONG) : Array.isArray(v) ? v.map(shorter) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorter(x)])) : v);

export class PendingRun {
  /** @param {{ dir:string, id:string, run:number, me:object|null, now?:() => number, warn?:(text:string, e:any) => void }} o dir: 봇 폴더 */
  constructor({ dir, id, run, me, now = Date.now, warn = () => {} }) {
    Object.assign(this, { me, now, warn, path: dir && me && ID_RE.test(String(id)) ? join(dir, 'pending', String(id)) : '', key: { key: `svcrun:pending-${id}`, rev: 1 } });
    this.unread = false;
    this.data = { run, did: {}, ...this.#read() };
  }

  #read(again = false) {
    if (!this.path) return {};
    let text;
    try {
      const bytes = readBytes(this.path);
      if (!bytes && lstatSync(this.path, { throwIfNoEntry: false })) throw new Error('not a file'); // FIFO 를 열면 앱이 멈춰요
      if (!bytes) return {};
      text = bytes.toString('utf8');
    } catch (e) { if (e?.code === 'ENOENT') return {}; if (!again) { rooms(dirname(dirname(this.path)), ['pending']); return this.#read(true); } this.unread = true; this.warn('이어서 할 실행의 기록을 열지 못했어요', e); return {}; } // hangul-ok: 이 Mac 의 기록(log)
    try {
      const { value, signed } = openOwned(text, this.me, this.key);
      if (this.me.signKey && !signed) throw new Error('unsigned');
      if (!value || typeof value !== 'object') throw new Error('value');
      return value;
    } catch (e) { this.unread = true; this.warn('이어서 할 실행의 기록을 읽지 못했어요', e); return {}; } // hangul-ok: 이 Mac 의 기록(log)
  }

  get did() { return this.data.did; }

  /** 기록이 든 폴더를 여는 길. 봇 폴더나 pending 이 링크로 바뀌었으면 '' */
  #folder() { const own = look(dirname(dirname(this.path))); const it = own?.dir && look(`${own.at}/pending`); return it?.dir ? it.at : ''; }

  /** 더해서 바로 디스크까지 써요(바깥에 쓰기 전에 적은 것이 남게) */
  put(patch) {
    Object.assign(this.data, patch);
    if (!this.path) return;
    try {
      const seal = this.me.signKey ? sealOwned : sealAtRest;
      let text;
      try { text = seal(this.data, this.me, this.key); } catch (e) { if (e?.code !== 'too_large') throw e; text = seal(shorter(this.data), this.me, this.key); }
      const dir = dirname(dirname(this.path));
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (!look(dir)?.dir) throw new Error('bot folder');
      if (lstatSync(dirname(this.path), { throwIfNoEntry: false })?.isDirectory() === false && this.unread && !patch.outcome) throw new Error('pending'); // 하던 일이 다른 것으로 바꿔 둠: 앞 시도를 모른다는 결과(lost_track)를 적을 때 seat 가 치우고 새 폴더에 적어요
      const path = seat(dir, `pending/${basename(this.path)}`); // 쓰는 사이 폴더를 다른 곳으로 바꿔도 따라가지 않아요(정함 206)
      const tmp = `${path}.tmp`;
      rmSync(tmp, { force: true });
      const fd = openSync(tmp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
      try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(tmp, path);
    } catch (e) { this.warn('실행이 어디까지 갔는지 적지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(log)
  }

  /** 바깥에 쓰기 전에 mark('pr'), 답을 받으면 mark('pr', { url, number }) */
  mark(what, more = {}) { this.put({ did: { ...this.did, [what]: { at: this.now(), ...this.did[what], ...more } } }); }

  /** 하고 있는 실행의 기록: 주인을 오래 기다려도 오래된 것으로 치우지 않게(tidyPending) */
  touch() { const at = this.now() / 1000; try { const dir = this.path && this.#folder(); if (dir) lutimesSync(`${dir}/${basename(this.path)}`, at, at); } catch { /* 아직 적은 것이 없음 */ } }

  drop() {
    if (!this.path) return;
    try { const dir = this.#folder(); if (dir) rmSync(`${dir}/${basename(this.path)}`, { force: true }); } catch (e) { this.warn('끝난 실행의 기록을 지우지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(log)
    this.path = '';
  }
}

/**
 * 쓸 일이 없어진 기록을 지워요(연결될 때, runner.mjs #sweep): 지운 봇의 것, 어느 계정이든 다시 받을 수 없게 오래된 것.
 * @param {string} base 이 계정의 봇 폴더들이 있는 곳(home.base()) · @param {number[]} bots 이 계정의 봇들
 */
export function tidyPending(base, bots, now = Date.now()) {
  const names = (dir) => { try { return dir ? readdirSync(dir) : []; } catch { return []; } };
  const top = dirname(base);
  for (const user of names(folder(top))) for (const bot of names(folder(join(top, user)))) {
    const own = folder(join(top, user, bot));
    const dir = own && folder(`${own}/pending`); // 목록·시각·지우기를 모두 이 번호로
    const gone = user === basename(base) && /^\d+$/.test(bot) && !bots.includes(Number(bot));
    for (const n of names(dir)) try { if (ID_RE.test(n.replace(/\.tmp$/, '')) && (gone || now - lstatSync(`${dir}/${n}`).mtimeMs > KEEP_MS)) unlinkSync(`${dir}/${n}`); } catch { /* 다음에 */ }
  }
}

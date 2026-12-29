// 이 Mac 의 대화 보관소: 방 서버가 보관하는 대화의 사본(캐시)입니다(docs/e2ee-design.md 0절).
// 방 서버는 잠긴 글과 첨부를 방이 삭제될 때까지 갖고 있습니다. 이 보관소는 푼 내용을 이 Mac 에 두어 빨리 보여 주고, 연결이 없을 때도 보여 주며,
// 찾기와 북마크가 내용을 읽는 곳입니다. 여기에 없어도 서버에 본문이 있으면 서버 것을 풀어 보여 주고 여기에 넣습니다.
// 서버에 본문이 없는 옛 글(서버가 대화를 보관하기 전에 내용이 지워진 글)은 여기에 받아 둔 것이 있을 때만 보입니다
// (없으면 내용 계층이 locked: 'gone' 을 붙이고 화면에 그리지 않음).
// Electron 을 쓰지 않는 순수 모듈입니다(safeStorage 는 생성자로 받음).
//
// 보관
//   · 계정·서버마다 따로 둡니다: <앱 데이터 폴더>/chats/<서버 주소의 해시>/<사용자 번호>/
//   · key.bin    보관소 열쇠(32바이트)를 safeStorage(macOS 키체인의 열쇠)로 잠근 것
//   · chats.log  글의 내용을 차례로 이어 쓰는 기록. 한 번에 쓰는 묶음마다 보관소 열쇠로 잠급니다(AES-256-GCM).
//                묶음의 순서 번호와 사용자 번호를 함께 묶어(AAD) 순서를 바꾸거나 다른 계정의 파일을 끼워 넣으면 풀리지 않습니다.
//   · files/<파일 번호>.bin  첨부의 잠긴 내용(서버에 올라갔던 그대로). 푸는 열쇠는 그 첨부가 붙은 글의 내용 안에 있습니다.
//   · 방 열쇠와는 따로입니다. 방 열쇠가 바뀌거나 비밀번호를 재설정해도 이 Mac 에 받아 둔 대화는 그대로 읽습니다.
//   · 로그아웃해도 지우지 않습니다(다시 로그인하면 이어서 봄). "이 Mac 에서 내 자료 지우기"를 할 때 지웁니다.
//   · safeStorage 를 쓸 수 없으면 디스크에 아무것도 남기지 않고 메모리에만 둡니다(그 실행 동안 받은 글만 가짐).
//   · chats.lock 이 보관소를 쓰는 프로세스를 적어 둡니다. 다른 앱(같은 데이터 폴더로 두 번 켠 ohabout)이 이미 쓰고 있으면 이 보관소는 메모리에만 둡니다
//     (두 앱이 같은 기록에 따로 센 묶음 번호로 이어 쓰면 그 뒤의 묶음이 모두 풀리지 않게 됩니다). 메모리에만 두는 동안에도 글은 서버에서 받아 보여 줍니다.
//   · 디스크에 쓰다 실패하면(디스크 가득 등) 메모리에만 두고 retryMs 마다 다시 써 봅니다. 그동안은 onState 로 알립니다(화면 위 알림 줄).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import * as e2ee from './e2ee.mjs';
import { safeBox } from './keyStore.mjs';
import { readKept } from './readKept.mjs';
import { writeWhole } from './aside.mjs';

const MAGIC = Buffer.from('HDLCHAT1'); // 파일 머리(형식 1)
const KIND = 'local.chats'; // 묶음을 잠글 때 함께 묶는 이름
const FRAME_OPS = 500; // 한 묶음에 넣는 변경 수
const FRAME_MAX = 64 * 1024 * 1024; // 한 묶음의 크기 상한(깨진 길이 값을 믿지 않게)
const FILE_ID = /^[\w-]{1,80}$/;

// 보관소 잠금: 이 프로세스가 쥔 잠금 파일(같은 프로세스 안의 두 번째 보관소도 막음)과, 프로세스 시작 시각(번호가 다른 프로그램에 다시 쓰였는지 가림)
const heldLocks = new Set();
const startedOf = (pid) => {
  try {
    return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
  } catch {
    return '';
  }
};
let myStart = null;
const ownStart = () => (myStart ??= startedOf(process.pid));

/** 보관소 폴더의 잠금을 쥡니다. 다른 프로세스(또는 이 프로세스의 다른 보관소)가 쥐고 있으면 false. 주인이 끝난 잠금은 가져옵니다. */
export function takeLock(file) {
  if (heldLocks.has(file)) return false;
  const mine = `${process.pid} ${ownStart()}`;
  for (let i = 0; i < 2; i += 1) {
    try {
      const fd = openSync(file, 'wx', 0o600);
      try { writeSync(fd, mine); } finally { closeSync(fd); }
      heldLocks.add(file);
      return true;
    } catch (e) {
      if (e?.code !== 'EEXIST') return true; // 잠금 파일을 만들 수 없는 곳: 잠금 없이 이어 갑니다(쓰기 자체가 실패하면 그때 알림)
    }
    let pid = 0;
    let started = '';
    try { [pid, started] = (/^(\d+) (.*)$/s.exec(readFileSync(file, 'utf8').trim()) || []).slice(1); pid = Number(pid); } catch {}
    const alive = Number.isInteger(pid) && pid > 0 && pid !== process.pid && (() => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } })();
    // 살아 있는 프로세스면 시작 시각까지 같을 때(번호가 다른 프로그램에 다시 쓰이지 않음)만 주인으로 봅니다. 시각을 읽지 못하면 주인으로 봅니다.
    if (alive) {
      const now = started ? startedOf(pid) : '';
      if (!started || !now || now === started) return false;
    }
    try { rmSync(file, { force: true }); } catch {} // 주인이 끝났거나(강제 종료) 번호가 다른 프로그램에 쓰인 잠금
  }
  return false;
}
export function dropLock(file) {
  if (!heldLocks.delete(file)) return;
  try { rmSync(file, { force: true }); } catch {}
}

export class ChatStore {
  /**
   * @param {object} o
   * @param {string} o.dir 보관소를 둘 폴더(앱 데이터 폴더의 chats)
   * @param {object} o.safeStorage Electron 의 safeStorage(시험에서는 같은 모양의 가짜)
   * @param {number} [o.flushMs] 바뀐 것을 디스크에 쓰기까지 모으는 시간
   */
  constructor({ dir, safeStorage, flushMs = 1000, retryMs = 30e3, onState = null }) {
    this.dir = dir;
    this.box = safeBox(safeStorage);
    this.flushMs = flushMs;
    this.retryMs = retryMs;
    this.onState = onState; // 디스크에 쓰지 못하게 됐을 때·다시 쓰게 됐을 때 { persistent, problem, code }
    this.turn = 0;
    this.scope = null; // { userId, dir }
    this.ready = Promise.resolve();
    this.#clear();
  }

  #clear() {
    this.rooms = new Map(); // 방 번호 → Map(글 번호 → 내용 덩어리)
    this.count = 0;
    this.pending = [];
    this.key = null;
    this.fd = null;
    this.frames = 0;
    this.timer = null;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.problem = ''; // 메모리에만 두는 까닭: write(디스크에 쓰지 못함) · locked(다른 앱이 쓰는 중) · key(열쇠 파일이 풀리지 않음) · read(기록 파일이 있는데 읽지 못함)
    this.problemCode = '';
  }

  /** 디스크에 남기고 있는지(메모리에만 두는 중이면 false). */
  get persistent() {
    return this.fd !== null;
  }

  /** 지금 상태(화면 알림 줄에 씀). */
  get state() {
    return { persistent: this.persistent, problem: this.problem, code: this.problemCode };
  }

  #emit() {
    try { this.onState?.(this.state); } catch {}
  }

  static scopeDir(dir, serverUrl, userId) {
    return join(dir, createHash('sha256').update(String(serverUrl || '')).digest('hex').slice(0, 16), String(userId));
  }

  /** 로그인한 직후: 이 서버·계정의 보관소를 엽니다. 읽기가 끝나면 풀리는 약속을 돌려줍니다(그 전에 넣은 것은 읽은 뒤에 반영). */
  open(serverUrl, userId) {
    this.close();
    const turn = this.turn;
    if (!Number.isSafeInteger(userId) || userId <= 0) return this.ready;
    this.scope = { userId, dir: ChatStore.scopeDir(this.dir, serverUrl, userId) };
    const early = (this.early = []);
    this.ready = (async () => {
      try {
        await this.#load(turn);
      } catch (e) {
        // 읽은 뒤 다시 쓰다 실패함(디스크 가득·권한): 메모리에만 두고 조금 뒤에 다시 써 봅니다. 열쇠도 얻지 못했으면 이번 실행은 메모리에만 둡니다.
        if (turn === this.turn) {
          if (this.key) this.#writeFailed(e);
          else { this.problemCode = String(e?.code || ''); this.#memoryOnly('write'); }
        }
      }
      if (turn !== this.turn) return;
      this.early = null;
      for (const op of early) this.#do(op);
    })();
    return this.ready;
  }

  /** 로그아웃·앱 종료: 남은 변경을 쓰고 메모리에서 지웁니다. 디스크의 보관소는 그대로 둡니다. */
  close() {
    this.turn += 1;
    this.flush();
    clearTimeout(this.timer);
    if (this.fd !== null) { try { closeSync(this.fd); } catch {} }
    this.key?.fill(0);
    const hadProblem = !!this.problem;
    if (this.scope) dropLock(join(this.scope.dir, 'chats.lock'));
    this.scope = null;
    this.early = null;
    this.#clear();
    if (hadProblem) this.#emit();
  }

  /** "이 Mac 에서 내 자료 지우기": 이 계정(serverUrl·userId 를 주면 그 계정)의 보관소를 디스크에서도 지웁니다. */
  wipe(serverUrl = null, userId = null) {
    const dir = serverUrl !== null && userId ? ChatStore.scopeDir(this.dir, serverUrl, userId) : this.scope?.dir;
    if (dir && dir === this.scope?.dir) {
      this.pending = [];
      this.close();
    }
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  }

  /** 이 Mac 의 모든 계정 보관소를 지웁니다. */
  wipeAll() {
    this.pending = [];
    this.close();
    try { rmSync(this.dir, { recursive: true, force: true }); } catch {}
  }

  #memoryOnly(problem = '') {
    if (this.fd !== null) { try { closeSync(this.fd); } catch {} }
    this.fd = null;
    this.key?.fill(0);
    this.key = null;
    this.pending = [];
    if (problem && problem !== this.problem) {
      this.problem = problem;
      this.#emit();
    }
  }

  // 디스크에 쓰다 실패함: 열쇠는 쥔 채 메모리에만 두고, 조금 뒤에 지금 상태를 통째로 다시 써 봅니다(성공하면 디스크로 돌아감).
  #writeFailed(e) {
    if (this.fd !== null) { try { closeSync(this.fd); } catch {} }
    this.fd = null;
    this.pending = [];
    const first = this.problem !== 'write';
    this.problem = 'write';
    this.problemCode = String(e?.code || '');
    if (first) this.#emit();
    this.#scheduleRetry();
  }

  #scheduleRetry() {
    clearTimeout(this.retryTimer);
    if (!this.retryMs || !this.scope || !this.key) return;
    const turn = this.turn;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (turn !== this.turn || this.problem !== 'write' || !this.scope || !this.key) return;
      try {
        this.#rewrite(join(this.scope.dir, 'chats.log'));
        this.problem = '';
        this.problemCode = '';
        this.#emit();
      } catch (e) {
        this.problemCode = String(e?.code || this.problemCode);
        this.#scheduleRetry();
      }
    }, this.retryMs);
    this.retryTimer.unref?.();
  }

  #about(frame) {
    return { roomId: this.scope.userId, kind: KIND, keyVersion: frame };
  }

  async #load(turn) {
    const { dir } = this.scope;
    const keyFile = join(dir, 'key.bin');
    const logFile = join(dir, 'chats.log');
    if (!(await this.box.available())) {
      if (turn === this.turn) this.#memoryOnly();
      return;
    }
    if (turn !== this.turn) return;
    mkdirSync(join(dir, 'files'), { recursive: true, mode: 0o700 });
    // 같은 보관소를 다른 앱이 쓰고 있으면 읽기만 하고 아무것도 쓰지 않습니다(그 뒤로는 메모리에만 둠).
    // 그 앱이 이어 쓰는 기록을 이 앱이 다시 쓰거나 이어 쓰면 두 앱이 따로 센 묶음 번호가 겹쳐 그 뒤의 글이 모두 풀리지 않게 됩니다.
    const locked = !takeLock(join(dir, 'chats.lock'));
    // 보관소 열쇠: 저장해 둔 것을 풉니다. 열쇠 파일이 없을 때만 새로 만듭니다.
    // 열쇠 파일이 있는데 풀리지 않으면(키체인 문제 등) 보관소를 덮어쓰지 않고, 이번 실행은 메모리에만 둡니다(대화를 잃지 않게).
    let key = null;
    if (existsSync(keyFile)) {
      try {
        const saved = JSON.parse(await this.box.open(readFileSync(keyFile)));
        const k = Buffer.from(String(saved.key || ''), 'base64url');
        if (saved.v === 1 && k.length === 32) key = k;
      } catch {}
      if (turn !== this.turn) return;
      if (!key) {
        this.#memoryOnly('key');
        return;
      }
    } else if (locked) {
      this.#memoryOnly('locked');
      return;
    } else {
      key = e2ee.newKey();
      const sealed = await this.box.seal(JSON.stringify({ v: 1, key: key.toString('base64url') }));
      if (turn !== this.turn) return;
      writeWhole(keyFile, sealed);
    }
    // 기록 읽기: 묶음을 차례로 풀어 반영합니다. 풀리지 않는 묶음을 만나면 거기서 멈춥니다(끝이 잘린 기록).
    let raw = null;
    try { raw = readKept(logFile); } catch (e) {
      // 있는데 읽지 못함(디스크 오류 등): 새로 쓰면 보관한 대화를 모두 잃어요. 덮어쓰지 않고, 이번 실행은 메모리에만 둡니다.
      key.fill(0);
      this.problemCode = String(e?.code || '');
      this.#memoryOnly('read');
      return;
    }
    let frames = 0;
    let ops = 0;
    let at = MAGIC.length;
    let damaged = false; // 가운데 묶음이 풀리지 않음
    const whole = !raw || (raw.length >= MAGIC.length && raw.subarray(0, MAGIC.length).equals(MAGIC));
    if (raw && whole) {
      while (at + 4 <= raw.length) {
        const len = raw.readUInt32BE(at);
        if (len > FRAME_MAX || at + 4 + len > raw.length) break;
        // 묶음마다 순서 번호를 함께 묶어 잠갔으므로, 풀리지 않는 묶음이 있어도 길이가 멀쩡하면 건너뛰고 그 뒤 묶음을 제 번호로 풀 수 있습니다.
        let list = null;
        try { list = JSON.parse(e2ee.decryptBytes(key, raw.subarray(at + 4, at + 4 + len), this.#about(frames + 1)).toString('utf8')); } catch { damaged = true; }
        if (Array.isArray(list)) {
          for (const op of list) this.#apply(op);
          ops += list.length;
        }
        frames += 1;
        at += 4 + len;
      }
    }
    if (turn !== this.turn) return;
    if (locked) {
      // 다른 앱이 쓰는 중: 읽은 것만 두고, 끝이 덜 쓰인 묶음이 있어도 깨진 것으로 보지 않습니다(그 앱이 쓰는 중일 수 있음).
      key.fill(0);
      this.#memoryOnly('locked');
      return;
    }
    this.key = key;
    // 기록이 깨졌으면(머리가 다름, 가운데 묶음이 풀리지 않음, 끝이 잘림) 새로 쓰기 전에 깨진 파일을 옆에 남겨 둡니다(나중에 살펴볼 수 있게, 세 개까지).
    if (raw && (!whole || damaged || at !== raw.length)) this.#keepBroken(dir, logFile);
    // 끝이 잘렸거나, 지움·고침이 쌓여 훨씬 길어졌으면 지금 상태만 담아 새로 씁니다.
    if (!raw || !whole || damaged || at !== raw.length || ops > this.count * 2 + 2000) this.#rewrite(logFile);
    else {
      this.fd = openSync(logFile, 'a', 0o600);
      this.frames = frames;
    }
  }

  #keepBroken(dir, logFile) {
    try {
      copyFileSync(logFile, `${logFile}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      const old = readdirSync(dir).filter((n) => n.startsWith('chats.log.broken-')).sort();
      for (const n of old.slice(0, Math.max(0, old.length - 3))) rmSync(join(dir, n), { force: true });
    } catch { /* 남기지 못해도 이어 갑니다 */ }
  }

  #rewrite(logFile) {
    const tmp = `${logFile}.tmp`;
    const fd = openSync(tmp, 'w', 0o600);
    let frames = 0;
    try {
      writeSync(fd, MAGIC);
      let part = [];
      for (const [roomId, list] of this.rooms) {
        for (const [id, c] of list) {
          part.push(['p', roomId, id, c]);
          if (part.length >= FRAME_OPS) {
            writeSync(fd, this.#frame(part, (frames += 1)));
            part = [];
          }
        }
      }
      if (part.length) writeSync(fd, this.#frame(part, (frames += 1)));
    } catch (e) {
      closeSync(fd);
      rmSync(tmp, { force: true });
      throw e;
    }
    try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, logFile);
    this.fd = openSync(logFile, 'a', 0o600);
    this.frames = frames;
  }

  #frame(ops, frame) {
    const blob = e2ee.encryptBytes(this.key, Buffer.from(JSON.stringify(ops), 'utf8'), this.#about(frame));
    const head = Buffer.alloc(4);
    head.writeUInt32BE(blob.length);
    return Buffer.concat([head, blob]);
  }

  /**
   * 아직 쓰지 않은 변경을 디스크에 씁니다(fsync 까지). 쓰지 못하면 그 뒤로는 메모리에만 둡니다.
   * 이 뒤에 persistent 가 true 면 지금까지 넣은 글은 디스크에 있습니다. 앱은 그것을 확인한 뒤에만 서버에 "받았다"고 알립니다
   * (서버는 모두가 받은 글의 내용을 바로 지우므로, 디스크에 쓰기 전에 알리면 그 글을 잃을 수 있습니다).
   */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.fd === null) return;
    try {
      if (!this.pending.length) return;
      while (this.pending.length) writeSync(this.fd, this.#frame(this.pending.splice(0, FRAME_OPS), (this.frames += 1)));
      fsyncSync(this.fd);
    } catch (e) {
      // 반쯤 쓴 묶음이 끝에 남을 수 있습니다. 다시 쓸 때는 지금 상태를 새 파일에 통째로 쓰므로(#rewrite) 그 묶음은 버려집니다.
      this.#writeFailed(e);
    }
  }

  #do(op) {
    if (!this.scope) return;
    if (this.early) {
      this.early.push(op);
      return;
    }
    this.#apply(op);
    if (this.fd === null) return;
    this.pending.push(op);
    if (this.pending.length >= FRAME_OPS) this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.flushMs);
      this.timer.unref?.();
    }
  }

  // 기록에 적는 변경: p 글 내용 넣기·바꾸기, d 글 내용 지우기
  #apply(op) {
    if (!Array.isArray(op)) return;
    const [type, roomId, id, content] = op;
    if (!Number.isSafeInteger(roomId) || !Number.isSafeInteger(id)) return;
    if (type === 'p') {
      if (!content || typeof content !== 'object' || Array.isArray(content)) return;
      const list = this.rooms.get(roomId) || this.rooms.set(roomId, new Map()).get(roomId);
      if (!list.has(id)) this.count += 1;
      list.set(id, content);
    } else if (type === 'd') {
      if (this.rooms.get(roomId)?.delete(id)) this.count -= 1;
    }
  }

  // ---------- 글 내용

  /** 이 글의 내용 덩어리(잠긴 글을 풀어 얻은 것). 없으면 null. */
  get(roomId, id) {
    return this.rooms.get(roomId)?.get(id) || null;
  }

  /**
   * 푼 글의 내용을 넣습니다. 이미 받아 둔 글은 같은 글 식별자(mid)일 때만, 고친 횟수(rev)가 같거나 높을 때만 바꿉니다.
   * 다른 글 식별자가 같은 글 번호로 오면(서버가 다른 글의 잠긴 값을 그 자리에 넣음) 덮지 않고 false 를 돌려줍니다.
   * 고친 횟수가 더 낮은 것(서버에 남은 옛 내용)은 넣지 않지만 같은 글이므로 true 입니다.
   */
  put(roomId, id, content) {
    if (!this.scope || !Number.isSafeInteger(roomId) || !Number.isSafeInteger(id) || id <= 0 || !content || typeof content !== 'object') return false;
    const had = this.get(roomId, id);
    if (had && typeof had.mid === 'string' && had.mid !== content.mid) return false;
    if (had && (Number(had.rev) || 0) > (Number(content.rev) || 0)) return true;
    if (had && JSON.stringify(had) === JSON.stringify(content)) return true;
    this.#do(['p', roomId, id, content]);
    return true;
  }

  /** 지운 글(글쓴이 본인이 지운 것이 확인된 것): 내용과 그 글에 붙은 첨부를 이 Mac 에서도 지웁니다. */
  remove(roomId, id) {
    const had = this.get(roomId, id);
    if (!had) return;
    for (const f of Array.isArray(had.files) ? had.files : []) this.removeFile(f?.id);
    this.#do(['d', roomId, id]);
  }

  /** 1:1 대화 나가기: 이 방의 upTo 번호까지의 글과 그 첨부를 이 Mac 에서 지웁니다(그 뒤의 글은 그대로). 지운 글 수를 돌려줍니다. */
  /** 내용을 받아 둔 방의 번호들 */
  roomIds() {
    return [...this.rooms].filter(([, list]) => list.size > 0).map(([id]) => id);
  }

  *cachedMessages() {
    for (const [roomId, list] of this.rooms) {
      for (const [id, content] of list) yield { roomId, id, content };
    }
  }

  /** 계정 삭제를 확인한 뒤 제거된 글이 담긴 이전 로그 묶음까지 교체합니다. */
  compactDeletedMessages() {
    if (!this.scope || !this.key || this.fd === null) return;
    try {
      closeSync(this.fd);
      this.fd = null;
      this.#rewrite(join(this.scope.dir, 'chats.log'));
    } catch (error) {
      this.#writeFailed(error);
    }
  }

  clearRoom(roomId, upTo) {
    const list = this.rooms.get(roomId);
    if (!list || !Number.isSafeInteger(upTo)) return 0;
    const ids = [...list.keys()].filter((id) => id <= upTo);
    for (const id of ids) this.remove(roomId, id);
    return ids.length;
  }

  // ---------- 첨부(잠긴 내용 그대로)

  #filePath(fileId) {
    const id = String(fileId ?? '');
    if (!this.scope || this.fd === null || !FILE_ID.test(id)) return null;
    return join(this.scope.dir, 'files', `${id}.bin`);
  }

  hasFile(fileId) {
    const p = this.#filePath(fileId);
    return !!p && existsSync(p);
  }

  readFile(fileId) {
    const p = this.#filePath(fileId);
    if (!p) return null;
    try { return readFileSync(p); } catch { return null; }
  }

  writeFile(fileId, bytes) {
    const p = this.#filePath(fileId);
    if (!p) return false;
    try {
      const fd = openSync(`${p}.tmp`, 'w', 0o600);
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(`${p}.tmp`, p);
      return true;
    } catch {
      return false;
    }
  }

  removeFile(fileId) {
    const p = this.#filePath(fileId);
    if (p) { try { rmSync(p, { force: true }); } catch {} }
  }
}

// 줄 서 있던 내 지시(채널 작업 공간·에이전트 작업)를 앱이 꺼져도 잃지 않게 남기는 보관(D-18).
// 앞의 일이 끝나기를 기다리는 지시는 시작할 때에야 기록에 남아, 그 전에 앱이 꺼지면 글까지 사라졌어요.
// 다시 켜면 화면이 그 작업 입력칸의 쓰던 글로 돌려놓아요(App.jsx). 시간이 지난 지시가 뜻밖에 일하지 않게 저절로 시작하지는 않아요.
//   · 내가 쓴 지시(chat)와 ! 명령(shell)만 남겨요. 앱이 스스로 시작한 차례(예약 작업·작업 공간 첫 요청·읽지 않은 메시지 요약)는 넣지 않아요.
//   · 지시도 대화 내용이라 이 계정의 기록 열쇠로 잠가 기록 폴더의 queue.bin 하나에 둬요(privateLog.sealLocal). 잠글 수 없으면 디스크에 쓰지 않아요.
//   · 질문 카드에 적은 비밀 값을 가린 답(item.real)은 값도 글도 남기지 않고 질문(ask)만 남겨요. 입력칸으로 돌려놓으면 잠그지 않는 쓰던 글과 기록에 값이 남아서, 다시 켜면 질문 카드로 다시 물어요(orchestrator.mjs askAgain).
//   · 붙인 파일은 fileKeep.mjs 에 있고 여기에는 번호만 적어요. 돌려놓을 때 입력칸에 파일째 돌아와요. 시작하면 지워요.
//   · 상해서 읽을 수 없으면 덮지 않고 옆에 치워 두고(aside.mjs), 이번에만 못 읽은 것이면 이번 실행 동안 손대지 않아요(ready).
//   · 로그아웃하면 지우고(clear), 계정을 바꾸거나 로그인이 만료되면 남겨 두었다가(close) 그 계정으로 돌아오면 돌려줘요.
// Electron 을 부르지 않습니다(폴더·잠그기·풀기를 받음). 시험: test/queueKeep.test.mjs
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { asideDir, writeWhole } from './aside.mjs';

export const KEEP_WAIT_MS = 200; // 바로 시작하는 지시(대부분)는 쓰지 않고, 정말 기다리는 것만 써요
const KINDS = ['chat', 'shell'];

export class QueueKeep {
  #left = []; // 시작하지 못하고 끝난 지시: 화면이 입력칸에 옮기면(done) 지움
  #live = new Map(); // 요청 번호 → { scope, item, at } 지금 줄 서 있는 지시
  #held = false; // 끄는 중: 지금 줄을 #left 로 굳혔고, 멈추며 빠지는 것은 따라 지우지 않음
  #saved = ''; // 마지막으로 쓴 내용(같으면 다시 쓰지 않음)
  #timer = null;
  #known = false; // 남긴 지시를 읽었는지(없는 것도 앎). 모르면 쓰지도 지우지도 않아요
  #asked = new Set(); // 지금 카드로 다시 묻는 답(asks·reask): 답하거나 닫을 때까지 #left 에 남김
  #lost = false; // 상한 것을 옆에 치워 둠: 그 지시의 파일 번호를 알 수 없음

  /**
   * dir(): 이 계정의 기록 폴더(없으면 ''), seal(bytes)·open(blob): 기록 열쇠로 잠그기·풀기, warn(글, 오류)
   * keepFiles(범위, 지시): 정말 기다리게 된 지시의 붙인 파일을 남김, dropFiles(번호들): 시작했거나 버린 지시의 파일을 지움
   */
  constructor({ dir, seal, open, keepFiles = () => {}, dropFiles = () => {}, now = Date.now, warn = () => {} }) {
    Object.assign(this, { dir, seal, unseal: open, keepFiles, dropFiles, now, warn });
  }

  #file() { const dir = this.#known ? this.dir() : ''; return dir ? join(dir, 'queue.bin') : ''; }
  get ready() { return this.#known; }
  get lost() { return this.#lost; }

  /** 로그인해 기록 열쇠가 열린 뒤: 지난번에 시작하지 못한 지시를 읽어요. */
  load() {
    this.#reset();
    const dir = this.dir();
    if (!dir) return;
    const missed = (e) => this.warn('줄 서 있던 지시를 읽지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
    const file = join(dir, 'queue.bin');
    let raw;
    try { raw = readFileSync(file); } catch (e) { if (e?.code === 'ENOENT') this.#known = true; else missed(e); return; }
    try {
      const text = Buffer.from(this.unseal(raw)).toString('utf8');
      const rows = JSON.parse(text);
      this.#left = rows.filter((x) => x && (typeof x.text === 'string' || Array.isArray(x.ask)) && (Number.isSafeInteger(x.scope) || typeof x.scope === 'string'))
        .map((x) => ({ ...x, files: Array.isArray(x.files) ? x.files : [] })); // 파일을 남기지 않던 판은 개수만 적었어요
      this.#saved = text;
    } catch (e) {
      missed(e);
      try { renameSync(file, join(asideDir(dir), 'queue.bin')); this.#lost = true; } catch { return; }
    }
    this.#known = true;
  }

  /** 줄에 선 지시를 적어 둬요. */
  add(scope, item) {
    if (!KINDS.includes(item.kind) || item.auto) return;
    this.#live.set(item.id, { scope, item, at: this.now() });
    if (!this.#held) return this.touch();
    this.#freeze(); // 끄는 사이에 들어온 지시도 시작하지 못해요
    this.flush(); // 곧 꺼지니 기다리지 않아요
  }

  /** 시작했어요(기록에 남았거나 플랫폼이 받음). */
  remove(id) {
    const row = this.#held ? null : this.#live.get(id);
    if (!row) return;
    this.#live.delete(id);
    this.#dropFiles(row.item);
    this.touch();
  }
  /** 끼워 넣은 지시를 에이전트가 읽었어요: 끄는 중에 이미 굳혔어도 돌려놓지 않아요. */
  read(id) {
    const live = this.#live.get(id);
    const row = live || this.#left.find((x) => x.id === id);
    if (!row) return;
    this.#live.delete(id);
    if (live) this.#dropFiles(live.item); // 붙인 파일의 보관 사본: 에이전트가 원래 첨부 폴더에서 읽으니 더 두지 않아요
    this.#left = this.#left.filter((x) => x.id !== id);
    this.touch();
  }
  /** 끼워 넣은 채 앱이 꺼진 지시와 그때 기록에 남긴 줄 → [{ scope, row }] */
  steered() { return this.#left.filter((x) => x.steered).map(({ scope, steered }) => ({ scope, row: steered })); }
  /** 줄에서 나왔지만 시작하지 않기로 했어요: 입력칸으로 돌려놓을 지시로 옮겨요. shelve: 보관하는 작업의 가린 답은 꺼낼 때(wake)까지 묻지 않아요. → 옮겼는지 */
  giveBack(id, shelve = false) {
    if (this.#held || !this.#live.has(id)) return false;
    this.flush(); // 붙인 파일을 남김
    this.#left.push(...this.#rows().filter((x) => x.id === id).map((x) => (shelve && x.ask ? { ...x, shelved: true } : x)));
    this.#live.delete(id);
    this.flush();
    return true;
  }
  /** 취소한 가린 답: 값은 버리고 질문만 남겨요. 부른 쪽이 바로 카드로 다시 물어요 */
  reask(id) { if (this.giveBack(id)) this.#asked.add(id); }
  /** 보관을 해제했거나 보관하지 못함: 그 작업(which(범위))의 미뤄 둔 질문을 다시 물을 수 있어요. → 있었는지 */
  wake(which) {
    const mine = this.#left.filter((x) => x.shelved && which(x.scope));
    for (const x of mine) delete x.shelved;
    if (mine.length) this.flush();
    return mine.length > 0;
  }
  #dropFiles(item) { if (item.kept?.length) this.dropFiles(item.kept.map((f) => f.id)); }
  /** 아직 시작하지 않은 지시인지(끄는 중에 굳힌 것 포함) */
  waits(id) { return this.#live.has(id) || this.returns(id); }
  /** 입력칸에 돌려놓을 지시와 줄 서 있는 지시의 파일 번호(주인 없는 파일로 보고 치우지 않게) */
  fileIds() { return this.#rows().flatMap((x) => x.files); }

  /** 줄이 바뀌었어요(취소·바로 끼워 넣기 포함). 이미 디스크에 있던 것이 바뀌면 바로 써요(앱이 곧 꺼져도 끝난 지시가 돌아오지 않게). */
  touch() {
    if (this.#saved) { this.flush(); return; }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), KEEP_WAIT_MS);
    this.#timer.unref?.();
  }

  #waiting() { return [...this.#live.values()].filter((x) => !x.item.cancelled); }
  #rows() {
    return [...this.#left, ...this.#waiting().map(({ scope, item, at }) => ({
      id: item.id, scope, kind: item.kind, ...(item.real ? { ask: item.ask?.questions || [] } : { text: item.text }), files: (item.kept || []).map((f) => f.id), ...(item.quoteList?.length ? { quotes: item.quoteList } : {}), ...(item.steered ? { steered: item.steered } : {}), at,
    }))];
  }

  /** 앱을 끄면 입력칸에 남길 지시(그 범위). 남길 수 없는 Mac 이면 0 → { n } */
  count(scope) {
    const mine = this.#file() ? this.#waiting().filter((x) => x.scope === scope) : [];
    return { n: mine.length };
  }

  flush() {
    clearTimeout(this.#timer);
    const file = this.#file();
    if (!file) return;
    for (const { scope, item } of this.#waiting()) if (item.kept?.length && !item.keptAsked) { item.keptAsked = true; this.keepFiles(scope, item); }
    const rows = this.#rows();
    const text = rows.length ? JSON.stringify(rows) : '';
    if (text === this.#saved) return;
    try {
      if (!text) rmSync(file, { force: true });
      else writeWhole(file, this.seal(Buffer.from(text, 'utf8')));
      this.#saved = text;
    } catch (e) {
      this.warn('줄 서 있던 지시를 남기지 못했어요', e); // hangul-ok: 이 Mac 의 기록(appLog)
    }
  }

  #freeze() { this.#left = this.#rows(); this.#live.clear(); }

  /** 끄기로 했어요(일을 멈추기 전에 부름): 지금 줄을 굳히고 바로 써요. */
  hold() {
    if (this.#held) return;
    this.#held = true;
    this.#freeze();
    this.flush();
  }

  /** 끄기를 그만뒀어요(업데이트 실패 등): 멈춘 줄은 이미 버려졌으니, 돌려놓을 지시가 있으면 true */
  release() {
    if (!this.#held) return false;
    this.#held = false;
    return this.#left.length > 0;
  }

  /** 입력칸으로 돌려놓기로 한 지시인지(줄에 남아 있으면 빼야 해요. 두 번 일하지 않게, orchestrator.mjs resumeAfterQuit) */
  returns(id) { return this.#left.some((x) => x.id === id); }
  /** 입력칸에 돌려놓을 지시(보낸 차례대로). 끄는 중에는 주지 않아요. */
  take() { return this.#held ? [] : this.#left.filter((x) => !x.ask).sort((a, b) => (a.at || 0) - (b.at || 0)).map((x) => ({ ...x })); }
  /** 다시 물을 질문(보내지 못한 가린 답) → [{ id, scope, ask }]. 카드가 떠 있는 동안은 또 주지 않고, 답하거나 닫으면 asked 로 지워요. */
  asks() {
    const rows = this.#held ? [] : this.#left.filter((x) => x.ask && !x.shelved && !this.#asked.has(x.id));
    for (const x of rows) this.#asked.add(x.id);
    return rows.map(({ id, scope, ask }) => ({ id, scope, ask }));
  }
  /** 그 질문의 카드가 닫힘. again: 답하지 않은 채 앱을 끄거나 로그인이 끝나 닫혔으면 남겨 두고 다음에 다시 물어요 */
  asked(id, again = false) { this.#asked.delete(id); if (!again) this.done([id]); }
  /** 화면이 입력칸에 옮겼어요. */
  done(ids) {
    this.#left = this.#left.filter((x) => !ids.includes(x.id));
    this.flush();
  }

  /** 나가거나 삭제된 채널 */
  drop(scope) {
    this.dropFiles(this.#left.filter((x) => x.scope === scope).flatMap((x) => x.files));
    this.#left = this.#left.filter((x) => x.scope !== scope);
    for (const [id, x] of this.#live) if (x.scope === scope) { this.#live.delete(id); this.#dropFiles(x.item); }
    this.touch();
  }

  #reset() {
    clearTimeout(this.#timer);
    this.#left = [];
    this.#live.clear();
    this.#asked.clear();
    this.#held = false;
    this.#saved = '';
    this.#known = this.#lost = false;
  }

  /** 계정을 바꾸거나 로그인이 만료됨(기록 열쇠를 닫기 전에 부름): 남겨 두고 닫아요. */
  close() { this.hold(); this.#reset(); }
  /** 로그아웃(기록 열쇠를 닫기 전에 부름): 지우고 닫아요. */
  clear() { const known = this.#known; this.#left = []; this.#live.clear(); this.flush(); this.#reset(); this.#known = known; }
}

// 작업마다 그 작업의 파일 도구(Edit·Write·Codex 파일 고침)가 실제로 고친 것을 이 앱이 도는 동안만 적어 둬요(undo.mjs 의 보관이 이미 아는 고치기 전·뒤의 내용 지문).
// 같은 폴더에서 함께 돈 다른 작업의 고침을 이 작업의 "바뀐 파일"에 세지 않게 folderChanges.mjs 가 물어봐요.
// 되돌리기와는 상관없어요: 되돌리기는 그 작업의 도구가 고친 파일만 보관해요(undo.mjs).

const FILES_MAX = 2000; // 기억하는 파일 수(오래된 것부터 잊음). 잊은 고침은 누가 했는지 모르는 것과 같아요
const WRITES_MAX = 50; // 파일 하나에 기억하는 고침 수

export class ToolWrites {
  constructor() { this.files = new Map(); this.n = 0; }

  /** 지금까지 적은 차례. 폴더를 적어 두기 전에 받아 두면 그 뒤의 고침만 볼 수 있어요. */
  now() { return this.n; }

  /** 이 작업(owner)의 고침을 적는 함수(undoKeeper 의 wrote). before·after: 고치기 전·뒤의 내용 지문(없는 파일은 null) */
  by(owner) {
    return (fid, before, after) => {
      const keys = [before, after];
      if (before === after || keys.some((k) => k !== null && typeof k !== 'string')) return;
      const list = this.files.get(fid) || [];
      this.files.delete(fid);
      this.files.set(fid, [...list, { n: ++this.n, owner: String(owner), before, after }].slice(-WRITES_MAX));
      if (this.files.size > FILES_MAX) this.files.delete(this.files.keys().next().value);
    };
  }

  /**
   * since 뒤에 이 파일이 before 에서 after 로 바뀐 것이 모두 다른 작업의 도구가 한 일인지. 하나라도 이어지지 않으면(이 작업의 명령이나 모르는 프로그램이 함께 바꿈) false.
   */
  others(owner, since) {
    return (fid, before, after) => {
      let at = before, moved = false;
      for (const w of this.files.get(fid) || []) if (w.n > since && w.owner !== String(owner) && w.before === at) { at = w.after; moved = true; }
      return moved && at === after;
    };
  }
}

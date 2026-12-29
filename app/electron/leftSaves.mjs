// 앱을 끄거나(⌘Q·업데이트·신호) 창을 닫기 전에, 창마다 적던 값을 저장하게 하고 기다려요(main.mjs keepsDone).
// 창이 닫힐 때는 화면이 사라지는 처리(React)가 돌지 않아, 저장 단추 없이 저장되는 칸(src/lib/leaveSave.js)에 적던 값이 사라졌어요.
// 답하지 않는 창(멈춤·죽음·아직 여는 중)이 끄기를 막지 않게, 창마다 LEFT_SAVE_MS 까지만 기다려요.
export const LEFT_SAVE_MS = 2000;

export class LeftSaves {
  #asked = new Map(); // 답을 기다리는 창(webContents) → { promise, turn, done, heard }
  #turn = 0; // 물음 번호: 시간을 넘긴 앞 물음의 늦은 답을 다음 물음의 답으로 쓰지 않아요

  constructor({ ms = LEFT_SAVE_MS } = {}) { this.ms = ms; }

  /**
   * 창(BrowserWindow)들에 묻고, 모두 답했거나 시간이 지나면 끝나요. 실패하지 않아요.
   * → 'saved' | 'failed'(저장하지 못한 것이 남음) | 'slow'(듣기는 했는데 아직 저장하는 중). 아예 답이 없는 창(멈춤)은 저장을 시킬 수 없으니 saved 로 봐요.
   */
  async ask(windows) {
    const all = await Promise.all(windows.filter((w) => w && !w.isDestroyed()).map((w) => this.#one(w.webContents)));
    return ['failed', 'slow'].find((x) => all.includes(x)) || 'saved';
  }

  /** 창의 답(app:leftSaved). turn: 그 창이 받은 물음 번호. left: null 이면 듣고 저장하는 중, 수면 끝났고 저장하지 못한 칸 수 */
  answered(contents, turn, left = 0) {
    const asked = this.#asked.get(contents);
    if (asked?.turn !== turn) return true;
    if (left === null) asked.heard = true;
    else asked.done(left > 0 ? 'failed' : 'saved');
    return true;
  }

  #one(contents) {
    if (this.#asked.has(contents)) return this.#asked.get(contents).promise; // 창을 닫는 중에 ⌘Q: 두 번 묻지 않아요
    if (contents.isCrashed() || contents.isLoadingMainFrame()) return 'saved';
    const asked = { turn: ++this.#turn, heard: false };
    const answer = new Promise((ok) => { asked.done = ok; });
    const timer = setTimeout(() => asked.done(asked.heard ? 'slow' : 'saved'), this.ms);
    const gone = () => asked.done('saved');
    const ends = ['destroyed', 'render-process-gone'];
    for (const name of ends) contents.once(name, gone);
    asked.promise = answer.then((how) => {
      clearTimeout(timer);
      for (const name of ends) contents.removeListener(name, gone);
      this.#asked.delete(contents);
      return how;
    });
    this.#asked.set(contents, asked);
    try { contents.send('app:saveLeft', asked.turn); } catch { gone(); }
    return asked.promise;
  }
}

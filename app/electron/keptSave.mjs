// 이 Mac 의 파일에 적는 길 하나: 설정(store.mjs)·홈 대화 목록(soloStore.mjs)·예약 메시지(scheduled.mjs)·작업 공간 기록(workspace.mjs)이 함께 써요.
// 디스크가 가득 차 적지 못해도 하던 일을 멈추지 않아요: 지금 것을 메모리에 들고 이어 가며 스스로 다시 적고(5초 → 30초 → 5분마다, 같은 자리를 또 적을 때와 앱을 끌 때도),
// 사람이 한 일(press)을 적지 못했을 때만 그것마다 한 번 onLost 로 알려요. 다 적히면 다시 셀 수 있어요.
// 앱의 요청(IPC)으로 온 것은 main.mjs 의 handle 이 missed 를 보고 press 를 불러, 저장하는 자리마다 넘기지 않아도 돼요.
// 못 적으면 하지 말아야 하는 일(로그인 저장 등)은 now 로 적어요: 던져요.
import { basename, dirname } from 'node:path';
import { createRetry } from '../core/settingsWriter.mjs';
import * as appLog from './appLog.mjs';

export class KeptSave {
  #late = new Map(); // 자리(파일 경로) → { write, value }: 아직 적지 못한 지금 것
  #told = new Set(); // 이미 알린 것들
  #retry;
  missed = 0; // 적지 못한 횟수(스스로 다시 적은 것은 세지 않음)

  constructor({ onLost = () => {}, waits } = {}) {
    this.onLost = onLost;
    this.#retry = createRetry(() => { this.flush(); }, waits);
  }

  /** 엄격하게 적어요: 못 적으면 던져요. write 는 늘 그 자리의 지금 것을 통째로 적어요(앞서 못 적은 것도 함께 적힘) */
  now(place, write) {
    write();
    this.#clear(place);
  }

  /** 적어 보고, 못 적으면 들고 있다가 다시 적어요. value: 아직 적지 못한 것을 파일 대신 읽을 때 쓸 것 · press: 사람이 한 일의 이름. → 적었는지 */
  keep(place, write, { value, press = '' } = {}) {
    try { this.now(place, write); return true; } catch (e) {
      if (!this.#late.has(place)) appLog.warn('config', '파일에 적지 못해 들고 있다가 다시 적어요', e); // hangul-ok: log
      this.#hold(place, write, value);
      this.missed += 1;
      this.press(press);
      return false;
    }
  }

  #hold(place, write, value) {
    this.#late.set(place, { write, value });
    this.#retry.failed();
  }

  /** 사람이 한 일(what)을 적지 못했어요: 한 번 알려요. 누른 화면의 말 다음에 보이게 한 박자 뒤에 */
  press(what) {
    if (!what || this.saved() || this.#told.has(what)) return;
    this.#told.add(what);
    setTimeout(() => this.onLost(), 0);
  }

  /** 다 적었는지(place 를 주면 그 자리만) */
  saved(place) { return place === undefined ? !this.#late.size : !this.#late.has(place); }
  /** 아직 적지 못한 것(적었으면 undefined) */
  value(place) { return this.#late.get(place)?.value; }

  /** 그 폴더 바로 안에서 아직 적지 못한 파일 이름들(파일이 아직 없을 수 있음) */
  names(dir) { return [...this.#late.keys()].filter((at) => dirname(at) === dir).map((at) => basename(at)); }

  /** 못 적은 것을 지금 다시 적어 봐요(앱을 끌 때, 지웠다고 말하기 전). → 다 적었는지 */
  flush(place) {
    for (const [at, x] of [...this.#late]) {
      if (place !== undefined && at !== place) continue;
      if (this.#late.get(at) !== x) continue; // 앞의 것을 적는 사이 지웠음(목록에서 빠진 대화의 기록)
      try { this.now(at, x.write); } catch { this.#hold(at, x.write, x.value); }
    }
    return this.saved(place);
  }

  /** 그 자리(폴더면 그 안까지)를 지우거나 옮겼음: 들고 있던 것을 버려요(다시 적으면 지운 것이 되살아나요) */
  drop(path) {
    for (const at of [...this.#late.keys()]) if (at === path || at.startsWith(`${path}/`)) this.#clear(at);
  }

  #clear(place) {
    this.#late.delete(place);
    if (this.#late.size) return;
    this.#told.clear();
    this.#retry.stop();
  }
}

/** 앱에 하나. main.mjs 가 onLost 를 걸고, 앱을 끌 때 flush 를 불러요 */
export const kept = new KeptSave();

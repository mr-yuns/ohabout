// 서비스 봇이 일하는 동안 바뀐 git 설정만 주인에게 물어요(worktree.mjs 가 열 때·끝낼 때, runner.mjs 가 묻는 글).
// 주인이나 도구(git-lfs·gh·편집기)가 바꾼 설정, 처음 보는 저장소로는 묻지 않아요. 가르는 기준은 "끝을 확인하지 못한 실행"의 표시예요:
//   열 때   표시가 없으면 지금 설정을 묻지 않고 기준으로 삼고, 이 실행의 표시와 함께 앱 설정에 적어요(봇이 쓸 수 있는 저장소에는 두지 않아요).
//   끝날 때 설정이 기준과 같거나 주인이 허용한 것이면 표시를 지워요. 앱이 꺼지거나 거절했거나 취소된 실행이 바꿔 놓았으면 표시가 남아,
//           다음에 열 때 그 기준과 비교해 다를 때만 물어요.
// 전역 설정은 어느 저장소의 봇이 바꿔도 다른 저장소의 실행에 닿아요. 그래서 열 때 표시가 남은 다른 저장소의 전역 부분도 봐요.
// 남는 틈: 확인한 뒤에 떼어 낸 프로세스가 바꾼 설정은 다음 실행의 기준이 돼요(docs/ACP.md "서비스 봇의 코드 일").
// 시험: test/svcGitTrust.test.mjs
import { createHash } from 'node:crypto';
import { configChanges, configMarks, configPrint } from './gitConfigKeys.mjs';

const KEEP = 20; // 거절한 것·허용한 전역 줄을 저장소마다 이만큼만
const list = (v) => (Array.isArray(v) ? v.map(String) : []);
const SHARED = ['global', 'system']; // 어느 저장소의 실행에나 닿는 설정
export const isShared = (d) => SHARED.includes(d.scope);
const sharedMarks = (marks) => String(marks || '').split('\0').filter((l) => SHARED.includes(l.split('\t')[0])).join('\0');
const marksOf = (entries) => configMarks(configPrint(entries));
// 신호가 오면 기다리지 않고 던져요
const until = (p, signal) => (signal ? new Promise((done, fail) => {
  const stop = () => fail(signal.reason);
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, { once: true });
  p.then(done, fail).finally(() => signal.removeEventListener('abort', stop));
}) : p);

export class GitTrust {
  /**
   * @param {{ get:(top:string) => any, set:(top:string, v:object, now?:boolean) => void, entries:() => Iterable<[string, any]> }} store 앱 설정에 두는 저장소마다의 값
   *   { base: 기준(configMarks), glob: 원래 저장소에서 읽은 기준(전역을 다른 저장소의 실행이 비교할 때), open: 끝을 확인하지 못한 실행들,
   *     now: 못 적으면 던짐
   *     seen: 앱이 꺼지는 등으로 남은 표시의 전역 부분은 이미 확인함, ok: 다른 저장소의 실행에서 허용한 전역 줄, refused: 거절한 차이의 해시 }
   */
  constructor(store) {
    this.store = store;
    this.live = new Set(); // 이 앱에서 지금 도는 실행
    this.asking = new Map(); // 저장소(또는 '*': 전역만 다름) → { key, answer }
  }

  /** 옛 앱이 적은 값(글 하나: 확인한 설정)은 표시가 없는 것으로 읽어요 */
  #state(top, raw = this.store.get(top)) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return { base: s.base, glob: s.glob, seen: s.seen === true, open: list(s.open), ok: list(s.ok), refused: list(s.refused) };
  }

  /** 실행 하나가 쓰는 함수들. direct: 주인이 직접 시작함(거절한 설정도 다시 물음), ask({ top, diff }) → Promise<boolean> */
  run({ id, direct = false, ask, signal = null }) {
    const me = { id: String(id), direct, ask, signal };
    return {
      /** 열 때. entries: worktree 에서 읽은 설정, read(top): 그 저장소에서 읽는 설정. false 면 실행하지 않아요 */
      begin: async ({ top, entries, read }) => {
        if (this.#state(top).open.length && !(await this.#settle(me, top, () => this.#changes(top, 'base', entries), entries))) return false;
        for (const [other, raw] of [...this.store.entries()]) {
          const { open, seen } = this.#state(other, raw);
          if (other === top || !open.length || seen) continue;
          // 그 저장소를 읽을 수 없으면(없어짐 등) 여기서 읽은 전역 부분에 더해진 것만 봐요. 그 저장소에만 있던 줄(includeIf)은 여기서 보이지 않을 뿐이에요
          const now = await read(other).catch(() => null);
          if (!(await this.#settle(me, other, () => this.#changes(other, 'glob', now || entries).filter((d) => now || d.op === '+')))) return false;
          const s = this.#state(other);
          // 지금 도는 실행이 없으면 앞으로 바뀌는 전역 설정은 그 실행의 것이 아니에요
          if (!s.open.some((x) => this.live.has(x))) this.store.set(other, { ...s, seen: true });
        }
        const glob = marksOf(await read(top));
        const s = this.#state(top);
        const others = s.open.filter((x) => this.live.has(x) && x !== me.id);
        // 표시를 적지 못하면 던져서 시작하지 않아요: 적지 못한 채 앱이 꺼지면, 이 실행이 바꾼 설정을 다음 실행이 묻지 않고 기준으로 삼아요
        this.store.set(top, { ...(others.length ? s : { base: marksOf(entries), glob }), open: [...others, me.id] }, true);
        this.live.add(me.id);
        return true;
      },
      /** 끝낼 때. config: 이 실행이 시작하며(또는 허용받으며) 본 설정(configPrint) */
      check: ({ top, config, entries }) => this.#settle(me, top, () => {
        const mine = configChanges(configMarks(config), entries);
        return mine.length && typeof this.#state(top).base === 'string' ? this.#changes(top, 'base', entries) : mine;
      }, entries),
      /** worktree 를 치울 때. same: 확인한 설정 그대로임(아니거나 모르면 표시를 남겨요) */
      end: ({ top, same }) => {
        this.live.delete(me.id);
        if (!same) return;
        const s = this.#state(top);
        const open = s.open.filter((x) => x !== me.id);
        this.store.set(top, open.length ? { ...s, open } : { open });
      },
    };
  }

  /** 기준과의 차이에서 다른 저장소의 실행이 이미 허용한 전역 줄을 뺀 것 */
  #changes(top, which, entries) {
    const s = this.#state(top);
    // 다른 저장소의 것은 전역 부분만 비교해요(그 저장소 설정의 차례만 바뀐 것을 전역이 바뀐 것으로 보지 않게)
    const diff = which === 'glob' ? configChanges(sharedMarks(s.glob), entries.filter(isShared)) : configChanges(s[which], entries);
    return diff.filter((d) => !(isShared(d) && (s.seen || s.ok.includes(d.id))));
  }

  /** 차이가 없으면 true, 있으면 물어요(묻는 중이면 그 답을 함께 써요). look(): 지금 볼 차이, entries: 허용하면 새 기준이 될 설정 */
  async #settle(me, top, look, entries = null) {
    for (;;) {
      me.signal?.throwIfAborted();
      const diff = look();
      if (!diff.length) return true;
      const key = createHash('sha256').update(diff.map((d) => d.id).join('\0')).digest('hex');
      const place = diff.every(isShared) ? '*' : top;
      const other = this.asking.get(place);
      if (other) {
        // 그 실행이 취소됐으면(undefined) 다시 봐요
        if (await until(other.answer, me.signal) === false && other.key === key) return false;
        continue;
      }
      if (!me.direct && this.#state(top).refused.includes(key)) return false;
      const answer = me.ask({ top, diff: diff.map(({ id: _id, ...d }) => d) });
      this.asking.set(place, { key, answer: answer.then(Boolean, () => undefined) });
      let ok;
      try { ok = await answer; } finally { this.asking.delete(place); }
      const s = this.#state(top);
      if (!ok) { this.store.set(top, { ...s, refused: [...s.refused.filter((x) => x !== key), key].slice(-KEEP) }); return false; }
      const lines = diff.filter(isShared).map((d) => d.id);
      for (const [t, raw] of lines.length ? [...this.store.entries()] : []) {
        const o = this.#state(t, raw);
        if (o.open.length) this.store.set(t, { ...o, ok: [...new Set([...o.ok, ...lines])] });
      }
      if (entries) this.store.set(top, { ...this.#state(top), base: marksOf(entries), refused: [] });
      return true;
    }
  }
}

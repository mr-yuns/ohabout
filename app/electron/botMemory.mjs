// 이 Mac 의 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 읽고 쓰는 규칙은 core/botMemoryStore.mjs(폰과 같음)이고, 여기서는 사본을 둘 곳만 정해요.
//   사본  <앱 데이터>/botmem/<서버 주소 해시>/<사용자 번호>/room-N.json(0600): 서버에서 받은 잠긴 값과 올리지 못한 내 고침(내 열쇠로 잠근 채)
//         쓰기는 임시 파일 → 이름 바꾸기로 해요(쓰는 중에 꺼져도 반쯤 쓰인 파일이 남지 않게).
// Electron 을 직접 쓰지 않아요(폴더·열쇠·요청 함수는 넘겨받음). 시험: test/botMemory.test.mjs
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BotMemoryStore } from '../core/botMemoryStore.mjs';

export class BotMemory extends BotMemoryStore {
  /**
   * @param {object} o
   * @param {Function} o.api @param {Function} o.me @param {(roomId:number, doc:object) => void} [o.onChange] @param {(roomId:number) => void} [o.onRestored]
   * @param {() => string} o.root 사본을 둘 폴더의 뿌리(<앱 데이터>/botmem). 빈 글자면 사본을 두지 않음(메모리만)
   * @param {() => string} o.server 지금 서버 주소
   */
  constructor({ api, me, root, server, onChange, onRestored, now }) {
    const dir = () => {
      const who = me();
      const base = root?.();
      if (!who || !base) return '';
      return join(base, createHash('sha256').update(String(server?.() || '')).digest('hex').slice(0, 16), String(who.userId));
    };
    const file = (roomId) => { const d = dir(); return d ? join(d, `room-${roomId}.json`) : ''; };
    super({
      api, me, onChange, onRestored, now,
      storage: {
        read: (roomId) => { const f = file(roomId); return f ? JSON.parse(readFileSync(f, 'utf8')) : null; },
        write: (roomId, data) => {
          const f = file(roomId);
          if (!f) return;
          mkdirSync(dir(), { recursive: true, mode: 0o700 });
          const tmp = `${f}.tmp`;
          writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
          chmodSync(tmp, 0o600);
          renameSync(tmp, f);
        },
      },
    });
    this.dir = dir;
  }

  /** wipe 면 이 계정의 사본 폴더도 지워요(이 Mac 자료 지우기). */
  reset({ wipe = false } = {}) {
    if (wipe) { const d = this.dir(); if (d) try { rmSync(d, { recursive: true, force: true }); } catch {} }
    super.reset();
  }
}

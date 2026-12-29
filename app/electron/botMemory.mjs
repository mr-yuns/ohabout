// 이 Mac 의 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 읽고 쓰는 규칙은 core/botMemoryStore.mjs(폰과 같음)이고, 여기서는 사본을 둘 곳만 정해요.
//   사본  <앱 데이터>/botmem/<서버 주소 해시>/<사용자 번호>/room-N.json(0600): 서버에서 받은 잠긴 값과 올리지 못한 내 고침(내 열쇠로 잠근 채)
//         쓰기는 임시 파일 → 이름 바꾸기로 해요(쓰는 중에 꺼져도 반쯤 쓰인 파일이 남지 않게).
// Electron 을 직접 쓰지 않아요(폴더·열쇠·요청 함수는 넘겨받음). 시험: test/botMemory.test.mjs
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BotMemoryStore } from '../core/botMemoryStore.mjs';
import { accountCopyDir, copyIo } from './accountCopy.mjs';

export class BotMemory extends BotMemoryStore {
  /**
   * @param {object} o
   * @param {Function} o.api @param {Function} o.me @param {(roomId:number, doc:object) => void} [o.onChange] @param {(roomId:number) => void} [o.onRestored]
   * @param {() => string} o.root 사본을 둘 폴더의 뿌리(<앱 데이터>/botmem). 빈 글자면 사본을 두지 않음(메모리만)
   * @param {() => string} o.server 지금 서버 주소
   */
  constructor({ api, me, root, server, onChange, onRestored, now, retry }) {
    const dir = accountCopyDir({ me, root, server });
    const io = copyIo();
    const file = (roomId) => { const d = dir(); return d ? join(d, `room-${roomId}.json`) : ''; };
    super({
      api, me, onChange, onRestored, now, retry,
      storage: {
        read: (roomId) => { const f = file(roomId); return f ? io.read(f) : null; },
        write: (roomId, data) => { const f = file(roomId); if (f) io.write(f, data); },
        list: () => { const d = dir(); try { return d ? readdirSync(d).map((name) => Number(/^room-(\d+)\.json$/.exec(name)?.[1])).filter(Boolean) : []; } catch { return []; } }, // 폴더가 없으면 아직 없음
      },
    });
    this.dir = dir;
  }

  /** 이 Mac 에만 남은 고침을 모두 올려 봐요(나간 방도 한 번 더). 이 Mac 에서 내 자료 지우기 전에 */
  async sendAll() {
    await Promise.all(this.storage.list().map(async (roomId) => {
      let raw = null;
      try { raw = this.storage.read(roomId); } catch { /* 깨진 사본에는 올릴 것이 없음 */ }
      if (raw?.mine) await (raw.left ? this.update(roomId, (doc) => doc) : this.load(roomId)).catch(() => {});
    }));
  }
}

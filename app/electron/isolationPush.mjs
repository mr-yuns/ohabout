// 이 Mac 의 안전 실행 상태 표를 계정 설정(botIsolation)에 올려 폰도 같은 표를 보게 해요. 경로·지문은 빼고 상태·판·까닭만(publicRows).
// 올리는 때: 서버에 이어진 뒤 · Mac 설정에서 안전 실행 상태를 연 때 · [안전 실행 확인]을 마친 때. 폰은 비어 있으면 "Mac 설정에서 열어 주세요"라고 해요.
// 확인하는 중인 플랫폼은 앞서 올린 상태로 두고 나머지만 새로 올려요(폰의 "확인함"이 "확인 전"으로 덮이지 않게). 앞서 올린 것을 모르면 기다려요. 확인을 마치면 main 이 now 를 불러요.
// 서버에 이미 있는 것과 같으면 올리지 않아요.
// 실패하면 말하지 않고 스스로 다시 해요(createRetry). 끊겨 있으면 보내지 않아요(이어지면 main 이 now 를 불러요).
import { cleanIsolation } from '../core/settings.mjs';
import { createRetry } from '../core/settingsWriter.mjs';
import { publicRows } from './isolationStatus.mjs';

/**
 * @param {{ ready: () => boolean, rows: () => Promise<object[]>, put: (value: { at: string, platforms: object[] }) => Promise<any>, onError?: (e: any) => void }} o
 *   ready: 로그인하고 이어져 있는지 · rows: 지금 상태 읽기
 */
export function createIsolationPush({ ready, rows, put, onError = () => {} }) {
  let turn = 0; // 로그아웃하면 올라감: 앞 계정의 늦은 답이 다음 계정의 올리기를 막지 않게
  let busy = false;
  let more = false; // 올리는 중에 또 불림: 끝나면 가장 새 상태로 한 번 더
  let there = null; // 서버에 있는 표(글로 바꾼 것). null: 모름(처음·보내고 답을 받지 못함·끊겨 있었음)
  let last = null; // 이 Mac 이 마지막으로 올린 줄. null: 모름(처음·답을 받지 못함). there 와 달리 다른 Mac 이 올린 것은 넣지 않아요
  const same = (platforms) => JSON.stringify(cleanIsolation({ platforms }).platforms); // 서버가 정리해 두는 모양으로 견줌
  const retry = createRetry(() => push());
  async function push(known = null) {
    if (!ready()) return;
    if (busy) { more = true; return; }
    const mine = turn;
    busy = true;
    try {
      let list = known;
      do {
        more = false;
        list ||= await rows();
        if (mine !== turn || !ready()) return;
        const checking = new Set(list.filter((r) => r.state === 'checking').map((r) => r.id));
        const platforms = publicRows(list).map((p) => (checking.has(p.id) ? last?.find((x) => x.id === p.id) : p));
        list = null;
        const next = same(platforms);
        if (platforms.includes(undefined)) continue; // 읽는 사이에 또 불렸으면(more) 새로 읽어요
        if (next === there) { last = platforms; continue; }
        there = null; last = null;
        await put({ at: new Date().toISOString(), platforms });
        if (mine !== turn) return;
        last = platforms;
        there ??= next; // 보내는 동안 알림(seen)이 왔으면 그것이 더 나중 값
      } while (more);
      retry.stop();
    } catch (e) {
      if (mine !== turn) return;
      onError(e);
      retry.failed(e);
    } finally { if (mine === turn) busy = false; }
  }
  return {
    now: () => push(),
    /** 화면이 방금 읽은 줄로 올려요. */
    opened: (list) => push(list),
    /** 서버에 이어짐: 끊긴 동안 다른 Mac 이 바꿨을 수 있어 같아도 한 번 올려요. */
    joined: () => { there = null; return push(); },
    /** 서버의 값이 바뀌었다는 알림(내가 올린 것도 돌아와요) */
    seen(value) { there = same(value?.platforms); },
    stop() { turn += 1; busy = false; more = false; there = null; last = null; retry.stop(); },
  };
}

// 지우기의 표시: 이 Mac 에서 내 자료 지우기와 계정 삭제가 도중에 꺼졌거나 잠긴 파일을 만났으면, 다음에 켤 때 아무도 로그인하기 전에 이어서 지워요(main.mjs finishWipes).
//   설정 wipes: 계정마다 한 줄 { base, userId, account?, undo?, chats?, unsure?, all?, left? }
//     left 가 없으면 지우다 꺼진 것이에요. 그 계정의 것을 처음부터 다시 지워요. 앱이 도는 동안에는 끝날 때 꼭 거두거나 left 로 바꿔요(남겨 두면 그 뒤에 적은 것까지 지워요)
//     left: 지우지 못한 파일들 [{ path(앱 데이터 폴더 안), mark }]. 그때 그 파일 그대로일 때만 지워요. 이름이 같아도 그 뒤에 적은 것은 새 자료예요
//     account: 계정 삭제(없으면 내 자료 지우기) · undo: 지울 되돌리기 보관 · chats·unsure·all: 지울 홈 대화의 기록(accountScope.mjs soloChatKeys·unsureChatKeys·onlyMyChats).
//       뒤의 넷은 다른 자료를 먼저 지우면 누구 것인지 알 수 없어져서 미리 적어 둬요
// Electron 을 쓰지 않아요(시험: test/wipeMine.test.mjs).
import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { kept as keptSave } from './keptSave.mjs';

const NONE = ['ENOENT', 'ENOTDIR'];

/** 파일과 폴더들을 지워요. 잠긴 것이 있어도 나머지는 모두 지워요. 링크는 링크만 지워요. 디스크가 가득 차 적지 못하고 들고 있던 것도 버려요(다시 적히면 지운 것이 되살아나요). → 지우지 못한 파일들 */
export function removeAll(paths) {
  const left = [];
  const drop = (path) => {
    let dir;
    try { dir = lstatSync(path).isDirectory(); } catch (e) { if (!NONE.includes(e.code)) left.push(path); return; }
    try {
      if (!dir) return void unlinkSync(path);
      for (const name of readdirSync(path)) drop(join(path, name));
      rmdirSync(path);
    } catch (e) { if (!NONE.includes(e.code) && !(dir && e.code === 'ENOTEMPTY')) left.push(path); } // 안에 남은 것은 위에서 셌어요
  };
  for (const path of paths) { keptSave.drop(path); drop(path); }
  return left;
}

const markOf = (path) => { try { const st = lstatSync(path, { bigint: true }); return `${st.ino}:${st.mtimeNs}`; } catch { return ''; } };
const inside = (path) => typeof path === 'string' && !!path && !isAbsolute(path) && normalize(path) === path && !path.startsWith('..');

export function wipeNotes(store, userData) {
  const rows = () => (Array.isArray(store.get('wipes')) ? store.get('wipes') : []).filter((x) => typeof x?.base === 'string' && x.base && Number.isSafeInteger(x.userId));
  const at = (base, userId) => (x) => x.base === base && x.userId === Number(userId);
  const put = (base, userId, row) => store.set('wipes', [...rows().filter((x) => !at(base, userId)(x)), ...(row ? [row] : [])]);
  const self = {
    rows,
    /** 지우기를 시작했거나(먼저 적고 지워요) 지울 것을 더 알게 됨. 앞서 적은 것에 더해요 → 지금 줄 */
    begin(base, userId, more = {}) {
      const { left, ...was } = rows().find(at(base, userId)) || {};
      const row = { ...was, ...more, base, userId: Number(userId), undo: [...new Set([...(was.undo || []), ...(more.undo || [])])], earlier: left || was.earlier };
      try { put(base, userId, row); } catch { /* 저장 공간이 가득 참: 적지 못해도 지워야 자리가 나요. 이때만 도중에 꺼지면 이어 지우지 못해요 */ }
      return row;
    },
    /** 지우기가 끝남. left: 지우지 못한 파일들(절대 경로) */
    end(base, userId, left = []) {
      const list = [...new Set(left)].map((path) => ({ path: relative(userData, path), mark: markOf(path) })).filter((x) => inside(x.path) && x.mark);
      put(base, userId, list.length ? { base, userId: Number(userId), left: list } : null);
    },
    /** 끝내지 못하고 그만둠(계정이 바뀜, 오류)이거나 그 자리에 누가 로그인함: 지우는 중이던 표시만 거둬요 */
    stop(base, userId) {
      const row = rows().find(at(base, userId));
      if (row && !row.left) put(base, userId, row.earlier ? { base, userId: row.userId, left: row.earlier } : null);
    },
    /** 지우지 못했던 것 가운데 그때 그대로인 파일만 다시 지워요. drop(경로): 지우기 대신 할 일이 있으면 하고 true(남았으면 던져요) */
    retry({ base, userId, left }, drop = () => false) {
      const isKey = (x) => basename(String(x?.path || '')) === 'key.bin', kept = new Set();
      // 자료를 잠그는 열쇠(key.bin)는 맨 뒤에 봐요. 남아 있으면 고치지 않고 다시 써서 그대로로 보여요: 곁에 그 뒤에 적은 것이 있으면 새 자료의 열쇠라 지우지 않아요
      const rest = [...left].sort((a, b) => isKey(a) - isKey(b)).filter((x) => {
        if (!inside(x?.path) || !x.mark) return false;
        const path = join(userData, x.path);
        if (markOf(path) !== x.mark) return false;
        try {
          if (isKey(x)) {
            const by = readdirSync(dirname(path)).filter((name) => name !== 'key.bin');
            if (by.length) return by.every((name) => kept.has(join(dirname(path), name))); // 옛 것만 남았으면 다음에 함께
          }
          if (!drop(x.path) && removeAll([path]).length) { kept.add(path); return true; }
          return false;
        } catch { kept.add(path); return true; }
      });
      if (rest.length < left.length) put(base, userId, rest.length ? { base, userId, left: rest } : null);
      return rest.length;
    },
  };
  return self;
}

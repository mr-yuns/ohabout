// 자리의 주인: 이 Mac 의 자료는 서버와 사용자 번호로 나뉘어요. 서버를 백업으로 되돌리면 같은 번호가 다른 사람에게 다시 쓰이는데,
// 앞사람이 로그아웃했으면 계정 목록에 줄이 없어 누구 것인지 알 수 없어요. 그래서 주인을 따로 적어 두고, 다른 사람이 들어오면 앞사람의 것을 떼어 내요(main.mjs takeSeat).
//   설정 seatOwners: { '<서버의 해시>/<번호>': 서버·번호·이메일의 SHA-256 }(이메일은 그대로 적지 않아요). 계정 목록과 같은 파일이라, 적지 못하면 로그인도 되지 않아 둘이 어긋나지 않아요.
//   설정 leftPaths: 떼어 냈지만 아직 지우지 못한 앞사람의 것(앱 데이터 폴더 안의 경로). 다음에 켤 때 적힌 것만 지워요
//   설정 leftTrees: 옮겼지만 아직 원래 저장소에 알리지 못한 작업 폴더({ dir 옮긴 자리, top, common }). 알릴 때까지 켤 때마다 다시 해요
// 표시가 없으면 "모름"이에요: 표시를 적기 전 판이 남긴 같은 사람의 것일 수 있어 지우지 않아요. Electron 을 쓰지 않아요(시험: test/accountPlace.test.mjs).
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { accountScopeFiles, workspacesOf } from './accountScope.mjs';
import { cleanRecord } from './workspace.mjs';
import { isEntryText } from './workspaceMemory.mjs';
import { kept } from './keptSave.mjs';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const there = (path) => { try { return lstatSync(path); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null; throw e; } };
const readOr = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } }; // 읽지 못하면 사람의 것으로 봐요
// 적어 둔 경로가 상해도 떼어 낸 것(left-<때>-…)과 그 바로 안의 파일 밖은 지우지 않게
const isLeft = (path) => typeof path === 'string' && !isAbsolute(path) && normalize(path) === path && !path.startsWith('..') && /(^|\/)left-\d+-[^/]+(\/[^/]+)?$/.test(path);

/** 작업 공간의 방 폴더에서 앱이 적은 파일들(레코드·일지·작업 기억과 그것으로 만든 진입 파일). 그 밖은 사람이 둔 것이라 지우지 않아요 */
function appFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter((x) => x.isFile() && (/^(workspace\.json|journal\.bin|WORK\.md)((\.[0-9a-f]{8})?\.tmp)?$|^\..+\.md\.[0-9a-f]{8}\.tmp$/.test(x.name) || (/\.md$/.test(x.name) && isEntryText(readOr(join(dir, x.name)))))).map((x) => x.name);
}

export function seatOwners(store, userData) {
  const at = (base, userId) => `${sha256(String(base)).slice(0, 16)}/${Number(userId)}`;
  const markOf = (base, user) => (user?.email ? sha256(`${base}\n${user.id}\n${user.email.toLowerCase()}`) : '');
  const marks = () => { const all = store.get('seatOwners'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; };
  const read = (base, userId) => { const all = marks(), k = at(base, userId); return Object.hasOwn(all, k) && /^[0-9a-f]{64}$/.test(all[k]) ? all[k] : ''; };
  const trees = () => (Array.isArray(store.get('leftTrees')) ? store.get('leftTrees') : []);
  const isTree = (x) => typeof x?.dir === 'string' && isLeft(relative(userData, x.dir)) && [x.top, x.common ?? x.top].every((p) => typeof p === 'string' && isAbsolute(p));
  const left = () => (Array.isArray(store.get('leftPaths')) ? store.get('leftPaths') : []).filter(isLeft);
  const self = {
    /** 적힌 주인이 이 사람({ id, email })이 아닌지. 모르면 false */
    taken(base, user) { const was = read(base, user.id), me = markOf(base, user); return !!was && !!me && was !== me; },
    /** 이 사람을 주인으로 적어요. 못 적으면 던져요. now: 이미 적혀 있던 로그인을 이어 가는 것이면 false(디스크가 가득 차도 앱을 쓰게, savedAccounts.mjs put 과 같음) */
    put(base, user, now = true) { const mark = markOf(base, user); if (mark && read(base, user.id) !== mark) store[now ? 'setNow' : 'set']('seatOwners', { ...marks(), [at(base, user.id)]: mark }); },
    clear(base, userId) { const { [at(base, userId)]: was, ...rest } = marks(); if (was) store.set('seatOwners', rest); },
    /**
     * 이 자리에 있던 앞사람의 것을 모두 옆 이름(left-<때>-…)으로 옮긴 뒤 지워요. 옮긴 뒤로는 새 사람의 자리가 비어 있어, 다 지우지 못했어도 읽히지 않고 새로 쓴 것과 섞이지도 않아요.
     * 작업 공간은 방 폴더째 옮기고 앱이 적은 파일만 지워요(작업 폴더와 사람이 둔 파일은 옮긴 자리에 남음). more: 자리 밖에 있는 앞사람의 파일들.
     * 옮기지 못하면 던져요(새 사람은 아직 들어오지 않았으니 다음에 처음부터 다시 해요). 옮긴 worktree 는 이어서 relink 로 원래 저장소에 알려야 해요
     */
    setAside(base, userId, more = [], now = Date.now()) {
      const beside = (path) => join(dirname(path), `left-${now}-${basename(path)}`);
      const moves = [...accountScopeFiles(userData, base, userId), ...more].filter(there).map((path) => [path, beside(path)]);
      const gone = moves.map(([, to]) => to), moved = [], root = workspacesOf(userData, base, userId);
      for (const name of there(root) ? readdirSync(root).filter((n) => /^room-\d+$/.test(n)) : []) {
        const from = join(root, name), to = beside(from);
        moves.push([from, to]);
        if (!there(from).isDirectory()) { gone.push(to); continue; }
        gone.push(...['workspace.json', ...appFiles(from)].map((n) => join(to, n)));
        let rec = null;
        try { rec = cleanRecord(JSON.parse(readFileSync(join(from, 'workspace.json'), 'utf8')), name.slice(5)); } catch { /* 레코드가 없거나 깨짐 */ }
        if (rec?.mode === 'worktree' && there(join(from, 'repo'))?.isDirectory()) moved.push({ dir: join(to, 'repo'), top: rec.top, common: rec.common });
      }
      if (moved.length) store.setNow('leftTrees', [...trees(), ...moved]);
      if (gone.length) store.setNow('leftPaths', [...new Set([...left(), ...gone.map((path) => relative(userData, path))])]); // 먼저 적어, 옮기다 꺼져도 다음에 지우게
      for (const [from, to] of moves) renameSync(from, to);
      for (const path of [...accountScopeFiles(userData, base, userId), ...more, root]) kept.drop(path); // 디스크가 가득 차 적지 못하고 들고 있던 앞사람의 것도
      self.sweep();
    },
    /** 옮긴 작업 폴더를 원래 저장소에 알려요(tell, Workspaces.relink. from: 옮기기 전 자리). 알렸거나 옮기기 전에 꺼져 없는 것은 빼고, 알리지 못한 것은 다음에 다시 해요(원래 저장소가 빼 둔 디스크에 있을 수 있음). → 알리지 못한 까닭들 */
    async relink(tell) {
      const failed = [];
      for (const rec of trees()) {
        try {
          if (isTree(rec) && there(rec.dir)) await tell({ ...rec, from: join(dirname(dirname(rec.dir)), basename(dirname(rec.dir)).replace(/^left-\d+-/, ''), basename(rec.dir)) });
          store.set('leftTrees', trees().filter((x) => x?.dir !== rec?.dir)); // 기다리는 사이 더 적혔을 수 있어 다시 읽어요
        } catch (e) { failed.push(e); }
      }
      return failed;
    },
    /** 적어 둔 것만 지워요. 지우지 못한 것은 그대로 적어 두고 다음에 다시 해요. → 남은 수 */
    sweep() {
      const list = left(), rest = list.filter((path) => {
        const full = join(userData, path);
        try { rmSync(full, { recursive: true, force: true }); } catch { return true; }
        if (/^left-/.test(basename(dirname(full)))) { try { rmdirSync(dirname(full)); } catch { /* 작업 폴더나 사람이 둔 파일이 남아 있음 */ } }
        return false;
      });
      if (rest.length < list.length) store.set('leftPaths', rest);
      return rest.length;
    },
  };
  return self;
}

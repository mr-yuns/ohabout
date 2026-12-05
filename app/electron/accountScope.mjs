// 계정 하나(서버 범위 base + 사용자 번호)가 이 Mac 에 남긴 자료의 위치와 지우기. Electron 없이 시험합니다(test/accountScope.test.mjs).
// 삭제된 계정은 지금 로그인한 계정이 아니라 삭제 기록의 base·userId 로 가려내고, 다른 계정의 자료는 건드리지 않습니다.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFileSync, readdirSync, rmSync } from 'node:fs';

const sha1 = (text) => createHash('sha1').update(String(text || '')).digest('hex').slice(0, 10);
const sha256 = (text) => createHash('sha256').update(String(text || '')).digest('hex').slice(0, 16);

/** 그 계정 범위의 파일·폴더 목록(앱 데이터 폴더 기준). 각 보관소가 쓰는 이름 규칙(해시 + 사용자 번호)과 같습니다. */
export function accountScopeFiles(userData, base, userId) {
  const user = String(userId);
  return [
    ...['chats', 'search', 'trust', 'scheduled', 'botmem'].map((dir) => join(userData, dir, sha256(base), user)), // 받은 대화 사본·찾기 색인·열쇠 기억·예약·방 기억
    ...['private', 'ai-files', 'solo-files', 'svcbots'].map((dir) => join(userData, dir, sha1(base), user)), // 내 AI 기록(과 기록 열쇠)·붙인 파일·서비스 봇 폴더
    join(userData, 'solo', `${sha1(base)}-${user}.json`), // 홈 세션 정보
  ];
}

/** 작업 공간(workspaces/<서버>/<계정>/room-N)의 잠근 일지 파일 이름(workspace.mjs 의 JOURNAL 과 같음). 사용자의 작업 폴더·파일은 계정 삭제로 지우지 않습니다. */
const WORKSPACE_SEALED = ['journal.bin', 'journal.bin.tmp'];

/** 그 계정의 홈 세션 정보(solo/<서버>-<계정>.json)에 적힌 세션들의 ACP 대화 기록 이름. 정보 파일을 지우기 전에 읽어 둡니다. chatKey: soloRunner 의 chatKey */
export function soloChatKeys(userData, base, userId, chatKey) {
  try {
    const raw = JSON.parse(readFileSync(join(userData, 'solo', `${sha1(base)}-${userId}.json`), 'utf8'));
    return Object.values(raw?.sessions && typeof raw.sessions === 'object' ? raw.sessions : {})
      .filter((s) => s && typeof s.ai === 'string' && typeof s.sessionId === 'string' && s.sessionId)
      .map((s) => chatKey(s.ai, s.sessionId));
  } catch { return []; }
}

/** 위 목록을 지웁니다(작업 공간은 잠근 일지 파일만). 지우지 못한 경로를 돌려줍니다(없으면 빈 목록). */
export function wipeAccountFiles(userData, base, userId) {
  const failed = [];
  for (const path of accountScopeFiles(userData, base, userId)) {
    try { rmSync(path, { recursive: true, force: true }); } catch { failed.push(path); }
  }
  const workspaces = join(userData, 'workspaces', sha1(base), String(userId));
  let rooms = [];
  try { rooms = readdirSync(workspaces); } catch { /* 작업 공간이 없음 */ }
  for (const room of rooms) {
    for (const name of WORKSPACE_SEALED) {
      try { rmSync(join(workspaces, room, name), { force: true }); } catch { failed.push(join(workspaces, room, name)); }
    }
  }
  return failed;
}

/** 설정 파일(store)의 그 계정 칸: 처리한 질문·계정별 설정·방별 상태와 북마크·다시 알림·스레드 목록. */
export function dropAccountStore(store, base, userId) {
  const scope = `${sha1(base)}:${userId}`;
  for (const key of ['handled', 'prefsByScope', 'rooms']) {
    const all = store.get(key);
    if (all && typeof all === 'object' && Object.hasOwn(all, scope)) {
      const { [scope]: _gone, ...rest } = all;
      store.set(key, rest);
    }
  }
  const refsKey = JSON.stringify([base, userId]);
  for (const key of ['bookmarkRefs', 'reminderRefs', 'threadRefs']) {
    const all = store.get(key);
    if (all && typeof all === 'object' && Object.hasOwn(all, refsKey)) {
      const { [refsKey]: _gone, ...rest } = all;
      store.set(key, rest);
    }
  }
}

/** Google 연결 토큰 칸의 이름(main.mjs 의 google key 와 같음) */
export const googleKeyOf = (base, userId) => `${base}|${userId}`;

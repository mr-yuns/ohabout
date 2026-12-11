// 이 Mac 의 데이터 폴더(신규는 ~/Library/Application Support/ohabout)를 정하고, 예전 이름의 폴더(…/협업방)가 있으면 옮깁니다.
// 로그인 토큰·방 서버 주소·방마다 고른 폴더와 AI 세션 번호(config.json), 내 AI 기록(private/), 내 AI 에 붙인 파일(ai-files/),
// 화면에 쓰던 글(Local Storage)이 모두 이 폴더 안에 있어, 폴더째 옮기면 그대로 따라옵니다.
// electron 을 불러오지 않는 순수 함수라, 임시 폴더로 시험할 수 있습니다.
import { BRAND_NAME } from '../core/brand.mjs';
import { chmodSync, cpSync, existsSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

// 데이터 폴더 이름. 예전 이름의 폴더가 남아 있어도 읽지 않고 그대로 둡니다(새 서버에서 새로 시작).
export const DATA_DIR_NAME = 'ohabout';
export const OLD_DATA_DIR_NAME = '협업방'; // hangul-ok: on-disk folder/file names and the note written beside the old folder
// 복사로 옮긴 경우 옛 폴더에 남기는 표시 파일. 옛 폴더는 지우지 않습니다(데이터를 잃지 않는 쪽으로).
export const MOVED_MARK = 'ohabout으로 옮겼어요.txt'; // hangul-ok: on-disk folder/file names and the note written beside the old folder

// 새 폴더 안에 남기는 표시: 옛 폴더에서 옮겨 왔다는 것(그 뒤 옛 자리에 다시 생긴 폴더를 알아보는 데 씁니다).
export const MOVED_FROM_MARK = '.moved-from-old';
// 새 폴더 안에 남기는 표시: 다음에 켤 때 옛 폴더의 자료를 가져오라는 요청(로그인 화면의 "예전 자료 가져오기").
export const ADOPT_FLAG = '.adopt-old-on-start';

export class DataDirError extends Error {}

const hasToken = (dir) => {
  try {
    return !!JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).token;
  } catch {
    return false;
  }
};

/**
 * 새 폴더에는 로그인 정보가 없는데 옛 폴더에는 남아 있는지 봅니다(두 폴더가 다 있어 옛 자료를 보지 않게 된 경우).
 * 로그인 화면이 "예전 자료 가져오기"를 보여 줄지 정하는 데 씁니다.
 */
export function oldDataWaiting(appData, { oldName = OLD_DATA_DIR_NAME, newName = DATA_DIR_NAME } = {}) {
  const [old, next] = [join(appData, oldName), join(appData, newName)];
  return isDir(old) && isDir(next) && !existsSync(join(old, MOVED_MARK)) && !existsSync(join(next, MOVED_FROM_MARK)) && hasToken(old) && !hasToken(next);
}

/** 다음에 켤 때 옛 폴더의 자료를 가져오도록 표시를 남깁니다(지금 쓰는 새 폴더는 지우지 않고 옆으로 치워 둡니다). */
export function requestAdoptOld(appData, { newName = DATA_DIR_NAME } = {}) {
  writeFileSync(join(appData, newName, ADOPT_FLAG), new Date().toISOString(), { mode: 0o600 });
}

const markMoved = (dir, from) => {
  try { writeFileSync(join(dir, MOVED_FROM_MARK), JSON.stringify({ from, at: new Date().toISOString() }), { mode: 0o600 }); } catch {}
};

const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// 폴더 안의 파일 목록과 크기(복사가 빠짐없이 됐는지 견주는 데 씁니다). 심볼릭 링크는 따라가지 않습니다.
function listing(root) {
  const out = new Map();
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const key = rel ? `${rel}/${name}` : name;
      const st = lstatSync(full);
      if (st.isDirectory()) walk(full, key);
      else out.set(key, st.isFile() ? st.size : -1);
    }
  };
  walk(root, '');
  return out;
}

/**
 * 데이터 폴더를 정합니다. 앱이 다른 무엇(설정 읽기, 창 열기)을 하기 전에 한 번 부릅니다.
 * - 새 폴더가 있으면 그것을 씁니다(옛 폴더가 함께 있어도 새 폴더. 설치 스크립트가 먼저 옮겼거나, 옛 앱이 다시 만든 경우).
 *   · 옮겨 온 뒤에 옛 자리에 폴더가 다시 생겼어도(옛 앱을 다시 열어 쓴 경우) 건드리지 않습니다.
 *   · 로그인 화면에서 "예전 자료 가져오기"를 눌러 둔 경우에는 새 폴더를 옆으로 치우고 옛 폴더를 가져옵니다.
 * - 옛 폴더만 있으면 새 이름으로 옮깁니다. 이름 바꾸기가 안 되면 복사해서 견줘 본 뒤 새 폴더로 쓰고, 옛 폴더에는 표시만 남깁니다.
 *   옛 앱이 켜져 있으면 옮기지 않습니다(옮긴 뒤 옛 앱이 옛 자리에 로그인 정보를 다시 쓰게 되므로). 끄고 다시 열라고 알립니다.
 * - 옮기지 못하면 DataDirError 를 던집니다. 빈 새 폴더를 만들어 시작하지 않습니다(그러면 다음부터 옛 자료를 찾지 않게 됩니다).
 * @param {{ oldAppRunning?: () => boolean }} [opts] oldAppRunning: 옛 이름의 앱이 지금 켜져 있는지 알려 주는 함수
 * @returns {{ path: string, state: 'existing'|'fresh'|'renamed'|'copied'|'adopted' }}
 */
export function prepareDataDir(appData, { oldName = OLD_DATA_DIR_NAME, newName = DATA_DIR_NAME, rename = renameSync, oldAppRunning = () => false } = {}) {
  const next = join(appData, newName);
  const old = join(appData, oldName);
  if (isDir(next)) {
    // "예전 자료 가져오기": 지금 새 폴더는 지우지 않고 옆으로 치운 뒤, 옛 폴더를 새 이름으로 가져옵니다.
    if (existsSync(join(next, ADOPT_FLAG))) {
      try { rmSync(join(next, ADOPT_FLAG), { force: true }); } catch {}
      if (isDir(old) && !oldAppRunning()) {
        const aside = join(appData, `${newName}.replaced-${new Date().toISOString().replace(/[:.]/g, '-')}`);
        try {
          rename(next, aside);
          try {
            rename(old, next);
          } catch (e) {
            rename(aside, next); // 가져오지 못했으면 원래대로
            throw e;
          }
          markMoved(next, old);
          return { path: next, state: 'adopted' };
        } catch {}
      }
      return { path: next, state: 'existing' };
    }
    // 옮겨 온 뒤 옛 자리에 폴더가 다시 생겨 있어도(옛 앱을 다시 열어 쓴 경우) 건드리지 않습니다.
    // 옛 앱으로 돌아가 쓰는 사람의 로그인과 방별 설정을 끊지 않기 위해서입니다. 다 옮긴 뒤 옛 폴더를 지우는 것은 사람이 합니다.
    return { path: next, state: 'existing' };
  }
  if (existsSync(next)) throw new DataDirError(t('main.dataDir.somethingIsntFolderWhere', { next }));
  if (!isDir(old)) return { path: next, state: 'fresh' };
  if (oldAppRunning()) throw new DataDirError(t('main.dataDir.closePreviousAppThen'));
  // 복사하다 멈춘 흔적이 있으면 지우고 다시 합니다.
  for (const name of readdirSync(appData)) {
    if (name.startsWith(`${newName}.moving-`)) { try { rmSync(join(appData, name), { recursive: true, force: true }); } catch {} }
  }
  try {
    rename(old, next); // 같은 디스크 안에서는 한 번에 바뀝니다(중간 상태가 없음).
    markMoved(next, old);
    return { path: next, state: 'renamed' };
  } catch {}
  // 이름을 바꾸지 못하면: 옆에 복사 → 파일 목록·크기를 견줌 → 새 이름으로 바꿈 → 옛 폴더에 표시를 남김(지우지 않음)
  const temp = join(appData, `${newName}.moving-${process.pid}`);
  try {
    cpSync(old, temp, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    const [from, to] = [listing(old), listing(temp)];
    for (const [key, size] of from) {
      if (to.get(key) !== size) throw localError(t('main.dataDir.copiedFileDoesntMatch', { key }));
    }
    chmodSync(temp, 0o700);
    markMoved(temp, old);
    renameSync(temp, next);
  } catch (e) {
    try { rmSync(temp, { recursive: true, force: true }); } catch {}
    throw new DataDirError(t('main.dataDir.couldntMoveOldData', { old, next, e: e?.message || '' }).trim());
  }
  try {
    writeFileSync(join(old, MOVED_MARK), `이 폴더의 내용은 ${next}에 복사해 옮겼어요(${new Date().toISOString()}).\n${BRAND_NAME}은 이제 새 폴더만 사용해요. 새 앱에서 로그인과 작업 공간 기록이 그대로 보이면 이 폴더는 지워도 돼요.\n`, { mode: 0o600 }); // hangul-ok: on-disk folder/file names and the note written beside the old folder
  } catch {}
  return { path: next, state: 'copied' };
}

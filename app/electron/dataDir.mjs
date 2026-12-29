// 이 Mac 의 데이터 폴더(~/Library/Application Support/ohabout)를 정합니다. 다른 이름의 폴더는 읽지도 옮기지도 않아요.
// 로그인 토큰·방 서버 주소·방마다 고른 폴더와 AI 세션 번호(config.json), 내 AI 기록(private/), 내 AI 에 붙인 파일(ai-files/),
// 화면에 쓰던 글(Local Storage)이 모두 이 폴더 안에 있어요.
// electron 을 불러오지 않는 순수 함수라, 임시 폴더로 시험할 수 있습니다.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '../core/i18n/index.mjs';

export const DATA_DIR_NAME = 'ohabout';

export class DataDirError extends Error {}

const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * 데이터 폴더를 정합니다. 앱이 다른 무엇(설정 읽기, 창 열기)을 하기 전에 한 번 부릅니다.
 * 폴더가 있으면 그대로 쓰고(existing), 없으면 자리만 알려 줘요(fresh, 만드는 것은 Electron).
 * 그 자리에 폴더가 아닌 것이 있으면 덮어쓰지 않고 DataDirError 를 던집니다.
 * @returns {{ path: string, state: 'existing'|'fresh' }}
 */
export function prepareDataDir(appData, { newName = DATA_DIR_NAME } = {}) {
  const next = join(appData, newName);
  if (isDir(next)) return { path: next, state: 'existing' };
  if (existsSync(next)) throw new DataDirError(t('main.dataDir.somethingIsntFolderWhere', { next }));
  return { path: next, state: 'fresh' };
}

// macOS 가 앱마다 따로 허용을 묻는 홈의 폴더(데스크탑·문서·다운로드). 이 아래를 읽기만 해도 "…폴더의 파일에 접근하려고 합니다" 창이 뜹니다.
// 앱을 켤 때 목록을 그리려고 미리 확인하지 않고(그 폴더가 아직 있는지 등), 사용자가 실제로 그 폴더를 쓸 때만 읽습니다.
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const DIRS = ['Desktop', 'Documents', 'Downloads'];

/** 이 경로가 허용을 묻는 폴더(또는 그 아래)인지 */
export function askingDir(path, home = homedir()) {
  if (typeof path !== 'string' || !path) return false;
  const p = resolve(path).toLowerCase();
  return DIRS.some((d) => { const base = join(resolve(home), d).toLowerCase(); return p === base || p.startsWith(`${base}/`); });
}

/** 있는지 확인하되, 허용을 묻는 폴더는 확인하지 않고 있다고 봅니다(실제로 쓸 때 다시 확인합니다). */
export const existsQuietly = (path, exists, home = homedir()) => askingDir(path, home) || exists(path);

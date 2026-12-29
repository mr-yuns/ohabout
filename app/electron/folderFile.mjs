// "조사한 곳"·"참고 자료"에 적힌 파일을 이 방에 고른 폴더에서 찾습니다(미리보기용).
// 경로는 다른 사람의 AI 가 적은 글일 수도 있으므로 믿지 않습니다: 링크를 모두 풀어서 고른 폴더 안의 파일인지 보고,
// 비밀값이 들 수 있는 파일(.env·키 파일 등, 내 AI 가 읽지 못하게 막는 것과 같은 규칙)은 열지 않습니다.

import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isSensitivePath } from './ai/sensitive.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const FOLDER_PREVIEW_MAX = 20 * 1024 * 1024;

/** "src/a.js:42" · "src/a.js:10-20" 을 경로와 줄 번호로 나눕니다. */
export function splitLine(raw) {
  const m = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(String(raw ?? '').trim());
  const line = m[2] ? Number(m[2]) : 0;
  return { path: m[1], line, end: m[3] ? Math.max(line, Number(m[3])) : line };
}

/**
 * @returns {{ abs: string, rel: string, size: number, line: number, end: number }}
 */
export function folderFile(folder, raw) {
  if (!folder) throw localError(t('main.folderFile.chooseReferenceFolderFirst'));
  const { path, line, end } = splitLine(raw);
  if (!path || /[\u0000-\u001f]/.test(path)) throw localError(t('main.folderFile.filePathIsntValid'));
  let root;
  try { root = realpathSync.native(folder); } catch { throw localError(t('main.folderFile.couldntFindReferenceFolder')); } // 채널·다이렉트 메시지·에이전트 작업이 함께 써서 종류 없이
  if (isSensitivePath(path)) throw localError(t('main.folderFile.fileMayContainSecrets'));
  let abs;
  // .native 는 디스크에 적힌 실제 이름을 돌려줍니다. JS 판은 입력 철자를 그대로 돌려줘서, 맥이 같은 글자로 보는 ſ(→s)·대소문자로
  // .ſſh/id_rſa 처럼 적으면 비밀값 판정을 피해 .ssh/id_rsa 가 열립니다.
  try { abs = realpathSync.native(resolve(root, path)); } catch { throw localError(t('main.folderFile.fileIsntReferenceFolder')); }
  const rel = relative(root, abs);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw localError(t('main.folderFile.filesOutsideReferenceFolder'));
  if (isSensitivePath(rel)) throw localError(t('main.folderFile.fileMayContainSecrets'));
  const st = statSync(abs);
  if (!st.isFile()) throw localError(t('main.folderFile.isntFileSoCant'));
  if (st.size > FOLDER_PREVIEW_MAX) throw localError(t('main.folderFile.fileTooLargePreview'));
  return { abs, rel, size: st.size, line, end };
}

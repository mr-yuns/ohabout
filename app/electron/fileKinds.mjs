import { t } from '../core/i18n/index.mjs';
// 파일 이름으로 보는 종류 판단(순수 로직). 메인 프로세스와 화면이 함께 씁니다.

// 첨부 목록과 확대 미리보기에서 쓰는 이미지의 최대 긴 변(px).
export const THUMB_EDGE = 1280;
export const FULL_EDGE = 4096;

// 두 번 누르면 실행되거나 설치가 시작되는 종류
const EXECUTABLE_EXT = new Set(['command', 'tool', 'terminal', 'app', 'pkg', 'mpkg', 'dmg', 'iso', 'img', 'sparseimage', 'sparsebundle', 'cdr', 'toast', 'sh', 'bash', 'zsh', 'csh', 'fish', 'scpt', 'scptd', 'applescript', 'workflow', 'action', 'osax', 'jar', 'py', 'rb', 'pl', 'php', 'js', 'mjs', 'exe', 'bat', 'cmd', 'ps1', 'vbs', 'msi', 'com', 'scr', 'webloc', 'inetloc', 'url', 'fileloc', 'prefpane', 'qlgenerator', 'saver', 'kext', 'plugin', 'bundle', 'dylib', 'so', 'mobileconfig', 'configprofile', 'terminal', 'itermcolors', 'shortcut']);

/** 받은 파일 이름이 실행될 수 있는 종류인지 봅니다(이름 끝의 빈칸·점, 대소문자를 정리한 뒤). */
export function executableKind(name) {
  const clean = String(name || '').normalize('NFKC').replace(/[​-‏‪-‮⁦-⁩]/g, '').trim().replace(/[.\s]+$/, '');
  const m = /\.([A-Za-z0-9]{1,16})$/.exec(clean);
  const ext = m ? m[1].toLowerCase() : '';
  return EXECUTABLE_EXT.has(ext) ? ext : '';
}

// 방에 붙일 수 없는 종류: 실행되거나 설치가 시작되는 파일. 글로 읽는 소스 코드(.py·.js 등)는 붙일 수 있습니다.
const SOURCE_EXT = new Set(['py', 'rb', 'pl', 'php', 'js', 'mjs']);

/** 방 첨부로 막는 종류이면 그 확장자, 아니면 빈 글자. */
export function blockedAttachKind(name) {
  const ext = executableKind(name);
  return ext && !SOURCE_EXT.has(ext) ? ext : '';
}

/** 막는 파일이면 보여 줄 안내 문장, 아니면 빈 글자. */
export function blockedAttachNotice(name) {
  const ext = blockedAttachKind(name);
  return ext ? t('main.fileKinds.cantAttachedBecauseIts', { name: String(name), ext }) : '';
}

export function pickProblem(entries, { maxBytes, maxFiles, free = maxFiles }) {
  const mb = `${Math.round(maxBytes / 1024 / 1024)}MB`;
  const names = (list) => list.map((e) => e.name).join(', ');
  const unreadable = entries.filter((e) => !e.readable);
  if (unreadable.length) return t('main.fileKinds.cantReadNothingUploaded', { names: names(unreadable) });
  const blocked = entries.filter((e) => blockedAttachKind(e.name));
  if (blocked.length) return t('main.fileKinds.cantAttachedBecauseIts2', { names: names(blocked) });
  const big = entries.filter((e) => e.size > maxBytes);
  if (big.length) return t('main.fileKinds.overSoWasntUploaded', { names: names(big), mb });
  if (entries.length > free) return t(free < maxFiles ? 'main.fileKinds.tooManyRemaining' : 'main.fileKinds.tooManyChoose', { maxFiles, free: Math.max(0, free) });
  return '';
}

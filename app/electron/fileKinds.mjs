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
  return ext ? `${String(name)} 파일은 실행될 수 있는 종류(.${ext})라 첨부할 수 없어요.` : '';
}

export function pickProblem(entries, { maxBytes, maxFiles, free = maxFiles }) {
  const mb = `${Math.round(maxBytes / 1024 / 1024)}MB`;
  const names = (list) => list.map((e) => e.name).join(', ');
  const unreadable = entries.filter((e) => !e.readable);
  if (unreadable.length) return `${names(unreadable)} 파일을 읽을 수 없어요. 아무것도 올리지 않았어요.`;
  const blocked = entries.filter((e) => blockedAttachKind(e.name));
  if (blocked.length) return `${names(blocked)} 파일은 실행 파일이라 첨부할 수 없어요.`;
  const big = entries.filter((e) => e.size > maxBytes);
  if (big.length) return `${names(big)} 파일이 ${mb}를 넘어 올리지 않았어요.`;
  if (entries.length > free) return `파일은 한 번에 ${maxFiles}개까지 보낼 수 있어요. ${free < maxFiles ? `${Math.max(0, free)}개만 더 첨부할 수 있어요.` : `${maxFiles}개까지만 선택해 주세요.`}`;
  return '';
}

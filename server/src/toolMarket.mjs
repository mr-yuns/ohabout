// 회사 도구 마켓플레이스의 Git 주소 확인. 저장소는 서버가 받지 않고 회사 사람 각자의 Mac 이 그 Mac 의 git 로그인으로 받아요.
// 받는 꼴은 앱(app/electron/tools/format.mjs 의 gitUrl)과 같아야 해요: 여기서 받은 주소를 앱이 버리면 목록에 나오지 않아요.

/** https·ssh·git@호스트:경로 주소만. 로그인 정보가 든 주소, 옵션처럼 읽히는 글은 받지 않아요 → 고친 주소 | '' */
export function toolMarketUrl(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 500 || /[\s\0\\'"`$<>|;]/.test(s) || s.startsWith('-')) return '';
  const scp = /^([\w.-]+)@([\w.-]+):(?!\/\/)([\w./~+-]+)$/.exec(s);
  if (scp) return scp[2].startsWith('-') || scp[3].startsWith('-') ? '' : s;
  let u;
  try { u = new URL(s); } catch { return ''; }
  if (!['https:', 'ssh:'].includes(u.protocol) || u.password || (u.protocol === 'https:' && u.username) || !u.hostname || u.hostname.startsWith('-') || u.search || u.pathname.length < 2) return '';
  u.hash = '';
  return u.href.replace(/\/+$/, '');
}

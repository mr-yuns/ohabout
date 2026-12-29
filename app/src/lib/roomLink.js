// 방의 참고 링크(이 방의 일에 참고할 주소. 한 줄에 하나씩 여러 개, 종류는 정하지 않음): 검사는 메인 프로세스와 같은 파일(electron/roomLink.mjs),
// 보여 줄 모양은 주소의 모양으로 정합니다(lib/linkKind.js 로 알아보면 "Jira 티켓 ABC-1234"처럼 짧게, 모르면 호스트+경로 앞부분).
import { linkKind } from './linkKind.js';

export { LINK_MAX, LINKS_MAX, LINKS_TEXT_MAX, cleanLink, cleanLinks, linkList } from '../../electron/roomLink.mjs';

const SHORT_MAX = 48;

/** @returns {{ label: string, title: string }} label: 종류 이름(모르면 ''), title: 짧은 값 */
export function linkView(url) {
  const k = linkKind(url);
  if (k) return { label: k.label, title: k.title };
  let u;
  try { u = new URL(String(url)); } catch { return { label: '', title: String(url || '') }; }
  const short = `${u.host}${u.pathname.replace(/(?<!\/)\/+$/, '')}${u.search}`;
  return { label: '', title: short.length > SHORT_MAX ? `${short.slice(0, SHORT_MAX - 1)}…` : short };
}

// 초대 링크를 macOS 공유 메뉴(메일·메시지 등)로 넘겨요. 화면에서 받은 주소라 이 앱이 만드는 초대 주소일 때만 열고, 주소에는 비밀값이 있어 기록하지 않아요.
import { inviteTokenFromUrl, makeInviteLink } from '../core/inviteLinks.mjs';

/** server: 지금 연결된 서버의 주소. link: { url, line(누가 어디로 초대했는지 한 줄), x, y(누른 단추 아래, 화면 배율 전 값) } → 메뉴를 열었으면 true */
export function popupInviteShare({ ShareMenu, window, zoom = 1, server }, link) {
  const token = inviteTokenFromUrl(link?.url, server);
  if (!window || !token || link.url !== makeInviteLink(token, server)) return false;
  const line = typeof link.line === 'string' ? link.line.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  const at = [link.x, link.y].every((n) => Number.isFinite(n) && n >= 0) ? { x: Math.round(link.x * zoom), y: Math.round(link.y * zoom) } : {};
  // 한 글로 넘겨요: 글과 주소를 나누면 하나만 받는 앱이 있어요
  new ShareMenu({ texts: [line ? `${line}\n${link.url}` : link.url] }).popup({ window, ...at });
  return true;
}

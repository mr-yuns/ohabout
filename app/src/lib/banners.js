// 입력칸 위에 뜨는 안내 줄: 어떤 줄을 보일지(상태 + 접은 기록 → 보일 목록)와 접은 기록의 저장.
//   dismissible: 해야 할 일을 권하는 안내(폴더 다시 고르기 같은 권유·팁). 오른쪽 × 로 접을 수 있고,
//                접으면 그 방에서 그 종류의 안내는 다시 뜨지 않습니다(기능은 내 AI 창 머리글의 AI 이름을 누르면 나오는 창에 남음).
//   "AI를 정해 주세요"(ai-setup) 안내는 없앴습니다(기본 AI로 시작). 예전에 접어 둔 기록은 "일부러 안 씀"의 표시로만 읽습니다(lib/roomAi.js).
//   !dismissible: 지금 글을 쓸 수 없거나 못 읽는 이유를 알리는 상태 줄(열쇠 기다림, 보관된 방)과, 처리하면 저절로 사라지는 확인 요청.
//                 × 가 없고, 접은 기록이 있어도 항상 보입니다.
// 순서가 급한 순서예요. 한꺼번에 여럿이면 맨 앞 하나만 보여요(topBanner). 그것이 끝나거나 접으면 다음 것이 나와요.
//   guide-retry: 방금 누른 채널 지침 저장이 안 됨. 접은 것을 기억하지 않아요(닫으면 그 알림만 사라짐, Room.jsx).
export const BANNER_KINDS = {
  'guide-retry': { dismissible: false },
  'key-wait': { dismissible: false },
  archived: { dismissible: false },
  folder: { dismissible: true },
  'ai-draft': { dismissible: false },
};

/** 방마다·계정마다·서버마다 나누는 저장 범위(입력칸 초안의 키 규칙과 같은 순서). */
export const roomScope = (serverUrl, userId, roomId) => `${serverUrl}:${userId}:${roomId}`;
export const bannerKey = (scope, kind) => `banner:${scope}:${kind}`;

const defaultStore = () => { try { return globalThis.localStorage || null; } catch { return null; } };

/** 상태(kind 마다 true/false)와 접은 종류 목록으로 알릴 안내 목록을 만듭니다. 순서는 BANNER_KINDS 의 순서. */
export function activeBanners(active, dismissed = []) {
  const folded = new Set(dismissed);
  return Object.keys(BANNER_KINDS)
    .filter((kind) => active?.[kind] && !(BANNER_KINDS[kind].dismissible && folded.has(kind)))
    .map((kind) => ({ kind, dismissible: BANNER_KINDS[kind].dismissible }));
}

/** 입력칸 위에 보일 안내 하나(없으면 null). 띠가 겹쳐 쌓이지 않게 가장 급한 것만 보여요. */
export const topBanner = (active, dismissed = []) => activeBanners(active, dismissed)[0] || null;

/** 이 방에서 접어 둔 안내 종류 목록. */
export function loadDismissed(scope, store = defaultStore()) {
  const out = [];
  for (const kind of Object.keys(BANNER_KINDS)) {
    if (!BANNER_KINDS[kind].dismissible) continue;
    try { if (store?.getItem(bannerKey(scope, kind)) === '1') out.push(kind); } catch { /* 저장소를 못 읽으면 접지 않은 것으로 */ }
  }
  return out;
}

/** 접을 수 있는 종류만 기억합니다(접을 수 없는 종류는 무시). */
export function dismissBanner(scope, kind, store = defaultStore()) {
  if (!BANNER_KINDS[kind]?.dismissible) return false;
  try { store?.setItem(bannerKey(scope, kind), '1'); return true; } catch { return false; }
}

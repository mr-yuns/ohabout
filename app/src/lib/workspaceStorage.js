// 작업 공간의 목록·보임 상태(lib/workspace.js)를 이 Mac 의 계정마다 저장합니다(어느 목록·어느 책상이 보이는지와 나란히 놓은 자리·비율만).
// 손상된 값은 읽을 때 처음 값으로 바로잡습니다.
import { initialWork, LISTS, RATIO_MAX, RATIO_MIN } from './workspace.js';

const PREFIX = 'workspace:v1:';

export const workspaceStorageKey = (server, userId) => (server && userId ? `${PREFIX}${encodeURIComponent(server)}:${userId}` : '');
export const isWorkspaceStorageKey = (key) => key.startsWith(PREFIX);

export function savedWorkspace(input) {
  const base = initialWork();
  if (!input || typeof input !== 'object' || Array.isArray(input)) return base;
  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  const ratio = Number.isFinite(input.ratio) ? Math.min(RATIO_MAX, Math.max(RATIO_MIN, input.ratio)) : base.ratio;
  return {
    // 옛 목록 값 'chat'(채팅 목록 하나이던 때)은 홈으로 읽어요. 저장 키 버전은 그대로예요.
    list: input.list === 'chat' ? 'home' : pick(input.list, LISTS, base.list),
    show: pick(input.show, ['chat', 'agent', 'both'], base.show),
    first: pick(input.first, ['chat', 'agent'], base.first),
    dir: pick(input.dir, ['columns', 'rows'], base.dir), // 좌우·상하 배치
    ratio,
  };
}

export function readWorkspace(key, storage) {
  try {
    if (key) {
      const raw = (storage || window.localStorage).getItem(key);
      if (raw) return savedWorkspace(JSON.parse(raw));
    }
  } catch { /* 쓸 수 없는 저장소나 잘린 값이면 처음 값으로 엽니다. */ }
  return initialWork();
}

export function writeWorkspace(key, state, storage) {
  if (!key) return;
  try {
    const target = storage || window.localStorage;
    const base = initialWork();
    const same = Object.keys(base).every((k) => base[k] === state[k]);
    if (same) target.removeItem(key);
    else target.setItem(key, JSON.stringify(savedWorkspace(state)));
  } catch { /* 공간이 모자라도 화면은 그대로 씁니다. */ }
}

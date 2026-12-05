import { inviteTokenFromUrl, pendingInvite } from '@core/inviteLinks.mjs';

const STORE_KEY = 'pendingInvite';

export const EMPTY_INVITE = { pending: false, busy: false, problem: '' };

// 앱 실행 URL과 실행 중 받은 URL을 함께 봅니다. 늦게 돌아온 실행 URL은 방금 받은 초대를 덮지 않습니다.
export function listenInviteUrls(App, open) {
  if (!App) return () => {};
  let active = true;
  let opened = false;
  const sub = Promise.resolve(App.addListener('appUrlOpen', ({ url }) => {
    if (active && open(url)) opened = true;
  })).catch(() => null);
  Promise.resolve(App.getLaunchUrl()).then((launch) => {
    if (active && !opened) open(launch?.url);
  }).catch(() => {});
  return () => {
    active = false;
    sub.then((listener) => listener?.remove()).catch(() => {});
  };
}

// 토큰은 화면 상태에 실지 않습니다. 가입 승인을 기다리는 동안 앱을 닫아도 보호 저장소에서 다시 읽습니다.
export function createInviteFlow(room, onChange) {
  let token = null;
  let revision = 0;
  let busy = false;
  let problem = '';
  let storage = Promise.resolve();
  const publish = () => onChange({ pending: !!token, busy, problem });

  function save(next) {
    const value = next && JSON.stringify({ token: next, at: Date.now() });
    storage = storage.then(() => value ? room.secure.set(STORE_KEY, value) : room.secure.remove(STORE_KEY)).catch(() => {});
  }

  function replace(next) {
    token = next;
    revision++;
    problem = '';
    save(next);
    publish();
  }

  return {
    async restore() {
      const before = revision;
      const stored = await room.secure.get(STORE_KEY).catch(() => null);
      if (!stored || before !== revision) return;
      try { token = pendingInvite(JSON.parse(stored)); } catch { token = null; }
      if (!token) save(null);
      publish();
    },

    open(url) {
      const next = inviteTokenFromUrl(url);
      if (!next) return false;
      if (next !== token) replace(next);
      return true;
    },

    dismiss() {
      if (!busy && token) replace(null);
    },

    async accept(userId, onJoined) {
      if (!token || !room.user || room.user.id !== userId || busy || problem === 'invalid_invite') return;
      const start = revision;
      const epoch = room.epoch;
      const isCurrent = () => revision === start && room.epoch === epoch && room.user?.id === userId;
      let joined;
      busy = true;
      problem = '';
      publish();
      try {
        const { roomId, spaceId } = await room.api('POST', '/api/invite-links/accept', { token });
        if (!Number.isSafeInteger(roomId) || roomId <= 0 || !Number.isSafeInteger(spaceId) || spaceId <= 0) throw new Error();
        if (isCurrent()) joined = { roomId, spaceId };
      } catch (error) {
        if (isCurrent()) problem = error?.code === 'invalid_invite' ? 'invalid_invite' : 'retry';
      } finally {
        busy = false;
        if (joined) replace(null);
        else publish();
      }
      if (joined) onJoined(joined);
    },

    async switchAccount(userId, { logout = false } = {}) {
      if (!token || !room.user || room.user.id !== userId || busy) return;
      const start = revision;
      busy = true;
      publish();
      try {
        if (logout) await room.logout();
        else await room.park();
        if (revision === start) problem = '';
      } catch (error) {
        if (revision === start && error?.code === 'not_remembered') problem = 'logout';
        else if (revision === start) problem = 'switch';
      } finally {
        busy = false;
        publish();
      }
    },
  };
}

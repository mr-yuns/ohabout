import { inviteProblem, inviteTokenFromUrl, pendingInvite } from '@core/inviteLinks.mjs';

const STORE_KEY = 'pendingInvite';

// pending: 물어볼 초대가 있음 · quiet: 로그인 화면이 바로 들어간다고 알려서 묻지 않고 참여하는 중 · problem: core/inviteLinks.mjs inviteProblem, switch·logout 은 계정을 바꾸지 못함 · title: 채널 이름(알면) · naming: 이름을 묻는 중이라 시트를 잠깐 미룸 · note: 서버가 알려 준 까닭(403)
export const EMPTY_INVITE = { pending: false, quiet: false, busy: false, problem: '', note: '' };
const NAME_WAIT_MS = 800;
const FINAL = new Set(['ended', 'account', 'unknown', 'refused']); // 이 계정으로는 다시 눌러도 같은 것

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
  let note = '';
  let title = '';
  let naming = false;
  let promised = false; // 로그인 화면이 "로그인하면 바로 들어가요"라고 알렸는지
  let left = null; // 계정을 바꾸려고 떠난 사람: 그대로 돌아오면 묻지 않고 참여하지 않아요
  let owner = null; // busy·problem 의 주인(사용자 번호)
  let turn = 0; // 세대: 사람이나 링크가 바뀌면 올라가고, 앞 세대의 늦은 답은 아무것도 건드리지 않아요
  let storage = Promise.resolve();
  const publish = () => onChange({ pending: !!token || problem === 'ended', quiet: promised, busy, problem, note, ...(title ? { title } : {}), ...(naming ? { naming } : {}) });

  function save(next) {
    const value = next && JSON.stringify({ token: next, at: Date.now(), server: room.serverUrl });
    storage = storage.then(() => value ? room.secure.set(STORE_KEY, value) : room.secure.remove(STORE_KEY)).catch(() => {});
  }

  function reset() {
    turn++;
    busy = false;
    problem = '';
    note = '';
    title = '';
    naming = false;
  }

  // 들어가기 전에 보일 채널 이름. 시트가 뜬 뒤 줄이 끼어들지 않게, 이름을 받을 때까지(길어도 NAME_WAIT_MS) 시트를 미뤄요. 모르면(끝난 링크·옛 서버) 이름 없이 보여요
  async function name() {
    const mine = token, user = room.user?.id, run = turn;
    if (!mine || !user || !room.inviteTitle || FINAL.has(problem)) return;
    const show = (got = '') => {
      clearTimeout(timer);
      if (run !== turn) return;
      naming = false;
      if (got && token === mine && room.user?.id === user) title = got;
      publish();
    };
    const timer = setTimeout(show, NAME_WAIT_MS);
    if (!problem) { naming = true; publish(); }
    show(await room.inviteTitle(mine).catch(() => ''));
  }

  function replace(next) {
    reset();
    token = next;
    revision++;
    left = null;
    if (!next || room.user) promised = false; // 로그인한 채 새로 받은 링크는 물어봐요
    save(next);
    publish();
    void name();
  }

  return {
    async restore() {
      const before = revision;
      const stored = await room.secure.get(STORE_KEY).catch(() => null);
      if (!stored || before !== revision) return;
      let saved = null;
      try { saved = JSON.parse(stored); } catch {}
      if (!pendingInvite(saved)) save(null);
      token = pendingInvite(saved, Date.now(), room.serverUrl); // 다른 서버에 연결했을 때 받은 초대는 묻지 않아요
      publish();
      void name();
    },

    open(url) {
      const next = inviteTokenFromUrl(url, room.serverUrl);
      if (!next) return false;
      if (next !== token) replace(next);
      return true;
    },

    dismiss() {
      if (!busy && (token || problem)) replace(null);
    },

    /** 로그인 화면이 초대받은 채널에 바로 들어간다고 알렸어요. 앞 계정에서 있던 일(거절·끝나지 않은 요청)은 여기서 끝나요 */
    promise() {
      if (!token) return;
      reset();
      promised = true;
      publish();
    },

    /** 로그인이 끝남: 그 화면에서 로그인한 계정이면 묻지 않고 참여하고, 어떤 까닭으로든 참여하지 못하면 초대 시트를 보여요 */
    async enter(userId, onJoined) {
      if (!token) { if (problem) replace(null); return; } // 앞 계정에서 끝난 것으로 드러난 초대
      if (owner !== userId) reset();
      else if (busy) return;
      owner = userId;
      const run = turn;
      const go = promised && left !== userId;
      left = null;
      try {
        if (go) await this.accept(userId, onJoined);
      } finally {
        // 시작하지 못했어도 조용한 채로 두지 않아요
        if (run === turn) { promised = false; publish(); void name(); }
      }
    },

    async accept(userId, onJoined) {
      if (!token || !room.user || room.user.id !== userId || busy || FINAL.has(problem)) return;
      const run = turn;
      const epoch = room.epoch;
      const isCurrent = () => run === turn && room.epoch === epoch && room.user?.id === userId;
      let joined;
      owner = userId;
      busy = true;
      problem = '';
      note = '';
      publish();
      try {
        const { roomId, spaceId } = await room.api('POST', '/api/invite-links/accept', { token });
        if (!Number.isSafeInteger(roomId) || roomId <= 0 || !Number.isSafeInteger(spaceId) || spaceId <= 0) throw new Error();
        if (isCurrent()) joined = { roomId, spaceId };
      } catch (error) {
        if (isCurrent()) {
          problem = inviteProblem(error);
          if (error?.status === 403) note = error.message || '';
          if (problem === 'ended') { token = null; save(null); } // 다시 쓸 수 없는 링크라 남겨 두지 않아요. 까닭은 닫을 때까지 보여요
        }
      }
      if (run !== turn) return;
      busy = false;
      promised = false;
      if (joined) replace(null);
      else publish();
      if (joined) onJoined(joined);
    },

    async switchAccount(userId, { logout = false } = {}) {
      if (!token || !room.user || room.user.id !== userId || busy) return;
      const run = turn;
      owner = userId;
      busy = true;
      left = userId; // 로그인 화면이 먼저 떠서 세대가 바뀔 수 있어 떠나기 전에 적어요
      publish();
      let failed = '';
      try {
        if (logout) await room.logout();
        else await room.park();
      } catch (error) {
        failed = error?.code === 'not_remembered' ? 'logout' : 'switch';
      }
      if (run !== turn) return;
      busy = false;
      problem = failed;
      note = '';
      if (failed) left = null;
      publish();
    },
  };
}

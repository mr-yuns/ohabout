// 스레드 모아 보기: 내가 관련된 스레드(원글을 썼거나, 답글을 달았거나, 답글에서 나를 멘션함)를 서버·계정별로 이 Mac 에 적어 둡니다.
// 방·스레드 번호만 저장합니다(본문 저장 금지, 북마크와 같은 원칙). 알림 목록의 새 답글 스레드는 폰과 같은 방 서버 API(GET /api/my-threads/unread)에서 받고,
// 이 기록은 그 목록에서 이 Mac 이 숨긴 스레드(끊은 표시)를 걸러 내는 데만 씁니다(hidden).
// 팔로우 끊기(off)는 목록에서만 뺍니다. 표시를 남겨 두어, 남이 단 답글만으로는 다시 들어오지 않고 내가 답글을 달거나 멘션되면 다시 들어옵니다.
import { roomNo, idNo } from './ipcGuard.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
import { KeptWrite } from './keptWrite.mjs';

const KEY = 'threadRefs';
const MAX = 500; // 따라가는 스레드는 계정마다 이만큼. 앞이 최근 활동이라, 넘치면 뒤(가장 오래 활동이 없던 것)부터 버립니다.
const OFF_MAX = 500; // 끊은 표시는 따로 이만큼(따라가는 스레드에 밀려 지워지면 끊은 스레드가 다시 돌아오므로). 넘치면 가장 오래 끊은 것부터 버립니다.

const valid = (r) => r && Number.isSafeInteger(r.roomId) && r.roomId > 0 && Number.isSafeInteger(r.threadId) && r.threadId > 0;

/**
 * 받은 글들에서 내가 관련된 스레드 원글 번호를 찾습니다. strong: 내가 단 답글이거나 나를 멘션한 답글(끊은 스레드도 다시 따라감).
 * - 답글(threadId 있음): 내가 썼거나, 나를 멘션했거나, 서버가 알린 followers(원글 작성자·먼저 답글 단 사람)에 내가 있으면
 * - 원글(thread 요약 있음): 내가 원글을 썼고 답글이 있거나, 답글 단 사람(participants)에 내가 있으면
 * @returns {Array<{ roomId: number, threadId: number, strong: boolean }>}
 */
export function relatedThreads(messages, userId) {
  const out = new Map();
  const add = (m, threadId, strong) => {
    if (!Number.isSafeInteger(m.roomId) || m.roomId <= 0 || !Number.isSafeInteger(threadId) || threadId <= 0) return;
    const key = `${m.roomId}:${threadId}`;
    out.set(key, { roomId: m.roomId, threadId, strong: !!out.get(key)?.strong || strong });
  };
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || m.deleted) continue;
    if (m.threadId) {
      const strong = m.authorId === userId || (m.meta?.mentions || []).includes(userId);
      if (strong || (m.followers || []).includes(userId)) add(m, m.threadId, strong);
    } else if (m.thread?.count > 0 && (m.authorId === userId || (m.thread.participants || []).includes(userId))) add(m, m.id, false);
  }
  return [...out.values()];
}

export class Threads {
  // onLost: 목록에서 뺀 것을 적지 못함(디스크가 가득 참. 앱을 끌 때까지는 그대로 빠져 있음)
  constructor({ store, session, onLost }) {
    Object.assign(this, { store, session });
    this.kept = new KeptWrite({ store, key: KEY, onLost });
  }

  scope() {
    const session = this.session();
    if (!session?.userId) throw localError(t('main.app.signUse'));
    return JSON.stringify([session.serverUrl, session.userId]);
  }

  /** 끊은 표시(off)까지 포함한 모든 기록 */
  refs() {
    const refs = this.store.get(KEY)?.[this.scope()];
    return Array.isArray(refs) ? refs.filter(valid).map((r) => ({ ...r })) : [];
  }

  /**
   * 받은 글에서 찾은 스레드를 적습니다. live: 방금 올라온 글(실시간 이벤트)이면 true. 채널·스레드를 읽은 응답과 지난 글 채우기는 false.
   * 끊은 스레드는 방금 내가 답글을 달았거나 멘션된 때(live && strong)만 다시 따라갑니다. 바뀌었으면 true(순서만 바뀐 것은 false).
   * 기록은 최근 활동 순입니다: 방금 올라온 글의 스레드는 맨 앞으로, 읽은 응답·지난 글 채우기로 처음 찾은 스레드는 맨 뒤에 붙입니다.
   */
  note(found, { live = false } = {}) {
    if (!this.session()?.userId || !found?.length) return false;
    const scope = this.scope();
    const refs = this.refs();
    let changed = false;
    let moved = false;
    for (const { roomId, threadId, strong } of found) {
      const at = refs.findIndex((r) => r.roomId === roomId && r.threadId === threadId);
      const had = refs[at];
      if (!had) { refs[live ? 'unshift' : 'push']({ roomId, threadId }); changed = true; continue; }
      if (had.off && live && strong) { delete had.off; changed = true; }
      if (live && !had.off && at > 0) { refs.splice(at, 1); refs.unshift(had); moved = true; }
    }
    if (changed || moved) this.#write(scope, refs);
    return changed;
  }

  /** 팔로우 끊기: 목록에서 뺍니다(남이 단 답글로는 다시 들어오지 않게 표시를 남김). */
  unfollow(rawRoom, rawThread) {
    const roomId = roomNo(rawRoom);
    const threadId = idNo(rawThread, 'threadNo');
    const scope = this.scope();
    const refs = this.refs().filter((r) => r.roomId !== roomId || r.threadId !== threadId);
    refs.unshift({ roomId, threadId, off: true });
    return this.#write(scope, refs, `${roomId}:${threadId}`);
  }

  /** 이 Mac 의 목록에서 숨긴 스레드(끊은 표시). 알림 목록은 방 서버의 새 답글 스레드(GET /api/my-threads/unread)에서 이것만 걸러 내요. */
  hidden() {
    if (!this.session()?.userId) return [];
    return this.refs().filter((r) => r.off).map(({ roomId, threadId }) => ({ roomId, threadId }));
  }

  /** 1:1 대화 나가기·방 정리: 이 방의 upTo 번호까지의 원글에 달린 스레드 기록(끊은 표시 포함)을 지웁니다. 로그인 전이거나 지운 것이 없으면 null. */
  dropRoom(roomId, upTo = Infinity) {
    if (!this.session()?.userId) return null;
    const scope = this.scope();
    const refs = this.refs();
    const next = refs.filter((r) => r.roomId !== roomId || r.threadId > upTo);
    if (next.length === refs.length) return null;
    return this.#write(scope, next);
  }

  clear() {
    const all = { ...(this.store.get(KEY) || {}) };
    delete all[this.scope()];
    this.store.set(KEY, all);
  }

  // 따라가는 스레드와 끊은 표시를 따로 자릅니다(앞이 최근). 끊은 표시가 따라가는 스레드에 밀려 지워지지 않게.
  #write(scope, all, press) {
    const refs = [...all.filter((r) => !r.off).slice(0, MAX), ...all.filter((r) => r.off).slice(0, OFF_MAX)];
    this.kept.set({ ...(this.store.get(KEY) || {}), [scope]: refs }, press);
    return refs.map((r) => ({ ...r }));
  }
}

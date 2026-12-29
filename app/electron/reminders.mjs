// 다시 알림: 서버·계정별로 글 번호와 알릴 시각만 이 Mac 에 저장합니다. 본문은 저장하지 않습니다(북마크와 같은 원칙).
// 시각이 되면 메인이 macOS 알림을 띄우고(fired), 그 글은 "내 차례"의 다시 볼 것으로 남습니다. 내 차례에서 열면 지웁니다.
import { roomNo, idNo } from './ipcGuard.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
import { KeptWrite } from './keptWrite.mjs';

const KEY = 'reminderRefs';
const MAX = 200;
const MAX_AHEAD_MS = 366 * 864e5; // 1년 넘게 뒤의 시각은 받지 않습니다.
const PAST_SLACK_MS = 60e3; // 고르는 사이 지난 1분은 받아 줍니다(바로 알림).

const valid = (r) => r && Number.isSafeInteger(r.roomId) && r.roomId > 0 && Number.isSafeInteger(r.messageId) && r.messageId > 0
  && Number.isFinite(Date.parse(r.at));

export class Reminders {
  // onLost: 걸거나 지운 것을 적지 못함(디스크가 가득 참. 앱을 끌 때까지는 그대로 알림)
  constructor({ store, session, onLost }) {
    Object.assign(this, { store, session });
    this.kept = new KeptWrite({ store, key: KEY, onLost });
  }

  scope() {
    const session = this.session();
    if (!session?.userId) throw localError(t('main.app.signUse'));
    return JSON.stringify([session.serverUrl, session.userId]);
  }

  refs() {
    const refs = this.store.get(KEY)?.[this.scope()];
    return Array.isArray(refs) ? refs.filter(valid).map((r) => ({ ...r })) : [];
  }

  /** 글 하나에 알릴 시각을 걸거나(at: ISO 시각) 지웁니다(at: null). 같은 글에는 하나만 둡니다. */
  set(rawRoom, rawMessage, rawThread, at, now = Date.now()) {
    const roomId = roomNo(rawRoom);
    const messageId = idNo(rawMessage, 'messageNo');
    const threadId = rawThread == null ? null : idNo(rawThread, 'threadNo');
    const scope = this.scope();
    const all = this.refs(), here = (r) => r.roomId === roomId && r.messageId === messageId;
    const refs = all.filter((r) => !here(r));
    if (at != null) {
      const ms = typeof at === 'string' ? Date.parse(at) : NaN;
      if (!Number.isFinite(ms) || ms < now - PAST_SLACK_MS || ms > now + MAX_AHEAD_MS) throw localError(t('main.app.reminderTimeIsntValid'));
      if (refs.length >= MAX) throw localError(t('main.reminders.setReminders', { max: MAX }));
      refs.push({ roomId, messageId, threadId, at: new Date(ms).toISOString(), fired: false });
    }
    // 이미 알린 것은 내 차례에서 열 때 지워져요: 적지 못해도 다시 볼 것에 남을 뿐이라 조용히
    return this.#write(scope, refs, at != null || all.some((r) => here(r) && !r.fired) ? `${roomId}:${messageId}` : '');
  }

  /** 아직 알리지 않은 것 가운데 가장 이른 시각(밀리초). 없으면 null. */
  next() {
    const times = this.refs().filter((r) => !r.fired).map((r) => Date.parse(r.at));
    return times.length ? Math.min(...times) : null;
  }

  /** 시각이 된 것을 알린 것으로 표시하고, 이번에 알릴 것을 돌려줍니다. */
  fireDue(now = Date.now()) {
    const scope = this.scope();
    const refs = this.refs();
    const due = refs.filter((r) => !r.fired && Date.parse(r.at) <= now);
    if (!due.length) return [];
    for (const r of due) r.fired = true;
    this.#write(scope, refs);
    return due;
  }

  /** 1:1 대화 나가기·방 정리: 이 방의 upTo 번호까지의 글에 건 알림을 지웁니다. 로그인 전이거나 지운 것이 없으면 null. */
  dropRoom(roomId, upTo = Infinity) {
    if (!this.session()?.userId) return null;
    const scope = this.scope();
    const refs = this.refs();
    const next = refs.filter((r) => r.roomId !== roomId || r.messageId > upTo);
    if (next.length === refs.length) return null;
    return this.#write(scope, next);
  }

  clear() {
    const all = { ...(this.store.get(KEY) || {}) };
    delete all[this.scope()];
    this.store.set(KEY, all);
  }

  #write(scope, refs, press) {
    this.kept.set({ ...(this.store.get(KEY) || {}), [scope]: refs }, press);
    return refs.map((r) => ({ ...r }));
  }
}

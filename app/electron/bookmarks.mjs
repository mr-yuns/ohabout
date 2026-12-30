// 북마크에는 서버·계정별 메시지 번호만 저장합니다. 본문은 기존 암호화 보관소를 거쳐 읽습니다.
// 내 다른 기기와 같게 맞추는 일은 core/bookmarkSync.mjs 가 합니다(서버에도 번호와 때만 있음).
import { roomNo, idNo } from './ipcGuard.mjs';
import { goneRoom, unnamed } from '../core/roomTerms.mjs';
import { t } from '../core/i18n/index.mjs';
import { botFields } from '../core/botName.mjs';
import { previewFields } from '../core/l10n.mjs';
import { goneError } from '../core/connection.mjs';
import { BookmarkSync, readBookmarked } from '../core/bookmarkSync.mjs';
import { localError } from './localError.mjs';

export class Bookmarks {
  // roomOf: 방 번호 → 메인이 기억하는 방 상태(종류 dm 이 있음, 모르면 null). 대체 이름의 "채널"/"다이렉트 메시지"(core/roomTerms.mjs)
  // onChange: 다른 기기에서 바뀐 목록(화면에 알림) · onLost: 누른 것을 올리지도 이 Mac 에 적지도 못함(디스크가 가득 참. 앱을 끌 때까지는 store 가 메모리에 들고 있음)
  constructor({ store, request, session, online = () => true, localMessage = () => null, roomOf = () => null, onChange = () => {}, onLost, waits }) {
    Object.assign(this, { store, request, session, online, localMessage, roomOf });
    this.generation = 0;
    this.revisions = new Map();
    this.sync = new BookmarkSync({
      read: (scope) => this.store.get('bookmarkRefs')?.[scope],
      write: (scope, rows) => this.store.set('bookmarkRefs', { ...(this.store.get('bookmarkRefs') || {}), [scope]: rows }),
      saved: () => this.store.saved?.() ?? false,
      api: (method, path, body) => this.request(method, path, body),
      scope: () => (this.session()?.userId ? this.scope() : ''),
      online: () => this.online(), onChange, onLost, waits,
    });
  }

  scope() {
    const session = this.session();
    if (!session?.userId) throw localError(t('main.app.signUse'));
    return JSON.stringify([session.serverUrl, session.userId]);
  }

  assertCurrent(scope, generation = this.generation) {
    if (generation !== this.generation) throw localError(t('main.bookmarks.statusChangedSoRequest'));
    if (this.scope() !== scope) throw localError(t('main.bookmarks.accountChangedSoRequest'));
  }

  refs() {
    this.scope(); // 로그인 전이면 오류
    return this.sync.refs();
  }

  async set(rawRoom, rawMessage, on) {
    const roomId = roomNo(rawRoom);
    const messageId = idNo(rawMessage, 'messageNo');
    const scope = this.scope();
    const generation = this.generation;
    this.assertCurrent(scope, generation);
    const key = JSON.stringify([scope, roomId, messageId]);
    const revision = (this.revisions.get(key) || 0) + 1;
    this.revisions.set(key, revision);
    const press = this.sync.press(roomId, messageId);
    let threadId = null;
    if (on) {
      let message;
      if (!this.online()) message = this.localMessage({ roomId, messageId });
      else {
        try {
          ({ message } = await this.request('GET', `/api/rooms/${roomId}/messages/${messageId}`));
        } catch (error) {
          if (error.code !== 'offline') throw error;
          message = this.localMessage({ roomId, messageId });
        }
      }
      this.assertCurrent(scope, generation);
      if (this.revisions.get(key) !== revision) return this.refs();
      if (!message || message.deleted || message.locked) throw localError(t('main.bookmarks.messagesWereDeletedCant'));
      threadId = message.threadId || null;
    }
    return this.sync.set(roomId, messageId, !!on, threadId, press);
  }

  async list() {
    const scope = this.scope();
    const generation = this.generation;
    this.assertCurrent(scope, generation);
    const refs = this.refs();
    if (!this.online()) return refs.map(ref => this.cached(ref));
    let active, archived;
    try {
      [active, archived] = await Promise.all([this.request('GET', '/api/rooms'), this.request('GET', '/api/rooms?archived=1')]);
    } catch (error) {
      this.assertCurrent(scope, generation);
      if (error.code !== 'offline') throw error;
      return refs.map(ref => this.cached(ref));
    }
    const rooms = [...(active.rooms || []), ...(archived.rooms || [])];
    this.assertCurrent(scope, generation);
    const joined = new Map(rooms.filter(r => r.joined).map(r => [r.id, r]));
    const read = await readBookmarked((method, path) => this.request(method, path), refs.filter(ref => joined.has(ref.roomId)));
    const result = refs.map(ref => {
      const room = joined.get(ref.roomId);
      if (!room) return { ...ref, roomTitle: goneRoom(rooms.find(r => r.id === ref.roomId) || this.roomOf(ref.roomId), t), unavailable: true };
      const { message, error } = read(ref);
      if (!error) {
        if (!message || message.deleted || message.locked) return { ...ref, roomTitle: room.title, unavailable: true };
        return { ...ref, threadId: message.threadId || ref.threadId, roomTitle: room.title, body: message.body || message.meta?.title || t('main.app.messageAttachment'), authorName: message.authorName, ...botFields(message), createdAt: message.createdAt, kind: message.kind, ...previewFields(message) }; // botFields: 봇 글이면 봇 이름·별칭, kind·previewFields: 화면이 보는 사람 언어로 다시 그릴 재료(core/l10n.mjs)
      }
      if (error.code === 'offline') return this.cached(ref);
      if (!goneError(error)) return { ...ref, roomTitle: room.title, failed: true }; // 서버 오류: 지워진 것이 아니라 지금 못 받은 것(화면이 다시 읽기를 줌)
      return { ...ref, roomTitle: room.title, unavailable: true };
    });
    this.assertCurrent(scope, generation);
    return result;
  }

  cached(ref) {
    const message = this.localMessage(ref);
    return message ? { ...ref, ...message, offline: true } : { ...ref, roomTitle: unnamed(this.roomOf(ref.roomId), t), offline: true, unavailable: true };
  }

  /** 1:1 대화 나가기·나간 채널: 이 방의 upTo 번호까지의 글에 단 북마크를 이 Mac 의 목록에서 빼고 남은 목록을 돌려줍니다. 뺄 것이 없거나 로그인 전이면 null. */
  dropRoom(roomId, upTo) { return this.sync.hide(roomId, upTo); }

  /** 서버에 연결됨: 다른 기기와 맞춥니다. */
  connected() { return this.sync.connected(); }
  /** 다른 기기에서 바뀜(bookmarks.changed) */
  heard(items) { this.sync.heard(items); }

  invalidate() {
    this.generation += 1;
    this.revisions.clear();
  }

  clear() {
    const scope = this.scope();
    this.invalidate();
    const all = { ...(this.store.get('bookmarkRefs') || {}) };
    delete all[scope];
    this.store.set('bookmarkRefs', all);
  }
}

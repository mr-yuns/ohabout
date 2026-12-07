// 북마크에는 서버·계정별 메시지 번호만 저장합니다. 본문은 기존 암호화 보관소를 거쳐 읽습니다.
import { roomNo, idNo } from './ipcGuard.mjs';
import { goneRoom, unnamed } from '../core/roomTerms.mjs';
import { t } from '../core/i18n/index.mjs';
import { svcNameField } from '../core/botName.mjs';
import { previewFields } from '../core/l10n.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export class Bookmarks {
  // roomOf: 방 번호 → 메인이 기억하는 방 상태(종류 dm 이 있음, 모르면 null). 대체 이름의 "채널"/"다이렉트 메시지"(core/roomTerms.mjs)
  constructor({ store, request, session, online = () => true, localMessage = () => null, roomOf = () => null }) {
    Object.assign(this, { store, request, session, online, localMessage, roomOf });
    this.generation = 0;
    this.revisions = new Map();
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
    const scope = this.scope();
    const refs = this.store.get('bookmarkRefs')?.[scope];
    return Array.isArray(refs) ? refs.filter(r => Number.isSafeInteger(r.roomId) && r.roomId > 0 && Number.isSafeInteger(r.messageId) && r.messageId > 0).map(r => ({ ...r })) : [];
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
    const refs = this.refs().filter(r => r.roomId !== roomId || r.messageId !== messageId);
    if (on) refs.unshift({ roomId, messageId, threadId });
    return this.#write(scope, refs);
  }

  // 이 계정의 북마크 목록(글 번호만)을 저장합니다.
  #write(scope, refs) {
    this.store.set('bookmarkRefs', { ...(this.store.get('bookmarkRefs') || {}), [scope]: refs });
    return refs;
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
    const result = await Promise.all(refs.map(async ref => {
      const room = joined.get(ref.roomId);
      if (!room) return { ...ref, roomTitle: goneRoom(rooms.find(r => r.id === ref.roomId) || this.roomOf(ref.roomId), t), unavailable: true };
      try {
        const { message } = await this.request('GET', `/api/rooms/${ref.roomId}/messages/${ref.messageId}`);
        if (!message || message.deleted || message.locked) return { ...ref, roomTitle: room.title, unavailable: true };
        return { ...ref, threadId: message.threadId || ref.threadId, roomTitle: room.title, body: message.body || message.meta?.title || t('main.app.messageAttachment'), authorName: message.authorName, ...svcNameField(message), createdAt: message.createdAt, kind: message.kind, ...previewFields(message) }; // svcName: 서비스 봇 글이면 봇 이름, kind·previewFields: 화면이 보는 사람 언어로 다시 그릴 재료(core/l10n.mjs)
      } catch (error) {
        if (error.code === 'offline') return this.cached(ref);
        return { ...ref, roomTitle: room.title, unavailable: true };
      }
    }));
    this.assertCurrent(scope, generation);
    return result;
  }

  cached(ref) {
    const message = this.localMessage(ref);
    return message ? { ...ref, ...message, offline: true } : { ...ref, roomTitle: unnamed(this.roomOf(ref.roomId), t), offline: true, unavailable: true };
  }

  /** 1:1 대화 나가기: 이 방의 upTo 번호까지의 글에 단 북마크를 지우고 남은 목록을 돌려줍니다. 로그인 전이면 null. */
  dropRoom(roomId, upTo) {
    if (!this.session()?.userId) return null;
    const scope = this.scope();
    const refs = this.refs();
    const next = refs.filter((r) => r.roomId !== roomId || r.messageId > upTo);
    if (next.length === refs.length) return null;
    return this.#write(scope, next);
  }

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

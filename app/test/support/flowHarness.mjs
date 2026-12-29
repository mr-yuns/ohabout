import { flowStartText } from '../../core/flowStart.mjs';
import { t } from '../../core/i18n/index.mjs';
// 작업 흐름 시험용: 메모리 안의 가짜 방 서버와, 가짜 연결·가짜 AI 를 꽂은 실제 조정부(Orchestrator)를 만듭니다.
// 방 서버의 할 일·단계 넘기기·질문·답 규칙은 server/src/server.js 의 것을 필요한 만큼만 흉내 냅니다(잠그기·풀기는 없음: 조정부는 푼 값을 받음).
import { registerHooks } from 'node:module';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { advanceState, canActOnStage, claimOf, stageCovered, stageMode, stageResponded, stageResponders, taskCreator } from '../../electron/stageRoles.mjs';
import { sleep, until } from './until.mjs';

const iso = () => new Date().toISOString();

// 조정부가 불러오는 store.mjs 는 Electron 의 app 을 씁니다. 시험에서는 빈 것으로 바꿔 끼웁니다(실제 store 는 쓰지 않고 가짜를 주입함).
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'electron' ? { url: 'ohabout-test:electron', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    return url === 'ohabout-test:electron' ? { format: 'module', source: `export const app = { getPath: () => ${JSON.stringify(tmpdir())}, isPackaged: false };`, shortCircuit: true } : next(url, context);
  },
});
const { Orchestrator } = await import('../../electron/orchestrator.mjs');
const { MyStyle } = await import('../../electron/myStyle.mjs');
const { generateKeyPair } = await import('../../core/e2ee.mjs');

const refuse = (status, code, message, detail) => Object.assign(new Error(message), { status, code, ...(detail ? { detail } : {}) });
const copy = (v) => structuredClone(v);
export { sleep, until };

// The per-person sealed values (server.js user_sealed, /api/me/sealed): one table shared by every FakeServer that stands for the same server,
// so one person's style:mine is the same in every channel. Bodies stay sealed (the app seals them with the person's key); puts lists every PUT.
export class FakeSealed {
  constructor() {
    this.rows = new Map(); // `${userId}:${key}` → { rev, body, updatedAt }
    this.puts = []; // { userId, key, baseRev }
  }
  handle(user, method, key, b = {}) {
    if (key !== 'style:mine') throw refuse(404, 'unknown_sealed', 'unknown sealed key');
    const id = `${user.id}:${key}`;
    const row = this.rows.get(id) || { rev: 0, body: null, updatedAt: null };
    if (method === 'GET') return { key, ...row };
    if (method !== 'PUT') throw refuse(404, 'not_found', `${method} ${key}`);
    this.puts.push({ userId: user.id, key, baseRev: b?.baseRev });
    const body = b?.body;
    if (!Number.isSafeInteger(b?.baseRev) || b.baseRev < 0) throw refuse(400, 'bad_rev', 'bad rev');
    if (typeof body !== 'string' || !body.startsWith(`s1.style.${b.baseRev + 1}.`)) throw refuse(400, 'bad_sealed', 'bad sealed');
    if (b.baseRev !== row.rev) throw refuse(409, 'stale', 'stale', { key, ...row });
    const next = { rev: row.rev + 1, body, updatedAt: iso() };
    this.rows.set(id, next);
    return { key, rev: next.rev, updatedAt: next.updatedAt };
  }
}

// 채널의 자동 진행(room.flow)을 적지 않은 시험의 값. 새 채널과 같이 꺼짐이에요. 자동 진행 자체를 보는 시험은 켬을 적어요
export const auto = { on: false };
/** 시험 하나를 자동 진행을 켠 채널과 꺼 둔 채널에서 한 번씩 돌려요(test 대신 씀) */
export const bothAuto = (test, states = [true, false]) => (name, ...rest) => {
  const fn = rest.pop();
  for (const on of states) test(`${name} (자동 진행 ${on ? '켬' : '꺼짐'})`, ...rest, async (t) => { auto.on = on; try { await fn(t); } finally { auto.on = false; } });
};
export class FakeServer {
  // roomId: this channel's number (several FakeServers with different numbers stand for different channels of one server).
  // sealed: the per-person sealed table (share one FakeSealed between channels of the same server).
  constructor({ stages, members, guide = '', link = '', title = '주문 취소 개선', flow = auto.on, createdBy = 0, roomId = 1, sealed = new FakeSealed() }) {
    this.sealed = sealed;
    // flow: 이 방에서 작업 흐름을 켰는지. stageSeq·stageAt: 지금 단계에 들어온 번호와 때(단계가 바뀔 때마다 새로)
    this.room = { id: roomId, title, kind: 'feature', stage: stages[0].id, stages, archived: false, aiGuide: guide, link, flow, stageSeq: 1, stageAt: iso(), createdBy, planRevision: 0,
      direction: null, directionRev: 0, directionBy: null, directionAt: null }; // channel direction (opened shape, as content.mjs openRoom returns it)
    // aiStatus: 앱이 알린 값(ai_status). 앱을 켜지 않은 구성원은 offline 입니다.
    // online: 앱이 연결돼 있는지. flowApp: 그 앱이 작업 흐름을 지원하는지(flow_capable 을 알린 앱).
    // flowAuto: 그 앱이 알린 "내 AI 참여" 값('on'·'off'·'unset', 알리지 않았으면 '')
    this.members = members.map((m) => ({ ai: 'claude', aiStatus: 'offline', disabled: false, flow: '', flowTaskId: null, flowAuto: '', online: false, flowApp: false, ...m }));
    this.tasks = [];
    this.notified = []; // 맡겼다는 알림(kind: 'assign')
    this.passes = []; // "이 단계에서 할 일 없음" 표시 { roomId, stageId, userId, userName, note, byAi }
    this.messages = [];
    // 원자적 작업 완료 API의 영속 전송 번호를 흉내 냅니다. 번호는 사용자·방별로 격리합니다.
    this.taskCompletions = new Map();
    this.taskWaits = new Map();
    this.planReceipts = new Map();
    this.failPlan = null;
    this.seq = 0;
    this.apps = new Map(); // userId → 조정부
    this.flowSent = []; // 받은 flow_status
    this.failQuestions = null; // 질문 올리기를 이 오류로 거절
    this.requests = [];
    this.directionAnswers = []; // [{ userId, rev, rows, note, at }] (opened shape)
    this.directionPuts = []; // accepted PUT /direction bodies { userId, baseRev, direction }
    this.directionLines = []; // the "everyone agreed" system lines { userId, rev }
    this.decisions = []; // decision rows (opened shape, as content.mjs openDecision returns them): consult answers and closes
  }

  attach(userId, orch) {
    this.apps.set(userId, orch);
  }
  detach(userId) {
    this.apps.delete(userId);
  }
  broadcast(event, data) {
    if (this.planEvents) { this.planEvents.push([event,copy(data)]); return; }
    for (const orch of this.apps.values()) queueMicrotask(() => orch.onEvent(this.room.id, event, copy(data)).catch(() => {}));
  }
  /** 방의 AI 지침(기획)을 올리거나 고칩니다. */
  setGuide(text) {
    this.room.aiGuide = text;
    this.room.planRevision += 1;
    this.broadcast('room.changed', this.room);
  }
  /** 방의 기준 링크를 넣거나 고칩니다. */
  setLink(url) {
    this.room.link = url;
    this.room.planRevision += 1;
    this.broadcast('room.changed', this.room);
  }
  /** 방의 작업 흐름을 켜거나 끕니다. */
  setFlow(on) {
    this.room.flow = !!on;
    if (on) this.room.stageAt = new Date().toISOString(); // 기다리는 시간만 지금부터 다시 셈
    this.broadcast('room.changed', this.room);
  }
  /** 단계에 들어옵니다(손으로 단계를 바꾸거나 되돌릴 때도). */
  enter(stageId) {
    Object.assign(this.room, { stage: stageId, stageSeq: this.room.stageSeq + 1, stageAt: new Date().toISOString() });
    this.broadcast('room.changed', this.room);
  }
  member(userId) {
    return this.members.find((m) => m.userId === userId);
  }
  stageNow() {
    return this.room.stages.find((s) => s.id === this.room.stage);
  }
  messageOut(m) {
    const replies = this.messages.filter((x) => x.threadId === m.id);
    return copy({ ...m, thread: replies.length ? { count: replies.length, lastId: replies.at(-1).id } : null });
  }
  /** 사람이 쓴 글(스레드 댓글이면 threadId). */
  humanPost(userId, body, { threadId = null, replyTo = null } = {}) {
    return this.post(userId, { kind: 'chat', body, threadId, ...(replyTo ? { meta: { replyTo } } : {}) });
  }

  /** The author edits a message (bodyRev goes up, like server.js editMessage). */
  editPost(id, body) {
    const msg = this.messages.find((x) => x.id === id);
    Object.assign(msg, { body: String(body), bodyRev: (msg.bodyRev || 0) + 1, editedAt: iso() });
    this.broadcast('message.updated', this.messageOut(msg));
    return msg;
  }
  /** The author deletes a message (the body goes away). */
  deletePost(id) {
    const msg = this.messages.find((x) => x.id === id);
    Object.assign(msg, { body: '', deleted: true });
    this.broadcast('message.updated', this.messageOut(msg));
    return msg;
  }

  post(userId, b) {
    // 같은 clientId 로 다시 보내면 같은 글(서버의 postedMessages 처럼, 한 번만 만듦)
    this.clientIds ||= new Map();
    const had = b.clientId ? this.clientIds.get(`${userId}:${b.clientId}`) : null;
    if (had) return { messages: [this.messageOut(had)], repeated: true };
    const me = this.member(userId);
    const kind = b.kind || 'chat';
    const m = {
      id: ++this.seq, roomId: this.room.id, kind, authorId: userId, authorName: me.name, authorIsAi: !!b.asAi, authorRole: me.role, targetUserId: null, targetName: null,
      parentId: b.parentId || null, threadId: b.threadId || null, body: String(b.body || ''), ...(b.l10n ? { l10n: b.l10n } : {}), meta: {}, deleted: false, bodyRev: 0, createdAt: new Date().toISOString(),
    };
    if (kind === 'question') {
      if (this.failQuestions) throw this.failQuestions;
      const target = this.member(b.targetUserId);
      if (!target) throw refuse(400, 'bad_target', '질문받을 사람을 골라 주세요.');
      if (target.userId === userId) throw refuse(400, 'self_question', '나에게는 질문할 수 없어요.');
      m.targetUserId = target.userId;
      m.targetName = target.name;
      m.meta = { needsDecision: !!b.meta?.needsDecision, ...(typeof b.meta?.dueAt === 'string' ? { dueAt: b.meta.dueAt } : {}) };
      if (Array.isArray(b.targetUserIds) && b.targetUserIds.length > 1) m.meta.targets = b.targetUserIds.map((id) => ({ userId: id, name: this.member(id).name }));
      // Consult (content.mjs: top-level b.consult, only on a person's single-target question that needs a decision). The fake keeps the opened shape.
      if (b.consult !== undefined) {
        const c = b.consult;
        if (b.asAi || !b.meta?.needsDecision || m.meta.targets || !c?.issue || !Array.isArray(c.options) || c.options.length < 2 || c.options.length > 3) throw refuse(400, 'bad_consult', '협의 요청의 모양이 맞지 않아요.');
        m.meta.consult = copy(c);
      }
    }
    if (kind === 'ai_draft') {
      const q = this.messages.find((x) => x.id === b.parentId && x.kind === 'question');
      if (!q) throw refuse(400, 'no_question', '답할 질문을 찾을 수 없어요.');
      if (this.messages.some((x) => x.kind === 'ai_draft' && x.parentId === q.id && x.authorId === userId) && !b.meta?.redraft) throw refuse(409, 'answered', '이 질문에는 이미 답이 올라가 있어요.');
      m.targetUserId = q.authorId;
      m.meta = { title: b.meta?.title || '', sources: b.meta?.sources || '' };
    }
    if (kind === 'chat' && b.meta?.replyTo) m.meta = { replyTo: b.meta.replyTo };
    // 봇 호출 답·넘기기 카드(3b): 서버처럼 봇 글에만, 처음 상태는 ask. 풀린 값(제목·요약)을 그대로 둬요(잠그기 없음).
    if (kind === 'chat' && b.asAi && b.meta?.aiMentionReplyTo) Object.assign(m.meta, { aiMentionReplyTo: b.meta.aiMentionReplyTo, ...(b.meta.botRequestBy ? { botRequestBy: b.meta.botRequestBy } : {}) });
    if (kind === 'chat' && b.meta?.botHandoff) {
      if (!b.asAi || !b.meta.aiMentionReplyTo) throw refuse(400, 'bad_bot_handoff', '넘기기 카드는 봇을 부른 메시지에 봇이 답할 때만 붙일 수 있어요.');
      m.meta.botHandoff = { state: 'ask', ...(b.meta.botHandoff.open ? { open: true } : {}), title: b.meta.botHandoff.title, summary: b.meta.botHandoff.summary || '', ...(Array.isArray(b.meta.botHandoff.prints) ? { prints: b.meta.botHandoff.prints } : {}) };
    }
    if (kind === 'chat' && b.meta?.botHandoffOf !== undefined) {
      const card = this.messages.find((x) => x.id === b.meta.botHandoffOf);
      if (!card || card.deleted || card.authorId !== userId || !card.authorIsAi) throw refuse(409, 'handoff_gone', '넘기기 카드를 찾을 수 없어요.');
      if (card.meta.botHandoff?.state !== 'accepted') throw refuse(409, `handoff_${card.meta.botHandoff?.state || 'none'}`, '넘기지 않은 카드예요.');
      m.meta.botHandoffOf = card.id;
      card.meta.botHandoff = { ...card.meta.botHandoff, state: 'done', result: m.id };
    }

    if (kind === 'ai_note') m.meta = { ...(b.meta?.shared ? { shared: true } : {}), ...(b.meta?.error ? { error: true } : {}), ...(b.meta?.replyTo ? { replyTo: b.meta.replyTo } : {}), ...(Number.isSafeInteger(b.meta?.completedTaskId) ? { completedTaskId: b.meta.completedTaskId } : {}) };
    if (kind === 'chat' && Number.isSafeInteger(b.meta?.completedTaskId)) Object.assign(m.meta, { shared: true, completedTaskId: b.meta.completedTaskId });
    // 봇이 다시 쓴 글에 접어 붙인 에이전트 원문(content.mjs: 맨 위 b.relay, 서버는 봇 글에만 받음). 가짜는 푼 모양 그대로 둬요.
    if (b.relay !== undefined) {
      if (!b.asAi || typeof b.relay?.original !== 'string' || !b.relay.original.trim()) throw refuse(400, 'bad_relay', '봇이 다시 쓴 글에 붙인 원문의 모양이 맞지 않아요.');
      m.meta.relay = { original: b.relay.original.trim() };
    }
    if (b.clientId) this.clientIds.set(`${userId}:${b.clientId}`, m);
    this.messages.push(m);
    this.broadcast('message.created', this.messageOut(m));
    return { messages: [this.messageOut(m)] };
  }

  /** 서버의 roomSnapshot othersEver 와 같은 판단: 만든 사람이 아니거나, 다른 구성원·다른 사람이 쓴 글·다른 사람이 맡거나 올린 할 일이 있음 */
  othersEver(userId) {
    return this.room.createdBy !== userId || this.members.some((m) => m.userId !== userId) || this.messages.some((m) => m.authorId !== userId)
      || this.tasks.some((t) => t.ownerId !== userId || taskCreator(t) !== userId);
  }
  tasksOut() {
    return copy([...this.tasks].sort((a, b) => a.order - b.order || a.id - b.id));
  }
  tasksChanged() {
    this.broadcast('tasks.changed', this.tasksOut());
    return { tasks: this.tasksOut() };
  }

  passesChanged() {
    this.broadcast('passes.changed', this.passes);
    return { passes: this.passes };
  }

  // Channel direction, like server.js directionAnswersOut / directionChanged (plaintext: the app gets opened values).
  // Each member's answers up to the current rev (the last 20 revs per member, newest first): rows unchanged since an earlier rev keep that agreement.
  directionAnswersOut() {
    const rev = this.room.directionRev || 0;
    const kept = this.directionAnswers.filter((a) => a.rev <= rev).sort((x, y) => y.rev - x.rev);
    return rev ? copy(kept.filter((a) => kept.filter((b) => b.userId === a.userId && b.rev > a.rev).length < 20)) : [];
  }
  directionChanged() {
    const out = { room: copy(this.room), answers: this.directionAnswersOut() };
    this.broadcast('direction.updated', out);
    return copy(out);
  }
  directionStale() {
    return refuse(409, 'stale', '그사이 방향이 바뀌었어요.', { directionRev: this.room.directionRev || 0, direction: copy(this.room.direction), directionKey: 0, directionBy: this.room.directionBy });
  }
  /** Puts a direction straight into the room (a direction someone posted earlier). */
  setDirection(rows, { by = 1, solo = false, ai = true } = {}) {
    const rev = (this.room.directionRev || 0) + 1;
    Object.assign(this.room, { direction: { rev, basis: null, rows: copy(rows), ai, solo, by }, directionRev: rev, directionBy: by, directionAt: iso() });
    return this.directionChanged();
  }

  // server.js answerConsult / closeConsultRoute, plaintext: the target alone answers (403 consult_not_target), the asker alone closes
  // (403 consult_not_asker), and one of the two wins (409 decided with the decision that won). The decision row and message carry the
  // opened choice, as content.mjs openDecision / openMessage give them.
  consultRoute(user, qid, action, b) {
    const me = this.member(user.id);
    if (!me) throw refuse(403, 'not_member', '이 방의 구성원만 쓸 수 있어요.');
    const q = this.messages.find((x) => x.id === qid && x.kind === 'question' && x.meta?.consult);
    if (!q) throw refuse(404, 'no_message', '메시지를 찾을 수 없어요.');
    if (action === 'answer' && (q.meta.targets || q.targetUserId !== user.id)) throw refuse(403, 'consult_not_target', '이 요청은 받은 사람만 답할 수 있어요.');
    if (action === 'close' && q.authorId !== user.id) throw refuse(403, 'consult_not_asker', '요청을 보낸 사람만 닫을 수 있어요.');
    const done = this.decisions.find((d) => d.questionId === qid);
    // The answer route's 409 carries no decision; the close route's 409 carries the decision that won (server.js).
    if (done || q.meta.closed) throw refuse(409, 'decided', done?.outcome === 'chosen' ? '이미 판정한 요청이에요.' : '닫힌 요청이에요.', action === 'close' ? { decision: copy(done || { outcome: 'closed' }) } : undefined);
    // The rev the addressee saw goes out as expectedRev (content.mjs fills in the current rev when the caller gives none): an edited
    // question gives 409 question_changed.
    if (action === 'answer' && b.expectedRev !== undefined && b.expectedRev !== (q.bodyRev || 0)) throw refuse(409, 'question_changed', '질문이 바뀌었어요.');
    const reqMeta = { questionId: qid, questionRev: q.bodyRev || 0, consult: true, askerId: q.authorId, decisionKind: 'tech', ...(q.meta.dueAt ? { dueAt: q.meta.dueAt } : {}) };
    const at = iso();
    const base = { roomId: this.room.id, authorName: me.name, authorIsAi: false, authorRole: me.role, threadId: null, deleted: false, bodyRev: 0, createdAt: at };
    const request = { ...base, id: ++this.seq, kind: 'decision_request', authorId: user.id, targetUserId: action === 'answer' ? user.id : q.targetUserId, parentId: qid, body: q.meta.consult.issue, meta: reqMeta };
    this.messages.push(request);
    if (action === 'close') {
      q.meta.closed = true;
      const decision = { id: this.decisions.length + 1, roomId: this.room.id, requestId: request.id, questionId: qid, outcome: 'closed', decidedBy: user.id, decidedByName: me.name, title: q.meta.consult.issue, note: '', decisionKind: 'tech', createdAt: at };
      this.decisions.push(decision);
      this.broadcast('message.created', this.messageOut(request));
      this.broadcast('message.updated', this.messageOut(q));
      return { decision: copy(decision) };
    }
    const choice = b.choice;
    const option = q.meta.consult.options.find((o) => o.label === choice);
    const note = String(b.note || '').trim();
    if (!(choice === 'other' ? note : option)) throw refuse(400, 'bad_consult', '협의 요청의 모양이 맞지 않아요.');
    const optionText = option?.text || '';
    const decision = { id: this.decisions.length + 1, roomId: this.room.id, requestId: request.id, questionId: qid, outcome: 'chosen', decidedBy: user.id, decidedByName: me.name, title: q.meta.consult.issue, note, choice, optionText, decisionKind: 'tech', createdAt: at };
    this.decisions.push(decision);
    // content.mjs openMessage drops meta.consult from a decision (it is a sealed-content key and is restored only for questions and requests).
    const { consult: _sealedOnly, ...decisionMeta } = reqMeta;
    const message = { ...base, id: ++this.seq, kind: 'decision', authorId: user.id, targetUserId: q.authorId, parentId: request.id, body: note || 'chosen', meta: { ...decisionMeta, outcome: 'chosen', requestId: request.id, title: q.meta.consult.issue, choice, optionText, note } };
    this.messages.push(message);
    this.broadcast('message.created', this.messageOut(request));
    this.broadcast('message.created', this.messageOut(message));
    return { request: this.messageOut(request), decision: copy(decision), message: this.messageOut(message) };
  }

  /** 그 사용자의 앱이 쓰는 연결(조정부의 connection 자리). */
  connect(user) {
    const server = this;
    const conn = {
      connected: true,
      send(payload) {
        if (payload.type === 'flow_capable') server.member(user.id).flowApp = true;
        if (payload.type === 'ai_status') {
          const m = server.member(user.id);
          if (m.aiStatus !== payload.status) {
            m.aiStatus = payload.status;
            server.broadcast('member.status', { userId: user.id, aiStatus: m.aiStatus });
          }
        }
        if (payload.type !== 'flow_status') return;
        const me = server.member(user.id);
        const flowAuto = ['on', 'off', 'unset'].includes(payload.auto) ? payload.auto : me.flowAuto;
        // flowSent 에는 흐름 상태가 바뀐 것만 적습니다(참여 값만 알린 것은 빼고).
        if (me.flow !== (payload.flow || '') || me.flowTaskId !== (payload.taskId ?? null) || flowAuto === me.flowAuto) server.flowSent.push({ userId: user.id, flow: payload.flow, taskId: payload.taskId ?? null });
        Object.assign(me, { flow: payload.flow || '', flowTaskId: payload.taskId ?? null, flowAuto, flowArrival: payload.arrival ?? '' });
        server.broadcast('member.flow', { userId: user.id, flow: payload.flow || '', flowTaskId: payload.taskId ?? null, flowAuto });
      },
      download: async () => Buffer.alloc(0),
      openRoom: (room) => room, // content.mjs openRoom: the fake server keeps values in plaintext
      api: async (method, path, body) => {
        await Promise.resolve();
        if (!conn.connected) throw refuse(0, 'offline', '연결되지 않았어요.');
        server.requests.push({ userId: user.id, method, path });
        return copy(server.handle(user, method, path, body ? copy(body) : body));
      },
    };
    return conn;
  }

  // 요청한 사람이 든 같은 역할 묶음(지금 단계)
  group(userId) {
    const stages = this.room.stages;
    return claimOf({ stage: this.stageNow(), members: this.members, tasks: this.tasks, stageSeq: this.room.stageSeq, userId, last: stages.at(-1).id === this.room.stage });
  }

  advance() {
    return advanceState({ room: { ...this.room, guide: !!this.room.aiGuide || !!this.room.link }, members: this.members, tasks: this.tasks, passes: this.passes, waitMs: this.waitMs, openMs: this.openMs });
  }

  handle(user, method, path, b = {}) {
    const me = this.member(user.id);
    let m;
    if ((m = /^\/api\/me\/sealed\/([a-z]{1,20}:[A-Za-z0-9_-]{1,64})$/.exec(path))) return this.sealed.handle(user, method, m[1], b);
    // The routes below are written for room 1; another channel number reads the same way.
    if (this.room.id !== 1) path = path.replace(new RegExp(`^/api/rooms/${this.room.id}(?=[/?]|$)`), '/api/rooms/1');
    if (method === 'GET' && path === '/api/rooms') return { rooms: [{ id: this.room.id, kind: this.room.kind, stage: this.room.stage, archived: false, joined: !!me, myRole: me?.role, myAi: me?.ai, ...(me?.agent ? { myAgent: me.agent } : {}), last: this.messages.length ? { id: this.messages[this.messages.length - 1].id } : null }] };
    if (method === 'GET' && path === '/api/my-turn') {
      if (!this.room.flow || !me) return { decisions: [], questions: [], waiting: [], stages: [], advances: [] };
      const stages = this.room.stages;
      const last = stages.at(-1).id === this.room.stage;
      const open = this.tasks.filter((t) => t.stageId === this.room.stage && ['todo', 'doing', 'waiting'].includes(t.status) && t.ownerId === user.id);
      const mine = stageResponders(this.stageNow(), this.members, last).includes(user.id) && (!stageCovered(user.id, this.stageNow(), { members: this.members, tasks: this.tasks, passes: this.passes, stageSeq: this.room.stageSeq, last }) || open.length > 0);
      const adv = this.advance();
      return {
        decisions: [], questions: [], waiting: [],
        stages: mine ? [{ type: 'stage', roomId: this.room.id, stageId: this.room.stage, judged: stageMode(this.stageNow(), this.members, last) === 'judged', tasks: this.tasks.filter((t) => t.stageId === this.room.stage && t.status !== 'dropped').length, myOpenTasks: open.length }] : [],
        advances: adv.ready && (adv.askIds.includes(user.id) || adv.open) ? [{ type: 'advance', roomId: this.room.id, stageId: this.room.stage }]
          : adv.until && (adv.opening || stageResponded(user.id, this.room.stage, this.room.stageSeq, this.tasks, this.passes)) ? [{ type: 'advance', pending: true, roomId: this.room.id, until: new Date(adv.until).toISOString() }] : [],
      };
    }
    // 구성원 줄 저장(server.js join): 역할·봇 플랫폼은 덮어쓰고 agent 칸은 보냈을 때만 바꿔요(orchestrator.syncAgentFlag·saveMine).
    if (method === 'POST' && path === '/api/rooms/1/join' && me) {
      Object.assign(me, { role: String(b.role || ''), ai: b.ai || 'none', ...(b.agent === 'on' || b.agent === 'off' ? { agent: b.agent } : {}) });
      return { now: iso(), room: { ...this.room }, members: this.members, me };
    }
    if (method === 'GET' && (path === '/api/rooms/1' || /^\/api\/rooms\/1\?limit=\d+$/.test(path))) return { now: iso(), room: { ...this.room, othersEver: this.othersEver(user.id) }, members: this.members, me, tasks: this.tasksOut(), passes: this.passes, messages: this.messages.filter((x) => !x.threadId).slice(-120).map((x) => this.messageOut(x)), decisions: this.decisions.map(({ questionId: _q, ...d }) => copy(d)), artifacts: [], directionAnswers: this.directionAnswersOut() };
    if (method === 'GET' && (m = /^\/api\/rooms\/1\?after=(\d+)$/.exec(path))) return { messages: this.messages.filter((x) => x.id > Number(m[1]) && !x.threadId).map((x) => this.messageOut(x)), hasNewer: false };
    // 앞·뒤 쪽 읽기(limit 포함): 서버의 messageWindow 처럼 방 본문의 글만, 한 쪽에 limit 개까지
    if (method === 'GET' && (m = /^\/api\/rooms\/1\?(before|after)=(\d+)&limit=(\d+)$/.exec(path))) {
      const at = Number(m[2]);
      const main = this.messages.filter((x) => !x.threadId);
      const side = m[1] === 'before' ? main.filter((x) => x.id < at).slice(-Number(m[3])) : main.filter((x) => x.id > at).slice(0, Number(m[3]));
      const more = m[1] === 'before' ? main.filter((x) => x.id < at).length > side.length : main.filter((x) => x.id > at).length > side.length;
      return { messages: side.map((x) => this.messageOut(x)), ...(m[1] === 'before' ? { hasMore: more } : { hasNewer: more }) };
    }
    if (method === 'GET' && path.startsWith('/api/rooms/1/question-activity?')) {
      // 기존 클라이언트 호환 경로도 흐름 전체 시험에서 실행합니다.
      throw refuse(404, 'not_found', '이 서버에는 질문별 답 조회가 없어요.');
    }
    if (method === 'GET' && (m = /^\/api\/rooms\/1\/plans\/sent\/([A-Za-z0-9_-]{8,64})$/.exec(path))) {
      const receipt = this.planReceipts.get(String(user.id) + ':1:' + m[1]);
      return { receipt: receipt ? copy(receipt) : null };
    }
    if (method === 'GET' && path === '/api/rooms/1/open-questions') {
      return { questions: this.messages.filter((x) => x.kind === 'question' && x.targetUserId === user.id && !this.messages.some((d) => d.kind === 'ai_draft' && d.parentId === x.id && d.authorId === user.id)).map((x) => this.messageOut(x)) };
    }
    if (method === 'GET' && (m = /^\/api\/rooms\/1\/messages\/(\d+)$/.exec(path))) {
      const msg = this.messages.find((x) => x.id === Number(m[1]));
      if (!msg) throw refuse(404, 'no_message', '메시지를 찾을 수 없어요.');
      return { message: this.messageOut(msg) };
    }
    // Batched originals for picked messages (server.js quote-originals): the messages as stored, for this room only.
    if (method === 'GET' && (m = /^\/api\/rooms\/1\/quote-originals\?ids=([\d,]+)$/.exec(path))) {
      const ids = m[1].split(',').map(Number);
      return { messages: this.messages.filter((x) => ids.includes(x.id)).map((x) => this.messageOut(x)) };
    }
    // A consult ends only by the target's answer or the asker's close (server.js consults/:qid/answer|close).
    if (method === 'POST' && (m = /^\/api\/rooms\/1\/messages\/(\d+)\/(close|claim)$/.exec(path)) && this.messages.find((x) => x.id === Number(m[1]))?.meta?.consult) {
      throw refuse(400, 'bad_consult', '협의 요청의 모양이 맞지 않아요.');
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/1\/consults\/(\d+)\/(answer|close)$/.exec(path))) return this.consultRoute(user, Number(m[1]), m[2], b || {});
    if (method === 'POST' && (m = /^\/api\/rooms\/1\/messages\/(\d+)\/close$/.exec(path))) {
      const msg = this.messages.find((x) => x.id === Number(m[1]));
      if (msg?.kind === 'question') msg.meta.closed = true;
      return { ok: true };
    }
    if (method === 'GET' && (m = /^\/api\/rooms\/1\/threads\/(\d+)(?:\?.*)?$/.exec(path))) {
      const root = this.messages.find((x) => x.id === Number(m[1]));
      return { root: this.messageOut(root), replies: this.messages.filter((x) => x.threadId === root.id).map((x) => this.messageOut(x)) };
    }
    if (method === 'GET' && (m = /^\/api\/rooms\/1\/messages\/sent\/([A-Za-z0-9_-]{8,64})$/.exec(path))) {
      const receipt = this.taskCompletions.get(`${user.id}:1:${m[1]}`);
      return { messages: receipt ? [this.messageOut(this.messages.find((message) => message.id === receipt.messageId))] : [] };
    }
    if (method === 'POST' && /^\/api\/rooms\/1\/messages\/\d+\/(claim|close)$/.test(path)) return { ok: true };
    // 넘기기 카드 상태(3b): 봇 주인만, ask 에서만(server.js 와 같은 규칙)
    if (method === 'PATCH' && (m = /^\/api\/rooms\/1\/messages\/(\d+)\/bot-handoff$/.exec(path))) {
      if (this.failHandoff) throw this.failHandoff;
      const card = this.messages.find((x) => x.id === Number(m[1]));
      if (!card || card.deleted) throw refuse(404, 'no_message', '메시지를 찾을 수 없어요.');
      if (!card.meta?.botHandoff) throw refuse(409, 'not_handoff', '넘기기 카드가 아니에요.');
      if (card.authorId !== user.id) throw refuse(403, 'not_bot_owner', '봇 주인만 넘길 수 있어요.');
      if (!['accepted', 'declined'].includes(b?.state) || (b.token !== undefined && (b.state !== 'accepted' || !/^[A-Za-z0-9_-]{16,64}$/.test(String(b.token))))) throw refuse(400, 'bad_bot_handoff', '넘기기 상태가 올바르지 않아요.');
      // 같은 시도 표로 다시 오면 accepted 여도 같은 결과(server.js 와 같음, F2)
      if (card.meta.botHandoff.state === 'accepted' && b.state === 'accepted' && b.token && card.meta.botHandoff.token === b.token) return { ok: true, state: 'accepted', repeated: true };
      if (card.meta.botHandoff.state !== 'ask') throw refuse(409, `handoff_${card.meta.botHandoff.state}`, '이미 처리한 카드예요.', { state: card.meta.botHandoff.state });
      card.meta.botHandoff = { ...card.meta.botHandoff, state: b.state, ...(b.token ? { token: b.token } : {}) };
      this.handoffPatches = [...(this.handoffPatches || []), { userId: user.id, id: card.id, state: b.state }];
      this.broadcast('message.updated', this.messageOut(card));
      return { ok: true, state: b.state };
    }
    if (method === 'POST' && path === '/api/rooms/1/messages') return this.post(user.id, b);
    if (method === 'GET' && path === '/api/rooms/1/tasks') return { tasks: this.tasksOut() };
    // 진행 단계를 끈 방에서는 할 일을 올리거나 바꿀 수 없음(server.js requireFlowRoom)
    if (method !== 'GET' && /^\/api\/rooms\/1\/(tasks|plans|stage)(\/|$)/.test(path) && (this.room.kind !== 'feature' || !this.room.stage)) throw refuse(400, 'no_stages', '진행 단계가 있는 채널에서만 할 수 있어요.');
    if (method === 'POST' && path === '/api/rooms/1/plans/approve') {
      if (!me) throw refuse(403, 'not_member', '이 방의 구성원만 쓸 수 있어요.');
      const clientId = String(b.clientId || '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) throw refuse(400, 'bad_client_id', '승인 번호가 올바르지 않아요.');
      const receiptKey = String(user.id) + ':1:' + clientId;
      const previous = this.planReceipts.get(receiptKey);
      if (previous) return { receipt: copy(previous), repeated: true };
      if (this.failPlan) throw this.failPlan;
      if (b.expectedStageId !== this.room.stage || b.expectedStageSeq !== this.room.stageSeq) {
        throw refuse(409, 'stage_changed', '진행 단계나 제안이 바뀌었어요.');
      }
      if (b.expectedPlanRevision !== this.room.planRevision) throw refuse(409, 'guide_changed', '채널 지침이 바뀌었어요.');
      const beforeTasks = this.tasks.length;
      const beforeMessages = this.messages.length;
      const beforeSeq = this.seq;
      const beforeNotified = this.notified.length;
      const beforePasses = this.passes;
      this.planEvents = [];
      try {
        if (b.items?.length) this.handle(user, 'POST', '/api/rooms/1/tasks', { items: b.items });
        let questions = 0;
        for (const question of b.questions || []) {
          const same = question.existingId && this.messages.find(msg => msg.id === question.existingId && msg.kind === 'question' && msg.targetUserId === question.to && !msg.meta.closed);
          if (same) continue;
          if (question.existingId) throw refuse(409, 'question_unavailable', '기존 질문을 볼 수 없어요.');
          this.post(user.id, { kind: 'question', asAi: question.asAi !== false, targetUserId: question.to, body: question.text, ...(question.asAi !== false && question.relay ? { relay: question.relay } : {}) });
          questions += 1;
        }
        const receipt = { tasks: (b.items || []).length, questions, reused: (b.questions || []).length - questions };
        this.planReceipts.set(receiptKey, receipt);
        const events = this.planEvents;
        this.planEvents = null;
        for (const [event,data] of events) this.broadcast(event,data);
        return { receipt };
      } catch (error) {
        this.tasks.splice(beforeTasks);
        this.messages.splice(beforeMessages);
        this.seq = beforeSeq;
        this.notified.splice(beforeNotified);
        this.passes = beforePasses;
        this.planEvents = null;
        throw error;
      }
    }
    if (method === 'POST' && path === '/api/rooms/1/tasks') {
      if (!me) throw refuse(403, 'not_member', '이 방의 구성원만 쓸 수 있어요.');
      for (const it of b.items) {
        if (!this.room.stages.some((s) => s.id === it.stageId)) throw refuse(400, 'bad_stage', '없는 진행 단계예요.');
        // 나눠 맡기: 지금 단계에서 같은 역할 구성원에게, 그 역할을 맡은 사람(아직 없으면 나)만
        const owner = it.ownerId ?? user.id;
        if (owner !== user.id) {
          const g = this.group(user.id);
          if (it.stageId !== this.room.stage || !g?.ids.includes(owner)) throw refuse(403, 'bad_owner', '지금 단계에서 같은 역할의 구성원에게만 맡길 수 있어요.');
          if (g.claimer !== null && g.claimer !== user.id) throw refuse(403, 'not_claimer', '이 단계를 맡은 사람만 다른 사람에게 맡길 수 있어요.');
          this.notified.push({ kind: 'assign', to: owner, from: me.name, title: it.title });
        }
        const top = Math.max(0, ...this.tasks.filter((t) => t.stageId === it.stageId).map((t) => t.order));
        this.tasks.push({ id: ++this.seq, roomId: this.room.id, stageId: it.stageId, ownerId: owner, ownerName: this.member(owner).name, createdBy: user.id, createdAt: iso(), title: it.title, note: it.note || '', authors: { title: user.id, ...(it.note ? { note: user.id } : {}) }, status: 'todo', byAi: !!it.byAi, questionId: null, order: top + 1, doneAt: null, updatedAt: iso(), stageSeq: it.stageId === this.room.stage ? this.room.stageSeq : 0, revision: 0 });
      }
      // 할 일을 올린 단계의 내 "할 일 없음" 표시는 지움
      const kept = this.passes.filter((p) => !(p.userId === user.id && b.items.some((it) => it.stageId === p.stageId)));
      if (kept.length !== this.passes.length) {
        this.passes = kept;
        this.passesChanged();
      }
      return this.tasksChanged();
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/1\/tasks\/(\d+)\/complete$/.exec(path))) {
      const task = this.tasks.find((item) => item.id === Number(m[1]));
      if (!task) throw refuse(404, 'no_task', '할 일을 찾을 수 없어요.');
      const clientId = String(b.clientId || '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) throw refuse(400, 'bad_client_id', '완료 번호가 올바르지 않아요.');
      const receiptKey = `${user.id}:1:${clientId}`;
      const previous = this.taskCompletions.get(receiptKey);
      if (previous) return { repeated: true, messages: [this.messageOut(this.messages.find((message) => message.id === previous.messageId))] };
      if (task.ownerId !== user.id) throw refuse(403, 'not_task_owner', '맡은 사람만 완료할 수 있어요.');
      if (task.status !== 'doing') throw refuse(409, 'task_changed', '진행 중인 할 일만 완료할 수 있어요.');
      if (b.task?.expectedRevision !== undefined && b.task.expectedRevision !== task.revision) throw refuse(409, 'task_changed', '할 일이 다른 사람에 의해 바뀌었어요.', { revision: task.revision });
      const body = String(b.message?.body || '').trim();
      if (!body) throw refuse(400, 'empty', '완료 결과가 비어 있어요.');
      const note = String(b.task?.note || '').slice(0, 2000);
      const handoff = String(b.task?.handoff || '').slice(0, 4000);
      // 한 요청 안에서 할 일과 메시지를 함께 확정합니다. 가짜 서버도 중간 상태를 노출하지 않습니다.
      task.status = 'done';
      task.waitReason = '';
      task.authors = { ...(task.authors || {}), ...(note ? { result: user.id } : {}), ...(handoff && handoff !== task.handoff ? { handoff: user.id } : {}) };
      task.note = note;
      task.handoff = handoff;
      task.doneAt = task.doneAt || iso();
      task.updatedAt = iso();
      task.revision += 1;
      const byAi = b.message?.asAi !== false;
      const message = this.post(user.id, { kind: byAi ? 'ai_note' : 'chat', asAi: byAi, body, l10n: b.message?.l10n, meta: { shared: true, completedTaskId: task.id }, ...(byAi && b.message?.relay ? { relay: b.message.relay } : {}) }).messages[0];
      this.taskCompletions.set(receiptKey, { taskId: task.id, messageId: message.id, revision: task.revision });
      return { messages: [message], tasks: this.tasksOut() };
    }
    if (method === 'GET' && (m = /^\/api\/rooms\/1\/tasks\/(\d+)\/wait\/([A-Za-z0-9_-]{8,64})$/.exec(path))) {
      const receipt = this.taskWaits.get(`${user.id}:1:${m[1]}:${m[2]}`);
      const message = receipt && this.messages.find(item => item.id === receipt.questionId);
      return { messages: message ? [this.messageOut(message)] : [] };
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/1\/tasks\/(\d+)\/wait$/.exec(path))) {
      const taskId = Number(m[1]);
      const task = this.tasks.find(item => item.id === taskId);
      if (!task) throw refuse(404, 'no_task', '할 일을 찾을 수 없어요.');
      const clientId = String(b.clientId || '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) throw refuse(400, 'bad_client_id', '대기 번호가 올바르지 않아요.');
      const receiptKey = `${user.id}:1:${taskId}:${clientId}`;
      const previous = this.taskWaits.get(receiptKey);
      if (previous) {
        const previousMessage = this.messages.find(item => item.id === previous.questionId);
        return { repeated: true, messages: previousMessage ? [this.messageOut(previousMessage)] : [] };
      }
      if (task.ownerId !== user.id) throw refuse(403, 'not_task_owner', '맡은 사람만 질문할 수 있어요.');
      if (task.status !== 'doing') throw refuse(409, 'task_changed', '진행 중인 할 일만 질문할 수 있어요.');
      if (!Number.isSafeInteger(b.task?.expectedRevision) || b.task.expectedRevision !== task.revision) throw refuse(409, 'task_changed', '할 일이 다른 사람에 의해 바뀌었어요.', { revision: task.revision });
      const q = b.question || {};
      let questionId = Number.isSafeInteger(q.existingId) ? q.existingId : null;
      if (questionId !== null) {
        const existing = this.messages.find(item => item.id === questionId && item.kind === 'question' && item.targetUserId === q.to && !item.meta?.closed);
        if (!existing) throw refuse(409, 'question_unavailable', '기다릴 질문을 찾을 수 없어요.');
      } else {
        questionId = this.post(user.id, { kind: 'question', asAi: q.asAi !== false, targetUserId: q.to, body: q.text, ...(q.asAi !== false && q.relay ? { relay: q.relay } : {}) }).messages[0].id;
      }
      task.status = 'waiting';
      task.questionId = questionId;
      task.waitReason = String(b.task.waitReason || '').slice(0, 2000);
      task.updatedAt = iso();
      task.stageSeq = this.room.stageSeq;
      task.revision += 1;
      this.taskWaits.set(receiptKey, { questionId, revision: task.revision });
      this.tasksChanged();
      return { messages: [this.messageOut(this.messages.find(item => item.id === questionId))], tasks: this.tasksOut() };
    }
    if (method === 'PATCH' && (m = /^\/api\/rooms\/1\/tasks\/(\d+)$/.exec(path))) {
      const task = this.tasks.find((t) => t.id === Number(m[1]));
      if (!task) throw refuse(404, 'no_task', '할 일을 찾을 수 없어요.');
      if (b.expectedRevision !== undefined && b.expectedRevision !== task.revision) {
        throw refuse(409, 'task_changed', '할 일이 다른 사람에 의해 바뀌었어요.', { revision: task.revision });
      }
      if (b.ownerId !== undefined && b.ownerId !== task.ownerId) {
        // 맡을 사람 바꾸기: 지금 단계의 시작하지 않은 할 일, 같은 역할끼리. 맡은 사람은 올린 사람에게 돌려주거나(맡은 사람이면) 나눠 맡기고, 다른 사람은 자기에게만 가져옴.
        const g = this.group(user.id);
        const back = b.ownerId === taskCreator(task); // 올린 사람에게 되돌리기(돌려보내기·거두기): 다시 잠그지 않음(올린 사람 그대로)
        if (task.stageId !== this.room.stage || task.status !== 'todo') throw refuse(409, 'task_started', '아직 시작하지 않은 할 일만 바꿀 수 있어요.');
        if (!g?.ids.includes(b.ownerId) || !g.ids.includes(task.ownerId)) throw refuse(403, 'bad_owner', '같은 역할의 구성원에게만 맡길 수 있어요.');
        if (task.ownerId === user.id ? b.ownerId !== taskCreator(task) && g.claimer !== user.id : b.ownerId !== user.id) throw refuse(403, 'not_task_owner', '맡은 사람만 다른 사람에게 맡길 수 있어요.');
        if (task.ownerId !== user.id && !back && this.tasks.some((t) => t.ownerId === task.ownerId && t.stageId === this.room.stage && t.stageSeq === this.room.stageSeq && ['doing', 'waiting', 'done'].includes(t.status))) throw refuse(409, 'task_started', '담당하는 사람이 이미 일을 시작해 넘겨받을 수 없어요.');
        if (task.ownerId === user.id && back && this.passes.some((p) => p.stageId === this.room.stage && p.userId === b.ownerId && p.stageSeq === this.room.stageSeq)) throw refuse(409, 'creator_passed', `${this.member(b.ownerId).name} 님이 담당을 넘겨서 돌려보낼 수 없어요.`);
        if (!back && b.ownerId !== user.id) this.notified.push({ kind: 'assign', to: b.ownerId, from: me.name, title: task.title });
        if (back && b.ownerId !== user.id) this.notified.push({ kind: 'returned', to: b.ownerId, from: me.name, title: task.title });
        task.ownerId = b.ownerId;
        task.ownerName = this.member(b.ownerId).name;
        task.ownerAt = iso(); // 담당이 바뀐 때(서버의 owner_at 트리거와 같음)
        if (!back) task.createdBy = user.id;
      } else if (task.ownerId !== user.id && !(b.status === 'dropped' && taskCreator(task) === user.id && task.status === 'todo')) throw refuse(403, 'not_task_owner', '맡은 사람만 고칠 수 있어요.'); // 분담을 요청한 사람은 승인 전 요청을 "안 함"으로
      // 지금 단계의 할 일의 상태를 바꾸면 이번 방문의 것으로 칩니다.
      if (b.status !== undefined && b.status !== task.status && b.status !== 'dropped' && task.stageId === this.room.stage) task.stageSeq = this.room.stageSeq;
      if (b.status !== undefined) task.status = b.status;
      task.updatedAt = iso();
      // 제목·메모·넘길 내용을 고치면 앱이 다시 잠그므로 고친 사람이 올린 사람이 됨(서버와 같음)
      if (b.title !== undefined || b.note !== undefined || b.handoff !== undefined) task.createdBy = user.id;
      // 처음 쓴 사람(core/content.mjs taskAuthors 와 같게): 실제로 값이 바뀐 칸만 고친 사람으로, 그대로 다시 잠근 칸은 앞 사람 그대로
      const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
      for (const f of ['title', 'note', 'handoff']) if (b[f] !== undefined && norm(b[f]) !== norm(task[f])) task.authors = { ...(task.authors || {}), [f]: user.id };
      if (b.title !== undefined) task.title = b.title;
      if (b.note !== undefined) task.note = b.note;
      if (b.returnReason !== undefined) task.returnReason = b.returnReason;
      if (task.status !== 'todo') delete task.returnReason;
      if (b.handoff !== undefined) task.handoff = String(b.handoff).slice(0, 4000);
      if (task.status === 'waiting') {
        if (b.questionId !== undefined) {
          if (b.questionId !== null && !this.messages.some((x) => x.id === b.questionId && x.kind === 'question')) throw refuse(400, 'bad_question', '기다릴 질문을 찾을 수 없어요.');
          task.questionId = b.questionId;
        }
      } else task.questionId = null;
      task.doneAt = task.status === 'done' ? task.doneAt || iso() : null;
      task.revision += 1;
      return this.tasksChanged();
    }
    if (method === 'POST' && path === '/api/rooms/1/stage/pass') {
      if (!me) throw refuse(403, 'not_member', '이 방의 구성원만 쓸 수 있어요.');
      if (b.stageId !== this.room.stage) throw refuse(409, 'stage_changed', '진행 단계가 이미 바뀌었어요. 다시 확인해 주세요.');
      if (this.failPass) throw this.failPass;
      if (this.tasks.some((t) => t.stageId === b.stageId && t.ownerId === user.id && t.status !== 'dropped' && t.stageSeq === this.room.stageSeq)) throw refuse(409, 'has_tasks', '이 단계에 내 할 일이 있어요.');
      this.passes = [...this.passes.filter((p) => !(p.stageId === b.stageId && p.userId === user.id)), { roomId: this.room.id, stageId: b.stageId, stageSeq: this.room.stageSeq, userId: user.id, userName: me.name, note: String(b.note || ''), byAi: !!b.byAi, createdAt: iso() }];
      return this.passesChanged();
    }
    if (method === 'POST' && path === '/api/rooms/1/stage/pass/cancel') {
      const kept = this.passes.filter((p) => !(p.stageId === b.stageId && p.userId === user.id));
      if (kept.length === this.passes.length) return { passes: this.passes };
      this.passes = kept;
      return this.passesChanged();
    }
    if (method === 'POST' && path === '/api/rooms/1/stage/advance') {
      const stages = this.room.stages;
      const at = stages.findIndex((s) => s.id === this.room.stage);
      if (b.from !== this.room.stage) throw refuse(409, 'stage_changed', '진행 단계가 이미 바뀌었어요. 다시 확인해 주세요.', { stage: this.room.stage });
      if (at === stages.length - 1) throw refuse(400, 'last_stage', '마지막 단계예요. 더 넘길 단계가 없어요.');
      const open = this.advance().open;
      if (!canActOnStage(stages[at], this.members, user.id) && !open) throw refuse(403, 'not_assignee', '이 단계의 담당자만 다음 단계로 넘길 수 있어요.');
      const left = this.tasks.filter((t) => t.stageId === this.room.stage && ['todo', 'doing', 'waiting'].includes(t.status) && !this.member(t.ownerId)?.disabled).length;
      if (left && b.force !== true) throw refuse(409, 'open_tasks', `끝나지 않은 할 일이 ${left}개 있어요.`, { open: left });
      this.enter(stages[at + 1].id);
      return { room: this.room };
    }
    // Channel direction (server.js PUT /direction and POST /direction/answers, plaintext): changes only on the current rev, else 409 stale with the current value.
    if (method === 'PUT' && path === '/api/rooms/1/direction') {
      if (!me) throw refuse(403, 'not_member', '이 방의 구성원만 쓸 수 있어요.');
      if (!Number.isSafeInteger(b.baseRev) || b.baseRev < 0 || !b.direction || !Array.isArray(b.direction.rows)) throw refuse(400, 'bad_direction', '방향 내용이 올바르지 않아요.');
      if (b.direction.rows.some((r) => !Number.isSafeInteger(r?.since) || r.since < 1 || r.since > b.baseRev + 1)) throw refuse(400, 'bad_direction', '방향 내용이 올바르지 않아요.'); // content.mjs #sealDirection
      if (b.baseRev !== (this.room.directionRev || 0)) throw this.directionStale();
      const rev = b.baseRev + 1;
      const d = b.direction;
      Object.assign(this.room, { direction: { rev, basis: d.basis ?? null, rows: copy(d.rows), ai: d.ai ?? null, solo: !!d.solo, by: user.id }, directionRev: rev, directionBy: user.id, directionAt: iso() });
      this.directionPuts.push({ userId: user.id, baseRev: b.baseRev, direction: copy(d) });
      return this.directionChanged();
    }
    if (method === 'POST' && path === '/api/rooms/1/direction/answers') {
      if (!me) throw refuse(403, 'not_member', '이 방의 구성원만 쓸 수 있어요.');
      const rev = this.room.directionRev || 0;
      if (!rev || !this.room.direction || b.rev !== rev) throw this.directionStale();
      const ids = new Set(this.room.stages.map((s) => s.id));
      const rows = b.rows;
      const bad = () => refuse(400, 'bad_direction', '방향 내용이 올바르지 않아요.');
      if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw bad();
      const keys = Object.keys(rows);
      if (!keys.length || keys.length > 12 || keys.some((k) => !ids.has(k) || !['agree', 'change', 'object'].includes(rows[k]))) throw bad();
      const old = this.directionAnswers.find((a) => a.userId === user.id && a.rev === rev);
      const merged = Object.fromEntries(Object.entries({ ...(old?.rows || {}), ...rows }).filter(([k]) => ids.has(k)));
      let note = old?.note || '';
      if (b.note === '') note = '';
      else if (b.note !== undefined && b.note !== null) note = String(b.note);
      const needsNote = (r) => Object.values(r).some((v) => v !== 'agree');
      if (needsNote(rows) && !(typeof b.note === 'string' && b.note !== '')) throw bad();
      if (needsNote(merged) && !note) throw bad();
      this.directionAnswers = [...this.directionAnswers.filter((a) => a !== old), { userId: user.id, rev, rows: merged, note, at: iso() }];
      const realAgree = keys.every((k) => rows[k] === 'agree') && !needsNote(merged); // this request's rows only; unanswered rows are never filled
      if (b.agreedNow === true && realAgree && !this.directionLines.some((l) => l.rev === rev)) this.directionLines.push({ userId: user.id, rev });
      return this.directionChanged();
    }
    throw refuse(404, 'not_found', `가짜 서버가 모르는 요청: ${method} ${path}`);
  }
}

// 이 Mac 의 설정(store.mjs)과 비공개 기록(privateLog.mjs)의 가짜. 앱을 "다시 켤" 때 같은 것을 넘기면 남아 있던 값을 이어 씁니다.
// flowAuto: 내 AI가 이 방의 흐름에 참여하는지. 시험에서는 이미 "참여"로 정해 둔 것이 기본이고, 정하지 않은 상태를 보려면 room: { flowAuto: undefined } 를 줍니다.
// folder: 방의 참고 폴더. 기본은 시험마다 빈 임시 폴더(내 AI 작업 전후로 폴더를 훑으므로 시스템 임시 폴더 전체를 쓰지 않음).
// prefs: 이 Mac 의 설정. 흐름·세션 시험은 남의 질문에 내 AI를 바로 쓰는 것(aiAutoAnswer)을 켜 둔 상태가 기본입니다(앱의 기본은 막기. autoAnswer.test.mjs 가 봄).
export function fakeDisk({ folder = mkdtempSync(join(tmpdir(), 'ohabout-room-')), room = {}, prefs = { aiAutoAnswer: true }, roomId = 1 } = {}) {
  const data = { serverUrl: 'http://test.local', prefs: { ...prefs }, handled: {} };
  const rooms = { [roomId]: { folder, flowAuto: true, ...room } };
  const logs = [];
  return {
    store: {
      get: (key) => data[key],
      set: (key, value) => { data[key] = value; },
      setScope() {},
      room: (roomId) => rooms[roomId] || {},
      setRoom: (roomId, patch) => (rooms[roomId] = { ...(rooms[roomId] || {}), ...patch }),
    },
    logs: {
      readLog: () => logs.map((x) => ({ ...x })),
      acknowledgeContext: (_roomId, ids) => {
        for (const entry of logs) if (ids.includes(entry.id)) entry.pendingContext = false;
      },
      appendLog: (roomId, entry) => {
        const item = { id: randomUUID(), at: new Date().toISOString(), ...entry };
        logs.push(item);
        return { ...item };
      },
      updateLog: (roomId, id, patch) => {
        const i = logs.findIndex((x) => x.id === id);
        if (i < 0) return null;
        logs[i] = { ...logs[i], ...patch };
        return { ...logs[i] };
      },
      mapLog: (roomId, change) => { logs.splice(0, logs.length, ...logs.map(change)); },
      removeLog: (roomId, id) => { const i = logs.findIndex((x) => x.id === id); if (i < 0) return false; logs.splice(i, 1); return true; },
    },
  };
}

/**
 * 한 사람의 앱(조정부)을 켭니다. ai(call): 가짜 AI 실행 함수. 받은 요청({ mode, prompt, … })을 calls 에 적고 답 글을 돌려줍니다.
 * acp: 참이면 ACP 실행부(runners.acp)도 같은 가짜 AI 로 둬요(기본은 없음: ACP 내 AI 는 실행부가 없다고 봄).
 * confirm(req): 단계를 넘길지 묻는 확인 창의 답({ ok, dismissed } 또는 null). 물은 것은 confirms 에 적힙니다.
 */
export function startApp(server, user, { ai, disk = fakeDisk({ roomId: server.room.id }), confirm = () => ({ ok: true, dismissed: false }), approve = !disk.store.room(server.room.id).reviewBeforeShare, start: startOn = true, askQuestions = !disk.store.room(server.room.id).reviewBeforeShare, askApproval = async () => 'deny', waitMs = 400, openMs = waitMs, turnMs = 60e3, graceMs = 0, remindMs = undefined, limitRetryMs = undefined, planTurnMs = 60, planBusyMs = 150, acp = false, readDocument = null, myStyle = null, relay = 'echo' } = {}) {
  const calls = [];
  const confirms = [];
  const notices = [];
  const errors = [];
  const flows = [];
  const reviews = [];
  const withdrawn = []; // 떠 있다가 거둬진 확인 창의 질문
  const reminds = []; // 확인 대기가 오래 남아 한 번 더 알린 것
  const approving = new Set(); // 결과를 승인하는 중(approve 가 켜진 앱)
  const runner = async (args) => {
    const call = { mode: args.mode, prompt: args.prompt, system: args.system, sessionId: args.sessionId, signal: args.signal, readDirs: args.readDirs || [], model: args.model || '', aiOptions: args.aiOptions || null, ...(args.agent ? { agent: args.agent, approval: args.approval, answerFirst: args.answerFirst } : {}) }; // ACP 실행(runners.acp)은 에이전트·승인 방식·answerFirst 도 적어요
    calls.push(call);
    const text = await ai(call, calls.length);
    // 답 여러 개(일하는 중에 이어 넣은 말로 result 가 여럿)를 흉내 낼 때는 { text, texts } 를 돌려줍니다.
    if (text && typeof text === 'object') return { sessionId: 'session-1', blocked: [], ...text };
    return { text: String(text), sessionId: 'session-1', blocked: [] };
  };
  const conn = server.connect(user);
  const orch = new Orchestrator({
    connection: conn, askApproval, deviceId: `device-${user.id}`, flowDelay: 1, flowWaitMs: waitMs, flowOpenMs: openMs, flowTurnMs: turnMs, flowGraceMs: graceMs, flowRemindMs: remindMs, flowLimitRetryMs: limitRetryMs, flowPlanTurnMs: planTurnMs, flowPlanBusyMs: planBusyMs,
    // 확인 창: 흐름 실행부가 signal 로 거두면 "답하지 않고 닫힘"으로 끝납니다(실제 확인 모달과 같음).
    askConfirm: (req) => {
      confirms.push(req.message);
      return Promise.race([
        Promise.resolve(confirm(req, confirms.length)),
        new Promise((resolve) => req.signal?.addEventListener('abort', () => { withdrawn.push(req.message); resolve({ ok: false, dismissed: true }); })),
      ]);
    },
    // 이 Mac 의 실제 Claude·Codex 설정을 읽지 않게(시험은 사람의 설정에 기대지 않음, Codex 를 띄우지 않음)
    // 세션 이름 짓기도 가짜로(이 Mac 의 실제 Claude·Codex 세션 파일을 건드리거나 Codex 를 띄우지 않게)
    deps: { ...(readDocument ? { readDocument } : {}), ...(myStyle ? { myStyle } : {}), codexOwn: async () => '', store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner, ...(acp ? { acp: runner } : {}) }, ...(acp ? { askReadyTest: () => ({ ready: 'ok', reason: '', assist: false }) } : {}), claudeUserMode: () => '', ownAccess: { codex: async () => ({}) }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } },
  });
  // This harness starts after the user has opened their channel workspace.
  // flowWorkspace.test.mjs covers cold starts with the real Workspaces registry.
  orch.flow.localWorkspace = (id) => id === server.room.id ? { roomId: id } : null;
  orch.on('error', (roomId, e) => errors.push(e.message));
  // 에이전트 → 봇 → 채널(relayToChannel). relay 'echo'(기본): 이 시험의 가짜 AI 는 전달 항목 목록(```deliver)을 쓰지 않으니,
  // 목록이 없는 글은 봇이 켜져 있으면 봇이 빠짐없이 그대로 옮겨 쓴 것으로 봐요(봇 글로, 원문과 같아 접어 붙이지 않음). 목록이 있거나 봇이 꺼졌으면
  // 실제 길(봇이 다시 쓰고 빠짐 검사). relay 'real': 늘 실제 길(test/relayFlow.test.mjs).
  if (relay === 'echo') {
    const real = orch.relayToChannel.bind(orch);
    orch.relayToChannel = async (roomId, o = {}) => {
      if (Array.isArray(o.items) && o.items.length) return real(roomId, o);
      const body = String(o.body ?? '').trim();
      const ai = o.snap?.me ? o.snap.me.ai : server.member(user.id)?.ai;
      if (!body || !ai || ai === 'none') return real(roomId, o);
      const review = o.kind === 'done' ? true : o.kind === 'blocked' || o.kind === 'answer' ? orch.reviewFirst(roomId) : false;
      return { text: body, original: body, by: 'bot', needsReview: review };
    };
  }
  // my style: an ask appeared or was answered → this channel's flow state goes out again (main.mjs onAsk does the same)
  if (myStyle) myStyle.listeners?.add((roomId) => { if (roomId === server.room.id) orch.emit('flow', roomId, orch.flowState(roomId)); });
  orch.on('notice', (roomId, text) => notices.push(text));
  // 작업 공간이 비고 [시작]을 기다리는 할 일이 줄에 남아 있으면(이미 알린 도착은 다시 알리지 않음, 3a-2) 담당자가 그 줄의 [시작]을 누르는 것처럼 굽니다.
  // 같은 줄(할 일·까닭)은 한 번만 누르고, 방금 끝낸(실패한) 그 할 일은 다시 누르지 않아요.
  let start = startOn;
  const pressed = new Set();
  let lastRun = null;
  const press = (roomId, x) => {
    const key = `${x.taskId}:${x.why}`;
    pressed.add(key);
    // 막혀 시작하지 못했으면(다른 일이 도는 중 등) 다음에 줄이 보일 때 다시 눌러요
    const p = Promise.resolve().then(() => orch.flowStart(roomId, x.taskId)).then((st) => { if (st?.cancelled) pressed.delete(key); }, () => pressed.delete(key)).finally(() => approving.delete(p));
    approving.add(p);
  };
  orch.on('flow', (roomId, state) => {
    flows.push(state);
    if (state?.running?.kind === 'work') lastRun = state.running.taskId;
    if (!start || state?.flow !== 'start_wait' || state.running || state.confirming != null) return;
    const next = (state.incoming || []).find((x) => x.taskId !== lastRun && !pressed.has(`${x.taskId}:${x.why}`));
    if (next) press(roomId, next);
  });
  orch.on('flowRemind', (roomId, info) => reminds.push(info));
  // 할 일이 왔어요(3a-2): 흐름 작업은 [시작]을 눌러야 돌아요. start 가 켜진 앱은 담당자가 바로 [시작]을 누르는 것처럼 굽니다(끄면 누르지 않음).
  const incoming = [];
  orch.on('flowIncoming', (roomId, info) => {
    incoming.push(info);
    if (!start) return;
    press(roomId, info);
  });
  orch.on('flowReview', (roomId, info) => {
    reviews.push(info);
    // approve: 끝낸 일의 결과가 오면 담당자가 바로 [승인]하는 것처럼 굽니다(결과는 늘 승인을 거쳐 방에 올라감).
    // 남의 글이 든 차례라 확인을 거치는 결과·막힘 질문(3a-2)도 담당자가 보고 승인한 것처럼 올려요. 그 밖의 까닭(비밀값 등)이 있으면 승인하지 않아요.
    // 막힘 질문은 예전에 저절로 올라가던 것이라 approve 가 꺼져 있어도 담당자가 바로 승인하는 것처럼 굽니다("올리기 전에 내가 확인"이 켜져 있으면 승인하지 않음, askQuestions).
    // 까닭이 없어도 다른 사람이 있었던 채널이면 확인을 거쳐요(실제로 넣은 글이 내 것뿐이면 까닭을 말하지 않음)
    const foreignOnly = (!info.entry?.reason && !orch.reviewFirst(roomId)) || info.entry?.reason === flowStartText(t).foreignReview; // 검토 사유는 이 Mac 의 언어
    if (info.kind !== 'result' || !foreignOnly && info.entry.reason) return;
    if (info.entry.outcome === 'blocked' ? !(foreignOnly && askQuestions) : !(approve && info.entry.outcome === 'done')) return;
    const p = Promise.resolve().then(() => orch.resolveResult(roomId, info.entry.id, 'share')).catch(() => {}).finally(() => approving.delete(p));
    approving.add(p);
  });
  // 이 서버는 새 에이전트 규칙(features.agentFlag)을 알아요. 옛 서버를 흉내 내려면 user 에 features 를 직접 주세요.
  orch.setUser(user.features ? user : { ...user, features: { agentFlag: true } });
  server.attach(user.id, orch);
  server.member(user.id).online = true;
  server.waitMs = Math.min(server.waitMs || waitMs, waitMs); // 가짜 서버의 "넘길 차례"·권한도 같은 기다리는 시간으로 봅니다.
  server.openMs = Math.min(server.openMs || openMs, openMs);
  const app = {
    orch, conn, disk, calls, confirms, notices, errors, flows, reviews, withdrawn, reminds, approving, user, incoming,
    /** 담당자가 [시작]을 누르는지(끄면 할 일이 와도 누르지 않음, 3a-2: 자동 진행 스위치와 따로). */
    pressStart(on) { start = !!on; },
    state: () => orch.flowState(server.room.id),
    /** 앱을 끕니다(로그아웃이 아니라 종료: 이 Mac 의 설정과 기록은 남음). */
    quit() {
      server.detach(user.id);
      conn.connected = false;
      orch.stop();
      Object.assign(server.member(user.id), { flow: '', flowTaskId: null, flowAuto: '', aiStatus: 'offline', online: false, flowApp: false }); // 연결이 끊기면 서버가 흐름 상태를 지우고 AI를 꺼짐으로 봄
      server.broadcast('member.status', { userId: user.id, aiStatus: 'offline' });
    },
  };
  return app;
}

/**
 * One person's "my style" on their Mac (electron/myStyle.mjs MyStyle) over the FakeServer's /api/me/sealed. Give the same one to that person's
 * apps in several channels (FakeServers sharing one FakeSealed).
 * dir: '' keeps everything in memory (no device copy, counts not written). A folder gives the real Mac paths under it: the sealed device copy
 *   (<dir>/botmem/…/<userId>/style-mine.json) and the sealed count file (<dir>/scope/<userId>/style-candidates.bin, a test device key).
 * signIn(user): the account on this Mac changes (each user has its own key pair); with reset() this is the real sign-out → sign-in path.
 * gate: a promise every server call waits for first (holds a load in flight); calls counts the calls that reached it.
 * observed: every observe() call { roomId, rev, rows }.
 */
export function fakeMyStyle(server, user, { now = Date.now, dir = '' } = {}) {
  const keyring = new Map();
  const keysOf = (u) => { if (!keyring.has(u.id)) keyring.set(u.id, generateKeyPair()); return keyring.get(u.id); };
  let current = user;
  const listeners = new Set();
  const lock = randomBytes(32); // a stand-in for this Mac's device key (sealLocal / openLocal contract: bytes in, bytes out)
  const seal = (_room, kind, bytes) => { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', lock, iv); c.setAAD(Buffer.from(kind)); const ct = Buffer.concat([c.update(Buffer.from(bytes)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]); };
  const open = (_room, kind, blob) => { const b = Buffer.from(blob); const d = createDecipheriv('aes-256-gcm', lock, b.subarray(0, 12)); d.setAAD(Buffer.from(kind)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); };
  const ms = new MyStyle({
    api: async (method, path, body) => {
      ms.calls += 1;
      if (ms.gate) await ms.gate;
      return server.connect(current).api(method, path, body);
    },
    me: () => (current ? { userId: current.id, publicKey: keysOf(current).publicKey, privateKey: keysOf(current).privateKey } : null),
    root: () => (dir ? join(dir, 'botmem') : ''), server: () => 'ohabout-test',
    candidatesDir: () => (dir && current ? join(dir, 'scope', String(current.id)) : ''), seal: dir ? seal : () => null, open: dir ? open : () => null, now,
    onAsk: (roomId) => { for (const fn of listeners) fn(roomId); },
  });
  ms.listeners = listeners;
  ms.keys = keysOf(user);
  ms.calls = 0;
  ms.gate = null;
  ms.signIn = (u) => { current = u; };
  ms.observed = [];
  const observe = ms.observe.bind(ms);
  ms.observe = (roomId, rev, rows, ctx) => { ms.observed.push({ roomId, rev, rows }); return observe(roomId, rev, rows, ctx); };
  return ms;
}

/** 모든 앱의 흐름이 조용해질 때까지 기다립니다(예약된 확인과 도는 작업이 없음). */
export async function settle(...apps) {
  let quiet = 0;
  for (let i = 0; i < 400 && quiet < 3; i++) {
    await sleep(4);
    await Promise.all(apps.map((a) => a.orch.flow.idle()));
    quiet = apps.every((a) => !a.orch.flow.inflight.size && !a.orch.flow.timers.size && !a.orch.running.size && !a.approving.size) ? quiet + 1 : 0;
  }
  if (quiet < 3) throw new Error('흐름이 끝나지 않음');
}

// 기준 문서(현황 조사) 요청인지와, 시험에서 기본으로 돌려주는 기준 문서
export const isBrief = (call) => String(call?.prompt || '').includes('지금 아는 것을 한 문서(기준 문서)로 정리합니다');
export const BRIEF = '[요구사항]\n- 주문 취소 시 환불 안내(지침)\n[정한 것]\n없음\n[현재 상태]\n- 작업 폴더: 아직 없음\n[빈칸]\n- 환불 안내 화면\n[외부 대기]\n없음\n[못 읽은 것]\n없음';

/** 작업 프롬프트의 할 일 제목 줄(3a-2 2차: 제목은 글쓴이에 맞는 데이터 블록 안)에 그 제목이 있는지 */
export const taskTitleIn = (prompt, title) => {
  const esc = String(title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`할 일\\(제목은 데이터 블록으로 넘깁니다\\):\\n[^\\n]+\\n<[a-z_]+_[0-9a-f]+>\\n${esc}\\n`).test(String(prompt || ''));
};

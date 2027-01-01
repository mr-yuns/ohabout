// 방 전환을 즉시로: 화면 쪽 방 캐시와 그 규칙(순수 로직. 시험: test/roomCache.test.mjs).
//   · 이미 본 방은 마지막 모습(글·구성원·방 정보, "여기부터 새 메시지" 자리, 열어 둔 스레드, 스크롤 자리)을 들고 있다가
//     방을 누르면 바로 그리고, 뒤에서 최신 쪽을 받아 맞춥니다.
//   · 캐시는 풀린 글(평문)이므로 메모리에만 둡니다(localStorage·디스크에 쓰지 않음). 계정·서버가 바뀌면 통째로 비웁니다.
import { applyMemberFlow } from './flow.js';
import { isGone } from './locked.js';
import { shownRoom } from '../../core/displayNames.mjs';
import { renamePerson } from '../../core/people.mjs';
import { t } from '../../core/i18n/index.mjs';

export const ROOM_CACHE_MAX = 10; // 기억해 두는 방 수(가장 오래 안 본 방부터 버림)
export const WINDOW = 480; // 화면에 올려 두는 글 수의 상한(App 과 같은 값)
export const WINDOW_SLACK = 240; // 오래 켜 두어 이만큼 더 쌓이면 맨 아래를 보고 있을 때 위쪽을 덜어 냄

// 방 본문의 메시지를 이벤트로 고칠 때, 내 안 읽은 댓글 수(이벤트에는 없음)는 지키고 스레드 요약만 바꿉니다.
export const mergeMessage = (m, data) => {
  if (data.concealed || m.concealed) return data;
  return { ...m, ...data,
    thread: data.thread ? { ...data.thread, unread: data.thread.unread ?? m.thread?.unread ?? 0 } : data.thread === null ? null : m.thread };
};

/**
 * 방 캐시. 최근에 연 순서를 지켜 max 개까지만 둡니다.
 * entry: { snap, local, marker, thread, stale }
 * 스크롤 자리(view)는 방을 보는 동안 계속 바뀌므로 따로 둡니다: { stick, anchorId, anchorOff, lastId }
 */
export function createRoomCache(max = ROOM_CACHE_MAX) {
  const map = new Map(); // id → entry (넣은 순서 = 최근 사용 순)
  const views = new Map(); // id → view
  const marks = new Map(); // id → 질문 카드의 표시(확인 중·조사 실패). 미리보기 칸이 기록을 다시 읽는 동안 써요
  // 버린 방(나감·볼 수 없게 됨)은 화면이 그 방을 닫으며 다시 넣으려 해도 받지 않습니다. 그 방을 다시 열면(allow) 풀립니다.
  const blocked = new Set();
  // 다른 칸에 미리 보이는 방(대화 화면 분할)은 오래 안 봤어도 버리지 않습니다. 붙잡을 방이 max 보다 많으면 그만큼 더 둡니다.
  let held = new Set();
  // 목록에서는 빠졌지만 칸에 보여 남긴 방(keep): 그 칸이 닫히면(hold 에서 빠지면) 글도 버려요. 볼 수 없게 된 방의 글이 메모리에 남지 않게.
  const spared = new Set();
  let scope = null;
  const api = {
    /** 계정·서버를 알립니다. 바뀌었으면 모두 비웁니다(다른 계정의 풀린 글이 남지 않게). */
    scope(key) {
      if (scope !== null && scope !== key) api.clear();
      scope = key;
    },
    /** 꺼내 쓰기(최근 사용으로 올림). 없으면 null */
    get(id) {
      const e = map.get(id);
      if (!e) return null;
      map.delete(id);
      map.set(id, e);
      return e;
    },
    peek: (id) => map.get(id) || null,
    has: (id) => map.has(id),
    put(id, entry) {
      if (blocked.has(id)) return;
      map.delete(id);
      map.set(id, { ...entry, stale: !!entry.stale });
      while (map.size > max) {
        const old = [...map.keys()].find((k) => !held.has(k));
        if (old === undefined) break;
        map.delete(old);
        views.delete(old);
      }
    },
    /** 미리 보는 방들을 알립니다(이 방들은 put 으로 넘쳐도 버리지 않음). */
    hold(ids) {
      held = new Set(ids);
      for (const id of [...spared]) if (!held.has(id)) api.drop(id);
    },
    /** 들고 있는 방의 entry 를 고칩니다(fn 이 null 을 돌려주면 버림). 사용 순서는 바꾸지 않습니다. */
    update(id, fn) {
      const e = map.get(id);
      if (!e) return;
      const next = fn(e);
      if (next) map.set(id, next);
      else api.drop(id);
    },
    drop(id) { map.delete(id); views.delete(id); marks.delete(id); spared.delete(id); blocked.add(id); },
    /** 방을 다시 열었음: 버렸던 방도 다시 기억할 수 있게 합니다. */
    allow(id) { blocked.delete(id); spared.delete(id); },
    /**
     * pred(id) 가 거짓인 방을 버립니다(목록에서 사라진 방: 나감·비공개로 바뀜·공간에서 빠짐).
     * 다른 칸에 보이는 방(hold)은 남깁니다: 보관한 방도 목록에서 사라지지만 칸에는 계속 보여요. 볼 수 없게 된 방이면 화면이 탭을 닫거나 drop 으로 버립니다.
     */
    keep(pred) {
      for (const id of [...map.keys()]) {
        if (pred(id)) spared.delete(id);
        else if (held.has(id)) spared.add(id);
        else api.drop(id);
      }
      for (const id of [...views.keys()]) if (!map.has(id) && !pred(id)) views.delete(id);
    },
    /** 이벤트를 놓쳤을 수 있음(연결이 끊겼다 붙음): 다음에 열 때 최신 쪽으로 통째로 맞춥니다. */
    markAllStale() { for (const [id, e] of map) map.set(id, { ...e, stale: true }); },
    clear() { map.clear(); views.clear(); marks.clear(); blocked.clear(); spared.clear(); held = new Set(); },
    view: (id) => views.get(id) || null,
    marks: (id) => marks.get(id) || null,
    setMarks(id, v) { marks.set(id, v); },
    setView(id, v) { if (id != null) views.set(id, v); },
    ids: () => [...map.keys()],
    get size() { return map.size; },
  };
  return api;
}

// 원문 수정 이벤트는 판정 카드가 열린 창과 과거 페이지에도 옵니다.
// 판 번호가 없는 예전 요청은 게시 시각 이후 원문이 수정된 경우에만 구분합니다.
function changedBasis(rev, postedAt, question, direct = false) {
  if (Number.isSafeInteger(rev) && Number.isSafeInteger(question.bodyRev)) return rev < question.bodyRev;
  return !!postedAt && (direct ? postedAt < question.editedAt : postedAt <= question.editedAt);
}

function markEarlierAnswer(m, question) {
  const meta = m.meta || {};
  const linked = (m.kind === 'ai_draft' && m.parentId === question.id)
    || (m.kind === 'chat' && meta.direct && (m.threadId === question.id || meta.replyTo === question.id))
    || (m.kind === 'decision_request' && meta.questionId === question.id);
  if (!linked || meta.outdatedQuestion || !changedBasis(meta.questionRev, m.createdAt, question, meta.direct)) return m;
  return { ...m, meta: { ...meta, outdatedQuestion: true } };
}

function applyEditedQuestion(s, question) {
  const markRecord = record => !record.outdatedQuestion && changedBasis(record.questionRev, record.createdAt, question, record.direct)
    ? { ...record, outdatedQuestion: true } : record;
  const messages = s.messages.map(m => {
    if (m.id === question.id) {
      const merged = mergeMessage(m, question);
      return merged.questionDecisions ? { ...merged, questionDecisions: merged.questionDecisions.map(markRecord) } : merged;
    }
    return markEarlierAnswer(m, question);
  });
  return { ...s, messages, ...(s.openRequests ? { openRequests: s.openRequests.map(r => r.questionId === question.id ? markRecord(r) : r) } : {}) };
}

/** 에이전트가 켜지고 꺼진 것(member.status)을 구성원 줄에. 받아 둔 줄에 없는 사람이거나 값이 그대로면 같은 상태를 돌려줘 화면을 다시 그리지 않아요(Mac·폰 같음) */
export function withMemberStatus(s, data) {
  const next = { aiStatus: data.aiStatus, aiMentionStatus: data.aiMentionStatus || 'offline', aiWhy: data.aiWhy || '' };
  const was = s?.members?.find((m) => m.userId === data.userId);
  if (!was || Object.keys(next).every((k) => (was[k] || '') === (next[k] || ''))) return s;
  return { ...s, members: s.members.map((m) => (m === was ? { ...m, ...next } : m)) };
}

/**
 * 보고 있지 않은 방(캐시)에 실시간 이벤트를 반영합니다. 보고 있는 방도 같은 규칙을 씁니다.
 * ctx: { atBottom: 맨 아래를 보고 있었는지(쌓인 글을 덜어 낼지), counts: 이 댓글이 내 안 읽음으로 세지는지 }
 * 반영할 것이 없으면 같은 snap 을 돌려줍니다.
 */
export function applyRoomEvent(s, event, data, ctx = {}) {
  if (!s || !data) return s;
  switch (event) {
    case 'message.created': {
      if (data.threadId) {
        // 새 답글은 '고치지 않음'으로 기억해 둡니다(뒤에 오는 AI 상태 같은 메타 갱신과 실제 고침을 가르게).
        const marked = data.id != null && !(s.replyMarks && data.id in s.replyMarks) ? { ...s, replyMarks: { ...(s.replyMarks || {}), [data.id]: data.editedAt || '' } } : s;
        if (!data.threadRoot) return marked;
        return { ...marked, messages: s.messages.map((m) => (m.id === data.threadId ? { ...m, thread: { ...data.threadRoot.thread, unread: (m.thread?.unread || 0) + (ctx.counts ? 1 : 0) } } : m)) };
      }
      let messages = s.messages;
      if (data.kind === 'decision_request') {
        const index = messages.findIndex(m => m.id === data.meta?.questionId && Array.isArray(m.questionDecisions));
        if (index >= 0) {
          const question = messages[index];
          const records = question.questionDecisions;
          const current = records.find(r => r.targetUserId === data.targetUserId);
          if (!current || current.requestId < data.id) {
            const record = { requestId: data.id, targetUserId: data.targetUserId, outcome: data.decision?.outcome ?? null,
              ...(Number.isSafeInteger(data.meta?.questionRev) ? { questionRev: data.meta.questionRev } : {}),
              ...(data.meta?.outdatedQuestion ? { outdatedQuestion: true } : {}) };
            messages = messages.slice();
            messages[index] = { ...question, questionDecisions: [...records.filter(r => r !== current), record] };
          }
        }
      }
      // 새 판정 요청은 방 전체의 대기 목록(openRequests)에도 넣습니다(예전 범위를 보는 중이어도 채널 정보의 대기 목록이 맞게).
      if (data.kind === 'decision_request' && !data.concealed && !data.decision && !(s.openRequests || []).some((r) => r.id === data.id)) {
        s = { ...s, openRequests: [...(s.openRequests || []), { id: data.id, roomId: data.roomId, kind: data.kind, authorId: data.authorId, targetUserId: data.targetUserId, title: data.meta?.title || '', ...(data.meta?.outdatedQuestion ? { outdatedQuestion: true } : {}) }] };
      }
      if (s.hasNewer || messages.some((x) => x.id === data.id)) return messages === s.messages ? s : { ...s, messages };
      messages = [...messages, data];
      return messages.length > WINDOW + WINDOW_SLACK && ctx.atBottom ? { ...s, messages: messages.slice(-WINDOW), hasMore: true } : { ...s, messages };
    }
    case 'message.updated': {
      if (data.kind === 'question' && data.editedAt && !data.deleted && data.meta?.needsDecision) return applyEditedQuestion(s, data);
      const next = { ...s, messages: s.messages.map((m) => (m.id === data.id ? mergeMessage(m, data) : m)) };
      // 스레드 답글은 본문 목록에 없어 고치거나 지워도 위의 메시지가 그대로입니다. 채널 정보의 파일·링크를 다시 모으게 신호(shelfNonce)를 올립니다.
      // 내용이 바뀐 때(고침·지움)만 올립니다. AI 호출 상태 같은 메타만 바뀐 갱신으로는 다시 모으지 않습니다.
      if (!data.threadId) return next;
      const mark = data.deleted ? 'deleted' : data.editedAt || '';
      const seen = s.replyMarks?.[data.id];
      if (seen === mark || (seen === undefined && !mark)) return next;
      // 이 화면을 연 뒤 처음 보는 답글인데 예전에 고친 적이 있는 것(고친 시각이 오래됨)이면 메타만 바뀐 갱신으로 보고 기억만 합니다.
      if (seen === undefined && mark !== 'deleted' && Math.abs(Date.now() + clockSkew - Date.parse(mark)) > 2 * 60e3) return { ...next, replyMarks: { ...(s.replyMarks || {}), [data.id]: mark } };
      return { ...next, replyMarks: { ...(s.replyMarks || {}), [data.id]: mark }, shelfNonce: (s.shelfNonce || 0) + 1 };
    }
    case 'message.reactions': return { ...s, messages: s.messages.map((m) => (m.id === data.messageId ? { ...m, reactions: data.reactions } : m)) };
    case 'pins.changed': return { ...s, pins: data };
    case 'artifacts.changed': return { ...s, artifacts: data };
    case 'tasks.changed': return { ...s, tasks: Array.isArray(data) ? data : s.tasks };
    case 'passes.changed': return { ...s, passes: Array.isArray(data) ? data : s.passes };
    // 방향 판·답이 바뀜: 받은 방향 필드만 기존 방 상태에 합치고(예전 잠김 표시는 지움) 답 목록을 통째로 바꿉니다(서버가 방 전체의 답을 보냄).
    case 'direction.updated': return data?.room ? { ...s, room: (({ directionLocked, ...rest }) => ({ ...rest, ...data.room }))(s.room || {}), directionAnswers: Array.isArray(data.answers) ? data.answers : (s.directionAnswers || []) } : s;
    // 옛 서버의 direction.changed 는 방 전체를 실어 통째로 바꿉니다. 모든 서버가 direction.updated 를 보내게 되면 지워요.
    case 'direction.changed': return data?.room ? { ...s, room: data.room, directionAnswers: Array.isArray(data.answers) ? data.answers : (s.directionAnswers || []) } : s;
    case 'member.flow': return { ...s, members: applyMemberFlow(s.members, data) };
    case 'room.changed': return { ...s, room: shownRoom(data, t) };
    case 'member.status': return withMemberStatus(s, data);
    case 'member.changed': {
      const who = data.left ?? data.member?.userId;
      // 구성원 수(members=lite 로 받은 방만 membersTotal 이 있어요)
      const total = Number.isSafeInteger(s.membersTotal) && Number.isSafeInteger(data.memberCount) ? { membersTotal: data.memberCount } : {};
      if (data.left) return { ...s, ...total, members: s.members.filter((m) => m.userId !== who) };
      if (!data.member) return renamePerson(s, data.renamed);
      const has = s.members.some((m) => m.userId === who);
      // 이름이 바뀌었으면(이름 고침·프로필 비공개) 이미 그린 글·공지·판정의 그 사람 이름도 함께
      return { ...renamePerson(s, data.member), ...total, members: has ? s.members.map((m) => (m.userId === who ? data.member : m)) : [...s.members, data.member] };
    }
    case 'decision.created':
      return {
        ...s,
        // 다시 조사해서 닫힌 요청(superseded)과 사람이 나가서 닫힌 요청(closed)은 판정 기록에 넣지 않습니다.
        // 이미 있는 판정이 다시 오면(판정 뒤 답글을 고쳐 answerEdited 가 바뀜) 그 자리의 기록을 바꿉니다.
        decisions: ['superseded', 'closed'].includes(data.outcome) ? s.decisions
          : (s.decisions || []).some((d) => d.id === data.id) ? s.decisions.map((d) => (d.id === data.id ? data : d)) : [...(s.decisions || []), data],
        openRequests: (s.openRequests || []).filter((r) => r.id !== data.requestId),
        messages: s.messages.map((m) => {
          if (m.id === data.requestId) return { ...m, decision: data };
          if (!m.questionDecisions?.some(r => r.requestId === data.requestId && r.outcome !== data.outcome)) return m;
          return { ...m, questionDecisions: m.questionDecisions.map(r => r.requestId === data.requestId ? { ...r, outcome: data.outcome } : r) };
        }),
      };
    default: return s;
  }
}

/** 기억해 둔 스레드 창에 이벤트를 반영합니다(새 댓글·고침·반응). */
export function applyThreadEvent(t, event, data) {
  if (!t || !data) return t;
  if (event === 'member.changed') return renamePerson(t, data.member ?? data.renamed);
  const id = event === 'message.reactions' ? data.messageId : data.id;
  if (data.threadId !== t.rootId && id !== t.rootId && !t.replies?.some(m => m.id === id)) return t;
  if (t.requestId && ['message.created','message.updated','message.reactions'].includes(event)) {
    t = { ...t, pageEvents: [...(t.pageEvents || []), [event, data]] };
  }
  if (event === 'message.created' && data.threadId === t.rootId) {
    if (data.threadRoot?.thread && t.root) t = { ...t, root: { ...t.root, thread: data.threadRoot.thread } };
    if (t.hasNewer) return t;
    if (!t.replies) return { ...t, late: [...(t.late || []).filter((x) => x.id !== data.id), data] };
    return t.replies.some((x) => x.id === data.id) ? t : { ...t, replies: [...t.replies, data] };
  }
  if (event === 'message.updated' || event === 'message.reactions') {
    const questionEdit = event === 'message.updated' && data.id === t.rootId && data.kind === 'question' && data.editedAt && !data.deleted && data.meta?.needsDecision;
    const change = m => {
      if (m.id === id) return event === 'message.updated' ? mergeMessage(m, data) : { ...m, reactions: data.reactions };
      return questionEdit ? markEarlierAnswer(m, data) : m;
    };
    return { ...t, root: t.root && change(t.root), replies: t.replies && t.replies.map(change) };
  }
  return t;
}

/** 캐시로 그린 방을 뒤에서 다시 받을 때의 질의: 옛 글을 보던 중이면 그 가운데 앞뒤, 아니면 최신 쪽. */
export function freshQuery(snap, view = null, stale = false) {
  // 다시 연결된 뒤(stale)에는 들고 있던 앞쪽 글을 버리고 새로 받은 것만 쓰므로, 위로 올려 읽던 방은 보던 글 둘레를 받아 자리를 지킵니다.
  if (stale && view && !view.stick && view.anchorId != null && snap?.messages?.some((m) => m.id === view.anchorId)) return `?around=${view.anchorId}`;
  if (snap?.hasNewer && snap.messages?.length) return `?around=${snap.messages[Math.floor(snap.messages.length / 2)].id}`;
  return '?latest=1';
}

/**
 * 캐시로 그려 둔 화면(cur)과 새로 받은 방 내용(fresh)을 합칩니다.
 *   · 방 정보·구성원·공지 같은 것은 새 것을 씁니다.
 *   · 최신 쪽을 보던 방: 새로 받은 쪽(최신 한 쪽)으로 겹치는 구간을 바꾸고, 그보다 앞의 글(위로 올려 불러 둔 것)은 지킵니다.
 *     받는 사이 실시간으로 붙은 더 새 글도 지킵니다. 사이가 비면(그동안 글이 아주 많이 옴) 새로 받은 것으로 통째로 바꿉니다.
 *   · 옛 글을 보던 방(hasNewer): 보던 글은 그대로 두고, 같은 번호의 글만 새 것으로 바꿉니다.
 *   · stale(이벤트를 놓쳤을 수 있음)이면 읽기 전 모습(before)에만 있던 글은 보존하지 않습니다(복원본에 없는 글 등이 남지 않게).
 * atBottom 이면 쌓인 글이 너무 많을 때 위쪽을 덜어 냅니다.
 */
export function mergeFresh(cur, fresh, { stale = false, atBottom = true, before = cur } = {}) {
  if (!cur || !fresh || cur.room?.id !== fresh.room?.id) return fresh;
  if (cur.room.companyPlace !== fresh.room.companyPlace) return fresh; // 1:1 대화가 회사 워크스페이스와 그 밖 사이를 옮겨 사람들의 이름이 달라짐: 옛 이름이 실린 글을 섞지 않아요
  const fm = fresh.messages || [];
  const cm = cur.messages || [];
  if (cur.hasNewer) {
    if (stale) return fresh;
    const byId = new Map(fm.map((m) => [m.id, m]));
    return { ...fresh, messages: cm.map((m) => (byId.has(m.id) ? mergeMessage(m, byId.get(m.id)) : m)), hasMore: cur.hasMore, hasNewer: cur.hasNewer };
  }
  if (!fm.length) return fresh; // 방에 받을 글이 없음(모두 지워졌거나 1:1 대화를 나간 뒤)
  const first = fm[0].id;
  const last = fm[fm.length - 1].id;
  const tailStart = stale ? Math.max(last, before?.messages?.at(-1)?.id ?? 0) : last;
  const tail = fresh.hasNewer ? [] : cm.filter((m) => m.id > tailStart);
  // 이어지는지: 새로 받은 것이 처음 글부터이거나, 들고 있던 글과 겹침(글 번호는 방마다 이어지지 않으므로 겹침으로 봄)
  const joined = !fresh.hasMore || cm.some((m) => m.id >= first);
  if (!joined || stale) return { ...fresh, messages: [...fm, ...tail] };
  const head = cm.filter((m) => m.id < first);
  const messages = [...head, ...fm, ...tail];
  const hasMore = head.length ? cur.hasMore : fresh.hasMore;
  if (messages.length > WINDOW + WINDOW_SLACK && atBottom) return { ...fresh, messages: messages.slice(-WINDOW), hasMore: true };
  return { ...fresh, messages, hasMore };
}

// 판정 결과 줄과 안내 줄(들어옴·나감, AI 지침 바뀜)은 안 읽음으로 세지 않습니다(서버와 같은 규칙).
export const countsUnread = (m, meId) => m && !m.blockedByViewer && !isGone(m) && m.authorId !== meId && !['decision', 'system'].includes(m.kind) && !m.threadId;

/**
 * 캐시로 다시 연 방의 "여기부터 새 메시지" 자리.
 * 떠나 있는 사이 새 글이 왔으면(읽은 곳 뒤에 남이 쓴 글) 그 첫 글에 긋고, 아니면 떠날 때의 자리를 그대로 씁니다.
 */
export function reopenMarker(snap, { marker = null, readTo = 0, unread = 0, meId } = {}) {
  if (!snap?.me || !unread) return marker;
  const upTo = Math.max(readTo || 0, snap.me.lastReadId || 0);
  const first = (snap.messages || []).find((m) => m.id > upTo && countsUnread(m, meId));
  return first ? first.id : marker;
}

/**
 * 방을 열 때 스크롤을 어디로 둘지.
 *   view 없음(처음 그림): 새 메시지 줄이 있으면 그 줄, 없으면 맨 아래
 *   맨 아래에 있었음: 떠난 뒤에 새 글이 왔으면(새 메시지 줄이 떠날 때 본 마지막 글 뒤) 그 줄, 아니면 맨 아래
 *   위로 올려 읽던 중: 보던 글(anchor)로. 그 글이 없으면 처음 그릴 때와 같게
 * @returns {'bottom'|'new'|'anchor'}
 */
export function scrollPlan(view, { marker = null, hasLine = false, hasAnchor = false } = {}) {
  if (!view) return hasLine ? 'new' : 'bottom';
  if (view.stick) return hasLine && marker != null && marker > (view.lastId || 0) ? 'new' : 'bottom';
  if (view.anchorId != null && hasAnchor) return 'anchor';
  return hasLine ? 'new' : 'bottom';
}

/**
 * 마우스를 사이드바에 올려 둔 동안 방 줄 순서를 잠깐 고정합니다(새 글이 와도 누르려던 줄이 밀리지 않게, Slack·카카오톡처럼).
 * order: 고정한 순간의 방 번호 순서. 그 뒤 새로 생긴 방은 맨 뒤에 둡니다(위의 줄이 밀리지 않게). 마우스가 벗어나면 최근 글 순서로 돌아갑니다.
 */
export function freezeOrder(list, order) {
  if (!order || !list) return list;
  const at = new Map(order.map((id, i) => [id, i]));
  const known = list.filter((r) => at.has(r.id)).sort((a, b) => at.get(a.id) - at.get(b.id));
  return [...known, ...list.filter((r) => !at.has(r.id))];
}

// 실패한 파일이 늦게 성공해도 처음 선택한 자리에 돌아갑니다.
export function mergeDraftFiles(current, added) {
  const seen = new Set(current.map(f => f.id));
  const files = [...current];
  for (const f of added) {
    if (seen.has(f.id)) continue;
    files.push(f);
    seen.add(f.id);
  }
  return files.sort((a, b) => (a.draftOrder ?? 0) - (b.draftOrder ?? 0));
}

/**
 * 입력칸 상태 기억(방·스레드 입력칸마다, 메모리만): 질문 모드·받는 사람·판정 설정·붙여 둔 첨부.
 * 글자는 지금처럼 localStorage 의 draft: 초안에 둡니다(로그아웃하면 지워짐). 여기에는 글자를 두지 않습니다.
 * 올리는 중인 첨부: begin 으로 표를 받고 end 로 끝냅니다. 그 입력칸이 화면에 있으면 바로 칩으로 넘기고(listen),
 * 다른 방으로 옮겼으면 기억해 두었다가 돌아오면 보입니다. 그사이 비웠으면(로그아웃·방 나감) end 가 false 를 돌려줍니다(파일은 버림).
 */
// 서버 시계와 이 Mac 시계의 차이(App 이 방을 열 때 서버 시각으로 맞춤). 서버가 찍은 시각을 견줄 때 씁니다.
let clockSkew = 0;
export const setRoomClockSkew = (ms) => { clockSkew = Number.isFinite(ms) ? ms : 0; };
/** 서버 시각으로 맞춘 지금(밀리초): 서버가 찍은 시각(보낸 시각 등)과 견줄 때 씁니다(예: 메시지 수정 5분, lib/msgEdit.js). */
export const roomNow = () => Date.now() + clockSkew;

export function createDraftMemo({ note = () => {}, release = () => {} } = {}) {
  const map = new Map(); // key → { asking, targets, due, needsDecision, decisionKind, picked, files }
  const busy = new Map(); // key → 올리는 중인 수
  const subs = new Map(); // key → { file(f), pending(n) }
  const failures = new Map(); // 올리지 못한 파일(남겨 두지 못한 것이면 원본 File)과 마지막 실패 이유
  const failed = key => failures.get(key) || [];
  function setFailures(key, list) {
    if (list.length) failures.set(key, list); else failures.delete(key);
    subs.get(key)?.failures?.(list);
    noted(key);
  }
  const gens = new Map(); // key → 비운 횟수(비우기 전에 시작한 올리기를 받지 않게)
  const stops = new Map(); // key → 멈춘 횟수(pause). 올리기의 표(begin)는 보지 않고, 기다리는 보내기의 표(mark)만 봐요
  let epoch = 0;
  let nextOrder = 0;
  const running = new Map(); // key → [{ uploadId, name, ticket }] 올리는 중이거나 차례를 기다리는 첨부(칩마다 취소할 수 있게)
  const runs = (key) => running.get(key) || [];
  const setRuns = (key, list) => { if (list.length) running.set(key, list); else running.delete(key); };
  // 이 입력칸의 파일 가운데 이 Mac 에 남겨 둔 것의 번호를 붙인 순서대로(앱을 껐다 켜면 이것으로 되살림, lib/keptFiles.js)
  const keptIds = (key) => [
    ...(map.get(key)?.files || []).filter((f) => f.keep).map((f) => [f.draftOrder ?? 0, f.keep]),
    ...runs(key).map((r) => [r.ticket.order, r.uploadId]),
    ...failed(key).map((f) => [f.order ?? 0, f.uploadId]),
  ].sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  const noted = (key) => note(key, keptIds(key));
  const notify = (key) => { subs.get(key)?.pending?.(busy.get(key) || 0); subs.get(key)?.uploads?.(runs(key)); };
  const empty = (st) => !st || (!st.asking && !st.replyTo && !st.pickedAi?.length && !(st.files || []).length && !(st.targets || []).length && !st.needsDecision);
  const api = {
    save(key, state) {
      const next = { ...state, files: state.files ?? map.get(key)?.files ?? [] };
      if (empty(next)) map.delete(key); else map.set(key, next);
      noted(key);
    },
    /** 앱을 끄기 전에 붙여 둔 파일(올리기까지 끝난 것)을 되살려요. 이미 있는 것은 그대로 */
    restore(key, files) {
      const cur = map.get(key) || { files: [] };
      const add = files.filter((f) => !cur.files.some((x) => x.id === f.id)).map((f) => ({ ...f, draftOrder: ++nextOrder }));
      if (!add.length) return;
      map.set(key, { ...cur, files: mergeDraftFiles(cur.files, add) });
      for (const f of add) subs.get(key)?.file?.(f);
      noted(key);
    },
    holds: (key, id) => keptIds(key).includes(id),
    /** 올리는 중인 파일을 이 Mac 에 남겼어요(앱을 꺼도 사라지지 않음). */
    kept(ticket) { const run = runs(ticket.key).find((r) => r.ticket === ticket); if (run) run.kept = true; },
    failed,
    occupied: key => (busy.get(key) || 0) + failed(key).length + (map.get(key)?.files?.length || 0),
    sameEpoch: ticket => ticket.epoch === epoch,
    valid: ticket => !ticket.cancelled && ticket.epoch === epoch && ticket.gen === (gens.get(ticket.key) || 0) && (ticket.stop ?? stops.get(ticket.key)) === stops.get(ticket.key),
    /** 지금의 표: 나중에 valid(표)로 그사이 이 입력칸의 기억이 비워졌거나(계정 바꾸기·로그인 만료·방 나가기) 멈췄는지(pause) 봅니다. */
    mark: (key) => { if (!stops.has(key)) stops.set(key, 0); return { key, epoch, gen: gens.get(key) || 0, stop: stops.get(key) }; },
    uploads: runs,
    takeFailure(key, id) { setFailures(key, failed(key).filter(f => f.uploadId !== id)); },
    forgetFailure(key, id) {
      failed(key).find(f => f.uploadId === id)?.cancel?.();
      api.takeFailure(key, id);
    },
    forgetFiles(key, ids) {
      const state = map.get(key);
      if (state) api.save(key, { ...state, files: state.files.filter(f => !ids.has(f.id)) });
    },
    take: (key) => map.get(key) || null,
    pending: (key) => busy.get(key) || 0,
    begin(key, info = null) {
      busy.set(key, (busy.get(key) || 0) + 1);
      const ticket = { key, epoch, gen: gens.get(key) || 0, order: ++nextOrder };
      if (info?.uploadId) setRuns(key, [...runs(key), { uploadId: info.uploadId, name: info.name || t('room.attachedFile'), ticket, ...(info.fit ? { fit: info.fit } : {}) }]);
      notify(key);
      noted(key);
      return ticket;
    },
    /** 줄이는 중인 파일(begin 의 fit)을 다 줄였어요: 이제 여느 파일처럼 올리는 중. look: 그려 둔 그림이 있을 수 있음 */
    fitted(ticket, name) { const run = runs(ticket.key).find((r) => r.ticket === ticket); if (run) { delete run.fit; Object.assign(run, { look: true, ...(name ? { name } : {}) }); setRuns(ticket.key, [...runs(ticket.key)]); notify(ticket.key); } },
    /** 줄이는 중인 파일을 보낼 줄에 넘겨요(줄이기는 멈추지 않음). → [{ uploadId, name, file, size, image?, order }] */
    hand(key) {
      const list = runs(key).filter((r) => r.fit);
      for (const { ticket } of list) Object.assign(ticket, { cancelled: true, handed: true });
      if (!list.length) return [];
      setRuns(key, runs(key).filter((r) => !r.fit));
      const n = (busy.get(key) || 0) - list.length;
      if (n > 0) busy.set(key, n); else busy.delete(key);
      notify(key);
      noted(key);
      return list.map(({ uploadId, name, fit, ticket }) => ({ uploadId, name, ...fit, order: ticket.order }));
    },
    /** match(key) 가 참인 입력칸에서 기다리던 보내기(mark)를 그만두고 줄이는 중인 파일을 멈춰 둬요: 붙인 칸은 다시 올릴 수 있는 실패로 남고(draftUploads.js shrink), 올리는 중인 파일은 그대로 이어져요. → 멈출 번호들 */
    pause: (match) => { for (const k of stops.keys()) if (match(k)) stops.set(k, stops.get(k) + 1); return [...running.keys()].filter(match).flatMap(runs).filter((r) => r.fit).map((r) => { r.ticket.paused = true; return r.uploadId; }); },
    /** 올리는 중(또는 차례를 기다리는) 첨부 하나를 그만둡니다. 끝나도 받지 않고, 그만둔 항목을 돌려줍니다. */
    cancel(key, uploadId) {
      const item = runs(key).find((r) => r.uploadId === uploadId);
      if (!item) return null;
      item.ticket.cancelled = true;
      setRuns(key, runs(key).filter((r) => r !== item));
      const n = (busy.get(key) || 1) - 1;
      if (n > 0) busy.set(key, n); else busy.delete(key);
      notify(key);
      noted(key);
      return item;
    },
    end(ticket, files = [], failure = null) {
      const { key } = ticket;
      if (runs(key).some((r) => r.ticket === ticket)) setRuns(key, runs(key).filter((r) => r.ticket !== ticket));
      if (!api.valid(ticket)) return false;
      const n = (busy.get(key) || 1) - 1;
      if (n > 0) busy.set(key, n); else busy.delete(key);
      const sub = subs.get(key);
      if (failure) setFailures(key, [...failed(key), failure]);
      for (const f of files) {
        const cur = map.get(key) || { files: [] };
        if (!cur.files.some(x => x.id === f.id)) {
          map.set(key, { ...cur, files: mergeDraftFiles(cur.files, [f]) });
          sub?.file?.(f);
        }
      }
      notify(key);
      noted(key);
      return true;
    },
    /** 화면에 있는 입력칸이 끝난 올리기와 올리는 중인 수를 받습니다. */
    listen(key, sub) {
      subs.set(key, sub);
      return () => { if (subs.get(key) === sub) subs.delete(key); };
    },
    /** match(key) 가 참인 입력칸의 기억을 지웁니다(방 나감·1:1 대화 나감). 열려 있는 입력칸은 dropped 로 알려 쓰던 글도 비웁니다. match 가 없으면 모두(로그아웃·자료 지우기). */
    drop(match) {
      if (!match) {
        epoch += 1;
        map.clear();
        busy.clear();
        running.clear();
        for (const list of failures.values()) for (const f of list) if (!f.kept) f.cancel?.(); // 남겨 둔 것은 다시 로그인하면 되살려요
        failures.clear();
        gens.clear();
        stops.clear();
        for (const [k, sub] of subs) { notify(k); sub.failures?.([]); }
        return;
      }
      for (const k of new Set([...map.keys(), ...busy.keys(), ...failures.keys(), ...subs.keys()])) {
        if (!match(k)) continue;
        release([...keptIds(k)]);
        map.delete(k);
        busy.delete(k);
        running.delete(k);
        for (const f of failed(k)) f.cancel?.();
        setFailures(k, []);
        gens.set(k, (gens.get(k) || 0) + 1);
        notify(k);
        subs.get(k)?.dropped?.();
      }
    },
    keys: () => [...map.keys()],
  };
  return api;
}

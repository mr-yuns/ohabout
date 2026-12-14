// 방을 나갔다 돌아와도 같은 로그인 세션 안에서만 입력과 읽던 자리를 복원합니다.
// askTo: 질문하기로 고른 사람({ userId, name, tone, photoV }). 있으면 일반 글 대신 그 사람에게 질문으로 보냅니다.
// aiPicks: @ 목록에서 고른 봇 자리({ userId, name, start, end }, Mac 과 같은 모양). 글을 고치면 자리를 옮기고 겹친 것은 버려요(aiMentionText.mjs moveAiPicks).
// macroPick: / 목록에서 선택한 채널 봇 매크로({ item, rev, name, mode }, Mac 과 같은 @app/lib/roomMacros.js). 맨 앞 "/이름" 을 고치면 버려요.
// outbox: 보내자마자 목록 끝에 그리는 내 글(낙관적 보내기, Mac 의 @app/lib/outbox.js 와 같은 모양의 줄).
//   방을 나갔다 와도 같은 로그인 세션 안에서는 남아, 실패한 글을 그 자리에서 [다시 보내기]·[삭제]할 수 있어요.
import { t as tNow } from '@core/i18n/index.mjs';
import { toWire } from '@app/lib/listInput.js';
import { hasMentionAll } from '@app/lib/mentions.js';
import { aiMentionCandidates, moveAiPicks, replyMentionInsert, replyMentionOf, replyMentionUntouched, resolveAiMentions } from '../../../app/electron/aiMentionText.mjs';
import { svcMentionCandidates, svcMentionsOf } from '@app/lib/serviceBots.js';
import { askBotInsert, botMentionToken } from '@core/botName.mjs';
import { keepMacroPick, roomMacroCandidates, roomMacroInsert, roomMacroOf, roomMacroPick, withRoomMacro } from '@app/lib/roomMacros.js';
import { slashAt } from '@app/lib/slash.js';

/**
 * 보낼 글에서 부른 사람(멘션)을 찾습니다. 본문은 잠겨 서버가 읽지 못하므로 부른 사람 번호를 따로 보내야 알림이 갑니다.
 * Mac 과 같은 규칙: 구성원 이름을 긴 것부터 "@이름" 으로 찾고, 채널에서는 @전체·@ALL 도 봅니다(1:1 에서는 쓰지 않음).
 * @returns {{ mentions?: number[], mentionAll?: true }}
 */
export function mentionsOf(text, members = [], meId = 0, { dm = false } = {}) {
  const others = members.filter((m) => m.userId !== meId && m.name && !m.disabled);
  let rest = String(text || '');
  const ids = new Set();
  for (const name of [...new Set(others.map((m) => m.name))].sort((a, b) => b.length - a.length)) {
    if (!rest.includes(`@${name}`)) continue;
    for (const m of others) if (m.name === name) ids.add(m.userId);
    rest = rest.split(`@${name}`).join(' ');
  }
  const all = !dm && others.length > 0 && hasMentionAll(rest);
  return { ...(ids.size ? { mentions: [...ids] } : {}), ...(all ? { mentionAll: true } : {}) };
}
/**
 * @ 목록 후보: 사람 먼저(나·사용 중지 빼고, 이름에 query 가 든 사람 6명까지), 이어서 부를 수 있는 봇 4개까지(Mac 과 같은 aiMentionCandidates,
 * 남이 부르기를 꺼 둔 남의 봇은 빠짐). 봇 줄은 aiMention·mentionName(넣을 표기)이 붙어요.
 */
// svcBots: 그 방에 둔 서비스 봇(GET /api/rooms/:id/svc-bots). Mac 과 같은 후보(@app/lib/serviceBots.js svcMentionCandidates, 부를 수 없는 봇도 흐리게 보임).
export function mentionChoices(members = [], meId = 0, query = '', svcBots = []) {
  const people = members.filter((m) => m.userId !== meId && m.name && !m.disabled && m.name.includes(query)).slice(0, 6);
  return [...people, ...aiMentionCandidates(members, query, meId).slice(0, 4), ...svcMentionCandidates(svcBots, query).slice(0, 4)];
}

/**
 * @ 목록에서 하나를 고른 뒤의 입력칸: 쓰던 "@조각"을 "@이름 "으로 바꾸고, 봇이면 그 자리를 고른 봇 자리(addAiPicks)로 돌려줘요.
 * caret: 지금 커서, query: "@" 뒤에 쓴 조각.
 */
export function pickMentionEdit(text, caret, query, m) {
  const before = text.slice(0, caret - query.length - 1);
  const name = m.aiMention ? m.mentionName : m.name; // 서비스 봇은 봇 이름 그대로(보낼 때 svcMentionsOf 가 본문의 "@이름"으로 찾음)
  return {
    text: `${before}@${name} ${text.slice(caret)}`,
    caret: before.length + name.length + 2,
    addAiPicks: m.aiMention ? [{ userId: m.userId, name, start: before.length, end: before.length + name.length + 1 }] : [],
  };
}

/** 보낼 글에서 부른 봇(Mac 과 같은 resolveAiMentions): { ids, question, error }. 고른 자리(aiPicks)는 입력칸 글(rawText) 기준이에요. */
export const botsIn = ({ text, rawText, aiPicks }, members, meId) => resolveAiMentions(rawText ?? text, members || [], aiPicks || [], { meId });
/** 보낼 글에서 부른 서비스 봇: { ids, error }(부를 수 없는 봇이면 error, Mac 과 같은 글) */
export const svcBotsIn = ({ text, rawText, askTo }, svcBots, members, threadId = null) => (askTo && !threadId ? { ids: [], error: '' } : svcMentionsOf(rawText ?? text, svcBots || [], members));

/**
 * 입력칸 맨 앞에서 "/" 를 치는 중이면 이 채널의 채널 봇 매크로 후보(Mac Composer 의 / 목록과 같은 lib/roomMacros.js roomMacroCandidates).
 * 채널 본문의 일반 글에서만: 다이렉트 메시지·스레드·질문에는 없어요. 에이전트 매크로는 내 봇이 맡을 수 없으면 canUse 가 거짓(흐리게 + 까닭).
 */
export function macroChoices(text, caret, roomBot, myBot, { dm = false, thread = false, asking = false } = {}) {
  if (dm || thread || asking || !roomBot) return [];
  const s = slashAt(text, caret);
  return s ? roomMacroCandidates(roomBot, s.query, myBot) : [];
}
/** 매크로를 선택한 뒤의 초안 바꾸기: 맨 앞 낱말을 "/이름 " 으로 바꾸고 선택을 기억해요(draft.edit 에 넘겨요, caret 은 입력칸 자리). */
export function pickMacroEdit(text, c) {
  const next = roomMacroInsert(text, c.name);
  return { text: next.text, caret: next.caret, macroPick: roomMacroPick(c) };
}

/**
 * 서버로 보낼 글 본문(일반 글·질문 공용). 부른 사람(멘션)은 번호로, 부른 봇은 meta.aiMentions 로 따로 보내요(본문은 잠겨 서버가 읽지 못함).
 * 봇 호출 표기("@○○님의 봇")는 사람 멘션으로 세지 않아요. ctx: { members, meId, dm, threadId, basis(질문 스레드의 직접 답 근거), roomBot(채널 봇 상태) }
 * 선택한 채널 봇 매크로(macroPick)는 글이 아직 그 "/이름" 으로 시작하고 매크로가 그대로 있을 때만 meta.roomMacro 로 붙여요(에이전트 매크로는 내 봇도 부름).
 */
export function messageRequest({ text, rawText, aiPicks, files = [], clientId, replyTo, askTo, macroPick = null }, { members = [], meId, dm = false, threadId = null, basis = null, svcBots = [], roomBot = null }) {
  const ask = askTo && !threadId;
  const bots = ask ? { ids: [], question: rawText ?? text } : botsIn({ text, rawText, aiPicks }, members, meId);
  // 부른 서비스 봇(Mac Composer 와 같은 meta.svcMentions, 서버가 "누가 부를 수 있나"를 다시 확인). 질문에는 붙이지 않아요.
  const svc = svcBotsIn({ text, rawText, askTo }, svcBots, members, threadId);
  const { mentions, mentionAll } = mentionsOf(bots.question, members, meId, { dm: !!dm });
  const macro = !ask && !threadId && !dm ? roomMacroOf(rawText ?? text, macroPick, roomBot) : null;
  const meta = withRoomMacro({
    ...(ask ? { needsDecision: false } : {}),
    ...(replyTo && !threadId && !ask ? { replyTo: replyTo.id } : {}),
    ...(mentionAll ? { mentionAll: true } : {}),
    ...(bots.ids.length ? { aiMentions: bots.ids } : {}),
    ...(svc.ids.length ? { svcMentions: svc.ids } : {}),
  }, macro, meId);
  return {
    kind: ask ? 'question' : 'chat', body: text, clientId,
    ...(ask ? { targetUserId: askTo.userId } : {}),
    ...(files.length ? { files: files.map((f) => f.id) } : {}),
    ...(threadId ? { threadId } : {}),
    ...(mentions ? { mentions } : {}),
    ...(Object.keys(meta).length ? { meta } : {}),
    ...(basis || {}),
  };
}

/**
 * [봇에게 묻기](Mac 과 같은 core/botName.mjs askBotInsert): 입력칸 앞에 (스레드면 인용 블록) + "@내 봇 "을 넣은 초안 바꾸기.
 * 방 본문이면 그 메시지에 인용 답장을 걸어요(replyable 일 때). 돌려주는 값은 draft.edit 에 그대로 넘겨요.
 */
/**
 * 답장할 때 답한 사람·봇을 입력칸 앞에 @로 넣는 초안 바꾸기(Mac Composer 와 같은 replyMentionOf·replyMentionInsert, 2026-12-13).
 * 다이렉트 메시지에서는 사람은 넣지 않고 봇만 넣어요. 넣을 것이 없으면 {}(draft.edit 에 그대로 넘겨도 됨).
 */
export function replyMentionPatch({ text, aiPicks, autoMention = null }, m, members, meId, { dm = false } = {}) {
  const target = replyMentionOf(m, members, meId);
  if (!target || (dm && !target.bot)) return {};
  const ins = replyMentionInsert(text, aiPicks, target, autoMention);
  return ins ? { text: ins.text, aiPicks: ins.picks, autoMention: target } : {};
}

/** 답장 취소: 자동으로 넣은 @표기를 손대지 않았으면 같이 지워요(Mac Composer dropAutoMention 과 같음). */
export function replyCancelPatch({ text, autoMention = null }) {
  return { replyTo: null, autoMention: null, ...(replyMentionUntouched(text, autoMention) ? { text: '', aiPicks: [] } : {}) };
}

export function askBotPatch({ text, aiPicks }, meRow, m, { quote = '', reply = false } = {}) {
  const ins = askBotInsert(text, aiPicks, { quote, token: botMentionToken(meRow), userId: meRow.userId, name: meRow.name });
  return { text: ins.text, aiPicks: ins.picks, ...(reply ? { replyTo: m, askTo: null } : {}) };
}

const sessions = new WeakMap();
export function forgetRoomDrafts(room) {
  sessions.delete(room);
}

export function roomDraft(room, userId, roomId, threadId) {
  let session = sessions.get(room);
  if (!session || session.epoch !== room.epoch || session.userId !== userId) {
    session = { epoch: room.epoch, userId, drafts: new Map() };
    sessions.set(room, session);
  }
  const key = `${roomId}/${threadId || 0}`;
  if (!session.drafts.has(key)) session.drafts.set(key, new Draft());
  return session.drafts.get(key);
}

const empty = () => ({ text: '', replyTo: null, askTo: null, aiPicks: [], macroPick: null, files: [], busy: false, error: '', autoMention: null });
const NO_OUTBOX = Object.freeze([]);

class Draft {
  state = { ...empty(), outbox: NO_OUTBOX };
  listeners = new Set();
  clientId = null;
  position = null;

  snapshot = () => this.state;
  subscribe = (listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(patch) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** addAiPicks: 이번에 고른 봇 자리(글을 바꾼 뒤의 자리). 글이 바뀌면 이전에 고른 자리는 옮겨요. aiPicks 를 직접 주면 그 값을 써요(askBotPatch). */
  edit({ addAiPicks = null, ...patch }) {
    this.clientId = null;
    if ('text' in patch && !('aiPicks' in patch) && patch.text !== this.state.text) patch.aiPicks = moveAiPicks(this.state.text, patch.text, this.state.aiPicks);
    if (addAiPicks?.length) patch.aiPicks = [...(patch.aiPicks ?? this.state.aiPicks), ...addAiPicks];
    if ('text' in patch && !('macroPick' in patch)) patch.macroPick = keepMacroPick(patch.text, this.state.macroPick);
    this.update({ ...patch, error: '' });
  }

  async send(onSend) {
    const { text, files, replyTo, askTo, aiPicks, macroPick, busy } = this.state;
    if (busy || (!text.trim() && !files.length) || files.some((f) => f.pending)) return;
    const clientId = this.clientId ??= crypto.randomUUID();
    this.update({ busy: true, error: '' });
    try {
      await onSend({ text: toWire(text).trim(), rawText: text, aiPicks, macroPick, files, replyTo, askTo, clientId }); // 글머리표 "• " 는 마크다운 "- " 로
      if (this.clientId === clientId) {
        this.clientId = null;
        this.update(empty()); // 보낼 줄(outbox)은 그대로 둬요
      } else {
        // 전송 중에 이어 쓴 문장과 새 인용·첨부만 남깁니다.
        this.update({
          busy: false,
          text: this.state.text === text ? '' : this.state.text,
          aiPicks: this.state.text === text ? [] : this.state.aiPicks,
          macroPick: this.state.text === text ? null : this.state.macroPick,
          replyTo: this.state.replyTo === replyTo ? null : this.state.replyTo,
          askTo: this.state.askTo === askTo ? null : this.state.askTo,
          files: this.state.files.filter((f) => !files.includes(f)),
        });
      }
    } catch (err) {
      this.update({ busy: false, error: err?.message || tNow('mobile.draft.sendFailed') });
    }
  }

  // ---------- 낙관적 보내기(일반 글): 보내기를 누르면 입력칸을 바로 비우고, 글은 '보내는 중' 줄로 목록 끝에 바로 보여요.

  /**
   * 지금 쓴 글을 보낼 줄에 넣고 보냅니다. 첨부를 올리는 중이거나 보낼 것이 없으면 아무것도 하지 않아요(null).
   * makeItem({ text, files, replyTo, askTo }, cid) → 보낼 줄 한 칸(@app/lib/outbox.js 의 outItem). cid 는 서버의 clientId 로도 가서
   * 응답을 잃고 다시 보내도 서버가 글을 한 번만 만들어요. deliver(item) → 보내고 진짜 글을 목록에 넣는 Promise.
   * 돌려주는 값: 보내기가 끝나면(성공·실패 모두) 풀리는 Promise.
   */
  post(makeItem, deliver) {
    const { text, files, replyTo, askTo, aiPicks, macroPick } = this.state;
    if ((!text.trim() && !files.length) || files.some((f) => f.pending)) return null;
    const item = makeItem({ text: toWire(text).trim(), rawText: text, aiPicks, macroPick, files, replyTo, askTo }, crypto.randomUUID()); // 글머리표 "• " 는 마크다운 "- " 로
    this.clientId = null;
    this.update({ text: '', replyTo: null, askTo: null, aiPicks: [], macroPick: null, files: [], error: '', autoMention: null, outbox: [...this.state.outbox, item] });
    return this.deliver(item.cid, deliver);
  }

  /** 실패한 글을 같은 clientId 로 다시 보냅니다. */
  retry(cid, deliver) {
    return this.deliver(cid, deliver);
  }

  /** 보내지 못한 글을 지웁니다(서버에는 닿지 않은 글). */
  discard(cid) {
    this.setOutbox(this.state.outbox.filter((x) => x.cid !== cid));
  }

  /** 실시간 이벤트로 진짜 글이 먼저 왔어요: 줄을 숨기고(sent), 보내기 응답이 오면 뺍니다(@app/lib/outbox.js 의 markSent). */
  markSent(cid, realId) {
    this.setOutbox(this.state.outbox.map((x) => (x.cid === cid && x.state !== 'sent' ? { ...x, state: 'sent', realId } : x)));
  }

  setOutbox(outbox) {
    this.update({ outbox: outbox.length ? outbox : NO_OUTBOX });
  }

  async deliver(cid, deliver) {
    const item = this.state.outbox.find((x) => x.cid === cid);
    if (!item || item.inFlight) return; // 보내는 중에 [다시 보내기]를 또 눌러도 한 번만
    this.setOutbox(this.state.outbox.map((x) => (x.cid === cid ? { ...x, state: x.state === 'sent' ? 'sent' : 'sending', error: '', inFlight: true } : x)));
    try {
      await deliver(item);
      this.setOutbox(this.state.outbox.filter((x) => x.cid !== cid));
    } catch (err) {
      // 이벤트로 진짜 글이 이미 왔으면(sent) 실패를 보이지 않고 줄만 뺍니다(서버가 바빠 실패로 돌아왔지만 실제로는 만들어진 글).
      this.setOutbox(this.state.outbox.flatMap((x) => (x.cid !== cid ? [x] : x.state === 'sent' ? [] : [{
        ...x, state: 'failed', inFlight: false, tries: (x.tries || 0) + 1, code: err?.code || '',
        error: err?.message || tNow('mobile.message.tryLater'),
      }])));
    }
  }
}

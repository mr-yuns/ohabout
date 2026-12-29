// 채널 봇(채널마다 하나, server/src/roomBot.js · core/content.mjs 의 room.bot)의 화면 규칙: Mac·폰 입력칸의 / 매크로 목록과 채널 설정 › 채널 봇이 같이 써요.
// 상태(state)는 GET /api/rooms/:id/bot 을 내용 계층이 푼 값 { bot: { on, name, rev, canEdit }, items: [{ id, kind, mode, on, rev, text, name?, desc?, locked? }] } 이에요.
// 매크로 이름·설명·문구는 방 열쇠로 잠겨 서버는 모르고, 이름 겹침은 여기서 봐요(대소문자 무시).
import { t } from '../../core/i18n/index.mjs';
import { ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX, ROOM_MACRO_NAME_RE } from '../../core/content.mjs';
import { aiMentionStatus } from '../../electron/aiMentionText.mjs';

export { ROOM_BOT_TEXT_MAX, ROOM_MACROS_MAX, ROOM_MACRO_DESC_MAX };
export const ROOM_BOT_NAME_MAX = 30; // 봇 이름(서버 roomBot.js ROOM_BOT_NAME_MAX 와 같은 값)
export const ROOM_MACRO_NAME_MAX = 32; // 매크로 이름 글자 수(ROOM_MACRO_NAME_RE 의 {1,32})
export const ROOM_MACRO_MODES = ['text', 'agent'];
/** 입장 인사·나감 문구의 자리표시 안내·예시(room.bot.slotsHint·joinPh·leavePh)에 넣는 값: 관리자가 입력할 {name}·{channel} 글자 그대로 */
export const SLOT_TOKENS = Object.freeze({ name: '{name}', channel: '{channel}' });

// 한글은 낱자로 풀어서 견줘요("요" 까지만 쳐도 "요약" 에 맞게, lib/slash.js 와 같음). 대소문자는 무시해요.
const macroKey = (s) => String(s || '').toLowerCase().normalize('NFKD');
/** 매크로 이름 다듬기: 앞뒤 공백과 앞에 붙인 "/" 를 떼요(입력칸에는 "/" 가 이미 붙어 보여요). */
export const cleanMacroName = (name) => String(name ?? '').trim().replace(/^\/+/, '');

/** 켜진 채널 봇의 쓸 수 있는 매크로(켜짐·열림·이름 있음), 설정한 순서대로. 봇이 꺼져 있으면 빈 목록. */
export function liveMacros(state) {
  if (!state?.bot?.on || !Array.isArray(state.items)) return [];
  return state.items.filter((it) => it?.kind === 'macro' && it.on && !it.locked && typeof it.name === 'string' && it.name && ROOM_MACRO_MODES.includes(it.mode));
}

/**
 * 에이전트 매크로를 맡을 내 봇의 상태(@ 목록의 봇 후보와 같은 규칙, electron/aiMentionText.mjs): { ok, why }
 * 봇이 꺼져 있으면(플랫폼 없음·사용 중지) 또는 지금 부름을 받을 수 없으면(Mac 꺼짐·준비 안 됨) 흐리게 두고 까닭을 보여요.
 */
export function myBotForMacro(meRow) {
  if (!meRow || meRow.disabled || !meRow.ai || meRow.ai === 'none') return { ok: false, why: t('composer.macro.botOff') };
  if (aiMentionStatus(meRow) === 'offline') return { ok: false, why: t('composer.macro.botResting') };
  return { ok: true, why: '' };
}

/**
 * / 목록의 채널 봇 매크로 후보: "/" 뒤에 친 글이 이름에 든 것(앞부분이 맞는 것 먼저). 에이전트 매크로는 내 봇이 맡을 수 없으면 흐리게 + 까닭.
 * → [{ roomMacro: true, item, rev, name, desc, mode, canUse, why }]
 */
export function roomMacroCandidates(state, query = '', myBot = { ok: true, why: '' }) {
  const q = macroKey(query);
  const out = [];
  for (const it of liveMacros(state)) {
    const key = macroKey(it.name);
    if (!key.includes(q)) continue;
    const blocked = it.mode === 'agent' && !myBot?.ok;
    out.push({ roomMacro: true, item: it.id, rev: it.rev, name: it.name, desc: it.desc || '', mode: it.mode, canUse: !blocked, why: blocked ? myBot.why || '' : '', starts: key.startsWith(q) });
  }
  return out.sort((a, b) => Number(b.starts) - Number(a.starts)).slice(0, 20).map(({ starts, ...c }) => c);
}

/** 동작의 짧은 이름(목록·설정 줄의 작은 글): 보낼 문구 · 에이전트 */
export const macroModeLabel = (mode) => t(mode === 'agent' ? 'room.bot.modeAgentShort' : 'room.bot.modeTextShort');
/** 매크로 후보의 작은 글: "보낼 문구" 또는 "에이전트"(+ 사용할 수 없으면 까닭) */
export const roomMacroRole = (c) => [macroModeLabel(c.mode), c.canUse ? '' : c.why].filter(Boolean).join(' · ');

/** 매크로를 선택한 뒤의 글: 맨 앞 낱말("/요" 처럼 치던 것)을 "/이름 " 으로 바꿔요. → { text, caret } */
export function roomMacroInsert(text, name) {
  const head = `/${name} `;
  return { text: head + String(text || '').replace(/^\/[^\s/]*[ \t]*/, ''), caret: head.length };
}
/** 선택한 매크로를 기억하는 값(Mac 입력칸 기억·폰 초안): { item, rev, name, mode } */
export const roomMacroPick = (c) => ({ item: c.item, rev: c.rev, name: c.name, mode: c.mode });

/** 글이 아직 선택한 "/이름" 으로 시작하는지(맨 앞 낱말을 고치면 선택을 버려요) */
export function startsWithMacro(text, pick) {
  if (!pick || !Number.isSafeInteger(pick.item)) return false;
  const first = /^\/([^\s/]+)(?:\s|$)/.exec(String(text || ''));
  return !!first && macroKey(first[1]) === macroKey(pick.name);
}

/** 목록에서 고르지 않고 이름을 다 쳐서(또는 붙여 넣어) 쓴 매크로: 맨 앞 낱말이 이름과 똑같을 때만. 고른 것과 같은 모양(roomMacroPick) */
const typedMacro = (text, state) => {
  const it = liveMacros(state).find((x) => startsWithMacro(text, { item: x.id, name: x.name }));
  return it ? { item: it.id, rev: it.rev, name: it.name, mode: it.mode } : null;
};

/**
 * 보낼 글에 붙일 meta.roomMacro: 글이 선택한 "/이름" 으로 시작하고, (state 를 주면) 그 매크로가 같은 동작으로 그대로 있을 때만.
 * 고르지 않았어도 이름을 다 쳤으면 고른 것과 같아요(typed 가 거짓이면 보통 글: Mac 에서 Esc 로 목록을 닫은 글).
 * 문구 매크로는 { item }(서버가 바로 답함), 에이전트 매크로는 { item, rev }(부른 사람의 봇이 맡음, 보낼 때 aiMentions 에 나를 더해요). 아니면 null.
 */
export function roomMacroOf(text, picked, state = null, { typed = true } = {}) {
  const pick = startsWithMacro(text, picked) ? picked : typed ? typedMacro(text, state) : null;
  if (!pick) return null;
  if (state) {
    const it = liveMacros(state).find((x) => x.id === pick.item);
    if (!it || it.mode !== pick.mode) return null;
  }
  return pick.mode === 'agent' && Number.isSafeInteger(pick.rev) ? { item: pick.item, rev: pick.rev } : { item: pick.item };
}

/** 글을 고친 뒤에도 선택한 매크로를 들고 있을지(맨 앞 "/이름" 이 그대로일 때만) */
export const keepMacroPick = (text, pick) => (pick && startsWithMacro(text, pick) ? pick : null);

/** 보낼 meta 를 만드는 곳(Mac·폰 같음): 매크로 표지와 에이전트 매크로면 내 봇 부르기를 더한 aiMentions */
export function withRoomMacro(meta, macro, meId) {
  if (!macro) return meta;
  const ai = Number.isSafeInteger(macro.rev) ? [...new Set([...(meta.aiMentions || []), meId])] : meta.aiMentions;
  return { ...meta, roomMacro: macro, ...(ai?.length ? { aiMentions: ai } : {}) };
}

// ---------- 채널 설정 › 채널 봇

/**
 * 매크로 이름의 문제(없으면 ''): 띄어쓰기 없는 글자·숫자·_·- 32자까지, 이 채널의 다른 매크로와 대소문자 무시로 겹치지 않게.
 * selfId: 고치는 매크로(자기 자신과는 견주지 않음)
 */
export function macroNameProblem(name, items = [], selfId = null) {
  const clean = cleanMacroName(name);
  if (!clean) return t('room.bot.nameEmpty');
  if (!ROOM_MACRO_NAME_RE.test(clean)) return t('core.content.badRoomMacroName', { max: ROOM_MACRO_NAME_MAX });
  const key = macroKey(clean);
  if (items.some((it) => it?.kind === 'macro' && it.id !== selfId && macroKey(it.name) === key)) return t('room.bot.nameTaken');
  return '';
}

/** 매크로 미리보기 한 문장: "채널에서 /이름 매크로를 보내면 → …" */
export const macroSentence = ({ name, mode }) => t(mode === 'agent' ? 'room.bot.sentenceAgent' : 'room.bot.sentenceText', { name: cleanMacroName(name) || t('room.bot.macroNamePh') });

/** 입장 인사·나감 문구 항목(방마다 하나): 없으면 null */
export const botItemOf = (state, kind) => (Array.isArray(state?.items) ? state.items.find((it) => it?.kind === kind) || null : null);
/** 설정한 매크로(꺼진 것·열 수 없는 것도) */
export const macroItems = (state) => (Array.isArray(state?.items) ? state.items.filter((it) => it?.kind === 'macro') : []);

const same = (a, b) => (a ?? '') === (b ?? '');
const MACRO_KEYS = ['name', 'desc', 'text', 'mode', 'on'];
/** 매크로에서 내가 바꾼 칸만. from: 고치기 시작한 때의 항목(열 수 없던 항목은 글 칸을 모두 새로), v: 지금 칸의 값 */
export const macroPatch = (from, v) => Object.fromEntries(Object.entries(v)
  .filter(([k, x]) => (from.locked && k !== 'mode' && k !== 'on') || !same(from[k], x)));
/** 같은 칸을 남도 바꿔 저장하지 못한 뒤: 내가 바꾼 칸은 내 글 그대로, 바꾸지 않은 칸은 새 값(now)으로 */
export const macroRebase = (from, now, v) => { const mine = macroPatch(from, v); return Object.fromEntries(MACRO_KEYS.filter((k) => k in v).map((k) => [k, k in mine ? v[k] : now[k] ?? ''])); };

/**
 * 채널 봇 요청(Mac window.room.api · 폰 c.room.api 를 넘겨요). 쓰는 경로는 모두 새 { bot, items } 를 돌려줘요.
 * 저장은 고치기 시작한 때의 것(from)과 견줘요. 쓰는 동안 화면이 새 판을 읽어도 남이 먼저 저장한 글을 말없이 덮지 않게요.
 * 다른 사람이 바꾼 것이 내가 고친 칸이 아니면 새 판으로 바로 저장하고, 같은 칸일 때만 오류를 던져요(staleError. 화면이 다시 읽고 알림, 쓰던 글은 그대로).
 */
export function roomBotApi(api, roomId) {
  const base = `/api/rooms/${roomId}/bot`;
  const load = () => api('GET', base);
  const addItem = (body) => api('POST', `${base}/items`, body);
  const editItem = async (from, patch) => {
    let it = from;
    for (let n = 0; ; n += 1) {
      try { return await api('PATCH', `${base}/items/${it.id}`, { baseRev: it.rev, ...patch }); } catch (e) {
        if (!staleError(e)) throw e;
        const out = await load();
        const now = out?.items?.find((x) => x.id === it.id);
        const left = Object.keys(patch).filter((k) => !same(now?.[k], patch[k])); // 다른 사람이 이미 같은 값으로 바꾼 칸은 빼고
        if (now && !left.length) return out;
        // 둘 다 열 수 없으면 글이 바뀌었는지 볼 수 없어요: 덮지 않고 알려요
        if (!now || n >= 2 || left.some((k) => !same(now[k], from[k]) || (now.locked && k !== 'mode' && k !== 'on'))) throw e;
        it = now;
      }
    }
  };
  return {
    load,
    setBot: (patch) => api('PATCH', base, patch),
    // 봇 이름: 저장하기 직전에 읽어 견주고, 읽은 판에만 써요(읽고 쓰는 사이 바뀌었으면 다시 읽어 견줌. 판을 보지 않는 예전 서버는 전처럼 바로 저장)
    setName: async (from, name) => {
      for (let n = 0; ; n += 1) {
        const out = await load();
        if (same(out?.bot?.name, name)) return out;
        if (!same(out?.bot?.name, from)) throw Object.assign(new Error('room_bot_stale'), { code: 'room_bot_stale' });
        try { return await api('PATCH', base, { name, baseRev: out.bot.rev }); } catch (e) { if (!staleError(e) || n >= 2) throw e; }
      }
    },
    addItem,
    editItem,
    // 입장 인사·나감 문구. from: 쓰기 시작한 때의 항목(그때 없었으면 null). 그사이 그 항목이 지워졌으면(쓴 사람의 계정 삭제) 새로 만들고, 다른 사람이 만들었으면 덮지 않고 엇갈림으로 알려요
    saveText: async (kind, from, text) => {
      if (from) try { return await editItem(from, { text }); } catch (e) { if (e?.code !== 'no_room_bot_item') throw e; }
      try { return await addItem({ kind, on: from?.on !== false, text }); } catch (e) {
        if (!staleError(e)) throw e;
        const out = await load();
        if (same(botItemOf(out, kind)?.text, text)) return out;
        throw e;
      }
    },
    removeItem: (it) => api('DELETE', `${base}/items/${it.id}`),
  };
}
/** 엇갈림(다른 사람이 먼저 고치거나 만듦)으로 거절된 오류인지 */
export const staleError = (e) => e?.code === 'room_bot_stale' || e?.code === 'room_bot_item_exists';
/**
 * 고치는 칸 하나의 상태 { typed, from }: 처음 고칠 때의 값(from)을 기억하고, 도로 같은 글이 되면 고친 것이 없는 것(null)으로 봐요.
 * textOf: from 에서 글을 꺼내는 법(항목이면 it.text). 이름처럼 from 이 글이면 안 넘겨요.
 */
export const typing = (edit, typed, now, textOf = (x) => x) => { const from = edit ? edit.from : now; return typed === (textOf(from) || '') ? null : { typed, from }; };
export const itemText = (it) => it?.text || '';

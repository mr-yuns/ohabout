// 채널 설정 › 채널 도우미에서 쓰던 글과 저장(Mac components/RoomBotSettings.jsx · 폰 mobile/src/ui/RoomBotSettings.jsx 가 같이 써요).
// 저장은 채널 설정의 다른 화면과 같은 한 가지: 스위치는 누르는 즉시, 글(봇 이름 · 입장 인사 · 나감 문구)은 화면의 [저장] 하나.
// 쓰던 글은 서버 상태와 따로 들고 있어요. 다른 칸을 저장하거나 다른 사람이 먼저 고쳐 다시 읽어도 쓰던 글이 지워지지 않아요(QA MA4c-04).
// 쓰기 시작한 때의 값(from)도 함께 들고 있다가 저장할 때 견줘요. 그사이 다른 사람이 같은 칸을 바꿨을 때만 알리고, 알린 뒤 다시 저장하면 내 글로 바꿔요(D-24).
import { useEffect, useRef, useState } from 'react';
import { t } from '../../core/i18n/index.mjs';
import { keepDraft, keptDraft } from './promptDraft.js';
import { SLOT_TOKENS, botItemOf, itemText, macroItems, roomBotApi, staleError, typing } from './roomMacros.js';

export const TEXT_KINDS = ['join', 'leave'];
const FIELDS = ['name', ...TEXT_KINDS];
/** 문구가 아직 없을 때 스위치를 켜면 저장하는 글. 입력칸의 예시와 같아요. */
export const starterText = (kind) => t(kind === 'join' ? 'room.bot.joinPh' : 'room.bot.leavePh', SLOT_TOKENS);

/**
 * keep: 화면을 닫아도 쓰던 글을 들고 있을 이름(없으면 들고 있지 않아요).
 * run(fn): 요청 하나를 보내고 새 상태를 넣어요 → { ok, state } · { why, stale: 다시 읽은 상태 }(엇갈림: 다음 저장은 이 상태와 견줌) · { why }(그 밖의 실패).
 */
export function useRoomBotForm({ roomId, state, reload, put, call, keep = '', errorText = (e) => e?.message || '', onFail = () => {} }) {
  const [draft, setDraft] = useState(() => (keep ? Object.fromEntries(FIELDS.map((k) => [k, keptDraft(keep, k)]).filter(([, v]) => v !== undefined)) : {}));
  // draft: 쓰던 글 { typed, from: 쓰기 시작한 때의 값(이름은 글, 문구는 항목) }. 없으면 서버 값
  const latest = useRef(draft); // 저장하는 동안 더 쓴 글을 알아봐요
  latest.current = draft;
  const [on, setOn] = useState({}); // 누른 즉시 바뀌어 보이게(끝나면 서버 값을 따르고, 실패하면 되돌아가요)
  const [note, setNote] = useState('');
  const [blank, setBlank] = useState(''); // 비워 둔 채 저장하려던 문구 칸(join·leave): 까닭을 그 칸 아래에 보여요
  const api = roomBotApi(call, roomId);
  const bot = state?.bot || null;
  const canEdit = !!bot?.canEdit;
  const items = { join: state ? botItemOf(state, 'join') : null, leave: state ? botItemOf(state, 'leave') : null };
  const now = { name: bot?.name || '', join: items.join?.text || '', leave: items.leave?.text || '' };
  const baseOf = (k, s) => (k === 'name' ? s?.bot?.name || '' : s ? botItemOf(s, k) : null);
  const valueOf = (k) => draft[k]?.typed ?? now[k];
  const changed = (k) => draft[k] != null && draft[k].typed.trim() !== now[k].trim();
  const edited = !!state && canEdit && FIELDS.some(changed);
  useEffect(() => {
    if (keep && state) for (const k of FIELDS) keepDraft(keep, k, changed(k) ? draft[k] : undefined);
  }); // 렌더마다 견줘요: 쓰던 글과 서버 값 어느 쪽이 바뀌어도 남길 것이 달라져요
  const run = async (fn) => {
    setNote('');
    setBlank('');
    try { const next = await fn(); put(next); return { ok: true, state: next }; } catch (e) {
      onFail(e);
      const twisted = staleError(e);
      const stale = twisted ? await reload() : null;
      const why = twisted ? t('room.bot.stale') : errorText(e) || t('room.bot.saveFailed');
      setNote(why);
      return { why, stale };
    }
  };
  const flip = async (key, next, fn) => {
    setOn((s) => ({ ...s, [key]: next }));
    const r = await run(fn);
    setOn(({ [key]: _, ...rest }) => rest);
    return r;
  };
  // 저장한 칸은 비워요. 저장하는 동안 더 쓴 글은 남기되, 견줄 기준은 방금 저장한 값으로 바꿔요(내 저장과 엇갈린 것으로 보지 않게)
  const settle = (k, sent, next) => setDraft((d) => {
    if (d[k] && d[k].typed.trim() !== sent) return { ...d, [k]: { ...d[k], from: baseOf(k, next) } };
    const { [k]: _, ...rest } = d;
    return rest;
  });
  /** 글 하나 저장. 엇갈리면 기준만 새 값으로 바꾸고 쓰던 글은 그대로 둬요 */
  const saveOne = async (k, fn) => {
    const sent = valueOf(k).trim();
    const r = await run(() => fn(draft[k].from, sent));
    if (r.ok) settle(k, sent, r.state);
    else if (r.stale) setDraft((d) => d[k] ? { ...d, [k]: { ...d[k], from: baseOf(k, r.stale) } } : d);
    return !!r.ok;
  };
  return {
    api, bot, canEdit, items, edited, note, blank, run, valueOf,
    clearNote: () => setNote(''),
    write: (k, text) => { setNote(''); setBlank(''); setDraft((d) => ({ ...d, [k]: typing(d[k], text, baseOf(k, state), k === 'name' ? undefined : itemText) })); },
    botOn: on.bot ?? !!bot?.on,
    toggleBot: (next) => flip('bot', next, () => api.setBot({ on: next })),
    textOn: (k) => on[k] ?? !!items[k]?.on,
    // 문구가 아직 없으면 쓰던 글(없으면 예시 글)로 바로 만들어요. 켜 둔 것처럼 보이다 나가면 꺼지지 않게(QA MA4c-05)
    toggleText: async (k, next) => {
      if (items[k]) return void flip(k, next, () => api.editItem(items[k], { on: next }));
      const text = valueOf(k).trim() || starterText(k);
      const r = await flip(k, next, () => api.addItem({ kind: k, on: true, text }));
      if (r.ok) settle(k, text, r.state);
    },
    macroOn: (it) => on[`m${it.id}`] ?? !!it.on,
    toggleMacro: (it, next) => flip(`m${it.id}`, next, () => api.editItem(it, { on: next })),
    /** 고친 글을 차례로 저장해요. 모두 저장했고 그동안 더 쓴 글도 없으면 true(화면을 닫아도 됨). 하나라도 막히면 쓰던 글을 그대로 두고 까닭을 보여요. */
    save: async () => {
      const texts = TEXT_KINDS.filter(changed);
      const empty = texts.find((k) => !valueOf(k).trim());
      if (empty) { setNote(''); setBlank(empty); onFail(null); return false; }
      if (changed('name') && !(await saveOne('name', (from, name) => api.setName(from, name)))) return false;
      for (const k of texts) if (!(await saveOne(k, (from, text) => api.saveText(k, from, text)))) return false;
      return FIELDS.every((k) => latest.current[k] == null || latest.current[k].typed === draft[k]?.typed);
    },
    /** 매크로 저장. from: 고치기 시작한 때의 항목(새로 만들면 null). → { ok } · { why, now: 엇갈린 뒤 다시 읽은 그 매크로 } */
    saveMacro: async (from, v) => {
      const r = await run(() => (from ? api.editItem(from, v) : api.addItem({ kind: 'macro', ...v })));
      return { ...r, now: r.stale && from ? macroItems(r.stale).find((x) => x.id === from.id) || null : null };
    },
  };
}

/** 글의 고른 자리에 자리표시({name}·{channel})를 넣어요. → { text, caret } */
export function putToken(text, start, end, token) {
  const s = String(text ?? '');
  const a = Math.max(0, Math.min(start ?? s.length, s.length));
  const b = Math.max(a, Math.min(end ?? a, s.length));
  return { text: s.slice(0, a) + token + s.slice(b), caret: a + token.length };
}

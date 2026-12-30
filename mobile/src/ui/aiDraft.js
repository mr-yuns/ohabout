// 에이전트 작업·작업 공간 입력칸에 쓰던 글·첨부와 보내지 못한 요청의 보관(방 입력칸의 roomDraft.js 와 같은 규칙):
// 화면을 나갔다 와도 같은 로그인 세션 안에서는 작업마다 남아요. 로그아웃하거나 계정이 바뀌면 메모리에서 지워요.
// 쓰던 글과 붙인 파일은 앱을 껐다 켜거나 계정을 바꿨다 돌아와도 남아요(room.drafts, bridge/draftStore.js. 파일의 내용은 bridge/fileKeep.js).
// 보내지 못한 지시는 글도 파일도 말풍선 줄(↻ | ✕)에만 있고 입력칸은 비어요. 앱을 껐다 켜도 그 줄로 돌아오고 저절로 보내지 않아요.
// 파일도 함께 남아 그 줄의 ↻ 한 번이면 글과 파일이 같이 가요. 파일을 남기지 않던 옛 판의 줄은 글만 입력칸에 돌려놓아요(takeBack).
// 답만 끊긴 지시는 이미 간 것일 수 있어요(back). Mac 이 받은 번호(asked)에 있으면 조용히 지우고, 없으면 ↻ 를 열어요.
// 번호를 모르는 옛 Mac(1.0.97)은 기록의 글로 간 것만 알아보고, 끝내 모르면 1분 뒤 사람에게 맡겨요(watchUnsure).
// 다시 보내기는 보냈던 Mac 이 켜져 있으면 그 Mac 으로 가요(asking). 꺼져 저절로 다른 Mac 을 보게 됐으면 1분은 확인 중이에요(#missed).
// 변경 의견(notes)은 줄을 만들지 않고 의견 시트에만 남아요: 갔는지 확인하는 동안 [보내기]를 막고, 간 것이면 그 의견만 지워요.
// 새 작업의 첫 요청이 Mac 에 닿기 전에는 Mac 의 목록에 그 작업이 없어요. 여기 적어 둔 것(first)으로 폰이 목록에 그려요(unsentTasks).
// 범위: 'solo:<작업>' · 'room:<방>' 채널 작업 공간 · 'new' 새 작업 시트 · 'handoff:<답>' AI에게 묻기의 [작업으로 맡기기](답마다 따로, 남은 글은 새 작업 시트로, takeHandoff)
import { answerLost, placeByTime, sameMine } from './aiState.js';
import { reviewComments, setReviewComments } from '@app/lib/review.js';
import { askTogether } from '@core/placeAsk.mjs';
import { keepFile, keptFiles, keptList, readFile, stillKept, unreadable } from './keptFile.js';
import { readBlob } from '../bridge/placeWork.js';
import { macKey } from '../bridge/draftStore.js';
import { sameLogin } from '../bridge/sameLogin.js';

const sessions = new WeakMap(); // room → { epoch, store, users: Map(계정 → Map(범위 → AiDraft)) }

export function forgetAiDrafts(room) {
  for (const drafts of sessions.get(room)?.users.values() || []) for (const d of drafts.values()) d.dispose();
  sessions.delete(room);
}

function sessionOf(room) {
  let session = sessions.get(room);
  if (!session || session.epoch !== room.epoch || session.store !== room.drafts) { // store: roomDraft.js 와 같은 까닭
    forgetAiDrafts(room);
    session = { epoch: room.epoch, store: room.drafts, users: new Map(), still: sameLogin(room) };
    sessions.set(room, session);
  }
  return session;
}

export function aiDraft(room, userId, scopeKey) {
  userId = userId || 0;
  const session = sessionOf(room);
  // 계정마다 따로 둬요. 로그아웃하거나 계정을 바꾸는 사이에는 열린 대화(전 계정)와 새 작업 칸(계정 없음)이 함께 그려져요:
  // 번호가 다르다고 서로의 것을 지우면 두 화면이 끝없이 다시 그려 앱이 멈춰요.
  let drafts = session.users.get(userId);
  if (!drafts) session.users.set(userId, drafts = new Map());
  if (!drafts.has(scopeKey)) {
    const draft = new AiDraft(scopeKey);
    draft.still = session.still;
    draft.onFirst = () => { for (const fn of [...(unsentSubs.get(room) || [])]) fn(); };
    drafts.set(scopeKey, draft);
    draft.keepIn(room.drafts, scopeKey);
  }
  return drafts.get(scopeKey);
}

// ---------- 보내지 못한 첫 요청이 있는 작업(에이전트 탭의 목록)

const unsentSubs = new WeakMap(); // room → Set(함수)
const NONE = Object.freeze([]);
/** 아래 목록이 바뀌었을 수 있을 때 불러요. 돌려주는 함수로 그만 들어요 */
export function onUnsent(room, fn) {
  if (!unsentSubs.has(room)) unsentSubs.set(room, new Set());
  unsentSubs.get(room).add(fn);
  return () => unsentSubs.get(room).delete(fn);
}
/** 첫 요청이 Mac 에 닿지 않은 작업들(작업 목록의 줄 모양, mac: 만든 Mac). Mac 은 받은 것이 없는 작업을 목록에 두지 않아, 폰이 그리지 않으면 쓴 글을 다시 찾을 길이 없어요. 바뀌지 않으면 같은 배열 */
export function unsentTasks(room, userId) {
  const session = sessionOf(room);
  if (room.drafts && userId && room.user?.id === userId) for (const scope of room.drafts.kept((s, v) => s.startsWith('solo:') && !!v.first)) aiDraft(room, userId, scope);
  const list = [...(session.users.get(userId || 0)?.values() || [])].map((d) => d.unsentRow()).filter(Boolean);
  const sig = JSON.stringify([userId, list]);
  if (session.unsent?.sig !== sig) session.unsent = { sig, list: list.length ? list : NONE };
  return session.unsent.list;
}
/** Mac 의 작업 목록(keys)에 있는 작업은 첫 요청을 받은 것이에요: 폰이 따로 그리지 않아요(열어 보지 않았어도) */
export function taskListed(room, userId, keys) {
  const mine = new Set(unsentTasks(room, userId).map((r) => r.key));
  for (const key of keys) if (mine.has(key)) aiDraft(room, userId, `solo:${key}`).listed();
}

/** 새 작업 시트에 쓰던 것(글·그림·파일)이 있는지 */
export const writingIn = ({ text, image, files }) => !!(text.trim() || image || files.length);
/** 새 작업 시트에서 고른 것(start)에서 승인 방식과 그 확인을 빼요: 덜 묻는 방식은 쓰던 글에만 이어 쓰고 다음 새 작업에 말없이 남지 않게. 다른 Mac 에서 고른 것(others)도 쓰던 글과 함께만 남아요 */
export function plainStart(start) {
  if (!start?.modes && !start?.sure && !start?.others) return start || null;
  const { modes: _modes, sure: _sure, others: _others, ...rest } = start;
  return rest;
}

const HANDOFF = /^handoff(?::|$)/; // 'handoff' 하나에 두던 옛 판의 글도
/**
 * 맡기지 못하고 남은 [작업으로 맡기기]의 글(만들기 전에 앱이 꺼졌거나, 시트를 닫은 뒤 실패함)을 새 작업 시트로 옮겨요. 쓰던 글이 있으면 그 뒤에, 없으면 버려 둔 승인 방식은 붙지 않게.
 * 보내는 중이거나 시트에 열려 있는 글은 두고, 새 작업을 보내는 중이면(그 글이 곧 비워짐) 다음에 옮겨요. only: 그 글(AiDraft) 하나만
 */
export function takeHandoff(room, userId, only = null) {
  const to = aiDraft(room, userId, 'new');
  if (to.state.sending) return;
  const scopes = new Set([...(room.drafts?.kept((scope) => HANDOFF.test(scope)) || []), ...sessionOf(room).users.get(userId || 0).keys()]);
  for (const from of only ? [only] : [...scopes].filter((scope) => HANDOFF.test(scope)).map((scope) => aiDraft(room, userId, scope))) {
    const { text, sending } = from.state;
    if (sending || from.open || !text.trim()) continue;
    if (!writingIn(to.state)) to.set('start', plainStart);
    to.set('text', (mine) => (mine.trim() ? `${mine.trimEnd()}\n\n${text}` : text));
    to.keepNow(); // 여기에 먼저 적고 나서 원래 자리를 비워요(그 사이 앱이 꺼져도 한 곳에는 남게)
    from.set('text', '');
  }
}

const release = (x) => { if (x?.url) { try { URL.revokeObjectURL(x.url); } catch { /* 이미 풀림 */ } } };
const empty = () => ({ text: '', image: null, files: [], sending: false, filing: null, note: null, start: null });
const itemsOf = ({ list = [], img = null }) => [...list, ...(img ? [img] : [])];
const isFailed = (e) => !!e?.local && !!e.failed;
const HOLD_MAX = 60 * 1024 * 1024;
const ARRIVED_SLACK_MS = 5000; // 폰과 Mac 시계의 작은 차이
const LATE_MS = 3000; // 끊긴 뒤 이만큼 지나 읽은 것만 믿어요(끊기기 전에 떠난 지시가 Mac 에 막 닿는 중일 수 있음)
const CHECK_AT = [0, 4e3, 10e3, 25e3]; // 답을 놓친 뒤 Mac 에 묻는 때
const HAND_OVER_MS = 60e3; // 이때까지 알 수 없으면 사람에게 맡겨요
// 번호를 모르는 옛 Mac(1.0.97)의 기록: 내 말이 at 에 보낸 그 글인지 글과 파일 이름으로 봄. cut: 길어서 앞부분만 온 줄 · files: 붙여 보낸 파일의 이름들(글만 같은 다른 말과 헷갈리지 않게, 글이 없으면 이름까지 같아야)
const arrived = (e, text, at, files, skew = 0) => e.type === 'me' && !e.local && (text
  ? !!e.text && (e.cut ? text.startsWith(e.text) : e.text === text) && (!files?.length || !!e.files?.length)
  : !!e.files?.length && sameMine(e, { text, files })) && Date.parse(e.at) + skew >= at - ARRIVED_SLACK_MS; // skew: 폰 시계 − Mac 시계
// 기록의 내 말이 그 지시(tag)인지. 번호가 적힌 줄은 번호로만, byId(번호를 적는 Mac)면 번호 없는 줄은 아님. 옛 Mac 의 줄은 이미 다른 지시와 짝지은 것(e.tag)을 빼요
const isAsk = (e, tag, byId, was) => (e.askId || (!e.local && e.tag) || byId ? (e.askId || (!e.local && e.tag)) === tag : was(e));
// 적어 둔 지시로 만드는 실패 줄(aiFeed.js send 의 줄과 같은 모양)
const rowOf = (tag, x, more) => ({ id: `local-${tag}`, type: 'me', text: x.body, local: true, at: new Date(x.at).toISOString(), tag, failed: true, failedCode: '', ...(x.names?.length ? { files: x.names } : {}), ...(x.not ? { not: x.not } : {}), ...more });
const named = (items) => items.map((f) => ({ name: f.name, image: !!f.image }));
/** 새 작업 시트가 보내던 Mac(sid)이 아닌 다른 Mac 을 보게 됐는지. 꺼졌거나 끊겼을 뿐이면 아니에요. */
export const otherMac = (remote, sid) => (remote.mac?.sid || remote.picked || sid) !== sid;
// 지금 보는 Mac 을 사람이 직접 골랐는지(저절로 정해졌거나 알림이 잠깐 바꾼 것이 아님). 작업 화면의 다리(TaskRemote)는 만든 Mac 과 직접 고른 Mac 을 나눠 알려 줘요
const byHand = (remote) => remote?.byHand ?? (!!remote?.picked && !remote.lent && remote.picked === remote.mac?.sid);
const pictureUrl = (blob) => { try { return URL.createObjectURL(blob); } catch { return ''; } }; // 미리보기 없이도 그대로 씀

export class AiDraft {
  // text·image(옛 Mac 에 보낼 그림 한 장)·files(첨부 타일, 둘 다 keptFile.js 의 모양에 미리보기 주소 url)·sending(보내는 중, 화면을 나갔다 와도 다시 누를 수 없게)·filing(파일 보내는 진행)
  // start: 새 작업 시트에서 고른 것 { sid, ai, folder, picks, modes … }(HomeAi.jsx openStart) · note: 작업 공간 [지시 더하기]에 적던 글 { of: 어느 할 일, text, title: 그 이름 }
  state = empty();
  attach = { links: new Map(), memo: null }; // 실패 줄과 이어 둔 내용·Mac 이 받아 둔 첨부 번호(aiFeed.js ScopeFeed.attach 와 같은 모양)
  failed = Object.freeze([]); // 보내지 못한 내 말(기록 줄 모양). 화면을 나갔다 와도 [다시 보내기]·[삭제]할 수 있어요. back: 갔는지 아직 모름(↻ 를 막음) · lost: 파일이 다 있지 않음(남기지 않던 옛 판의 줄, 남기는 중에 꺼진 줄)
  task = null; // 새 작업 시트가 만들어 둔 작업 { sid, key, settings, asked: 첫 요청으로 보내 본 글, tag·items: 그 번호와 파일들 }(메모리에만, startedTask)
  first = null; // 첫 요청이 아직 Mac 에 닿지 않은 작업 { ai, cwd, mac, at }(기기에도 남김, unsentTasks)
  open = false; // 이 글이 [작업으로 맡기기] 시트에 열려 있는지(Ask.jsx): 열려 있는 동안 새 작업 시트로 옮기지 않아요
  onFirst = null;
  #sent = new Map(); // 보냈지만 Mac 의 답을 받지 못한 지시: 번호(tag, Mac 에는 askId 로 가고 다시 보내도 그대로) → { text 쓴 글, body 보낸 글, at, names: 함께 보낸 파일들의 이름, items: 그 파일들, not: 이 지시가 아닌 것으로 밝혀진 같은 말의 번호(옛 Mac), mac 보낸 Mac, by 그 Mac 이 다시 로그인해도 알아볼 것(bridge/remote.js traceMac), num 그 Mac 이 번호를 아는지(모르거나 몰랐으면 업데이트된 뒤에도 글로 견줌), was 앞서 보냈다가 답을 놓친 것 { mac, lostAt }(받았을지 모름), notes 변경 의견의 번호들, lostAt 답을 놓친 때(거절된 것은 없음), got Mac 의 기록에서 이 번호를 봄(그 기록이 화면에서 바뀌어도 간 것), skew 보낼 때의 시계 차이, looked 그 Mac 의 기록을 봤음(checkFar) · asked 그 Mac 의 기록을 청해 봄(읽지 못했어도), free 다시 보내도 됨(거절됨·가지 않은 것을 확인함·끝내 알 수 없음) }
  #passed = []; // 번호를 모르는 옛 Mac 이 받았는데 그 줄을 보기 전에 화면에서 뺀 지시들 { tag, mac, body, at, names, skew, not }(메모리에만): 그 줄이 같은 글의 다른 지시 것으로 보이지 않게(#claim)
  #before = null; // 막 뺀 지시 { tag, x, old }: 바로 이어 같은 번호로 다시 보내면(asking) 처음 보낸 것을 이어 가요
  #remote = null; // 보고 있는 기록의 Mac 들(follow)
  #waits = new Map(); // 번호 → 의견이 갔는지 알게 되면 부를 함수(sendNotes)
  #lent = null; // 새 작업 시트의 것 가운데 작업에 넘겨 보내는 중인 { text, items }: 기기에는 작업 쪽에만 남겨요
  #skew = 0; // 폰 시계 − Mac 시계
  #from = ''; // 보고 있는 기록의 Mac(follow)
  #known = new Set(); // 본 적 있는 내 말의 번호: 다른 Mac 을 보는 사이 화면에서 빠졌어도, 그 뒤 보낸 같은 글의 줄로 잘못 보지 않게
  #old = new Map(); // 표 → 보내기 전부터 기록에 있던 내 말의 번호(앞서 간 같은 말을 이 지시로 잘못 보지 않게)
  #log = []; // 마지막으로 본 기록
  #held = new Map(); // 지시 번호 → 그 지시로 보낸 파일들(hold)
  #asked = null; // Mac 이 받았다고 한 지시의 번호들(번호를 모르는 옛 Mac 이면 null)
  #subs = new Set();
  missed = []; // 돌려놓은 줄에서 빠진 파일의 이름(아직 알리지 않음)
  still = () => {}; // 이 글을 쓴 로그인인지(aiDraft 가 넣음). 아니면 'cancelled' 로 멈춰요(보낸 줄은 앞 계정에 남음)

  constructor(scopeKey = '') { this.scopeKey = scopeKey; }

  snapshot = () => this.state;
  failedSnapshot = () => this.failed;
  subscribe = (fn) => { this.#subs.add(fn); return () => this.#subs.delete(fn); };
  #emit() { for (const fn of [...this.#subs]) fn(); if (this.first) this.onFirst?.(); }

  /** 값 하나 바꾸기(useState 의 setter 처럼 값이나 함수). 뺀 그림·파일의 미리보기 주소는 풀어요. */
  set(key, value) {
    const now = this.state[key];
    const next = typeof value === 'function' ? value(now) : value;
    if (Object.is(now, next)) return;
    if (key === 'text' && next) this.#lent = null;
    if (key === 'image' && now?.url !== next?.url) release(now);
    if (key === 'files') { const left = new Set(next); for (const f of now) if (!left.has(f)) release(f); }
    this.state = { ...this.state, [key]: next };
    if (['text', 'image', 'files', 'note', 'start'].includes(key)) this.#save(['image', 'files', 'start'].includes(key) || (key === 'text' && !next)); // 비운 글은 바로(보낸 글이 줄과 입력칸 두 곳에 돌아오지 않게) · 고른 것도 바로(되돌린 승인 방식이 껐다 켠 뒤 돌아오지 않게)
    this.#emit();
  }
  /** 쓰던 것을 기다리지 않고 지금 기기에 적어요 */
  keepNow() { this.#save(true); }
  #save(now) { this.#touch?.(!this.#text() && !this.state.note && !this.#sent.size && !this.#mine().length, now); }
  #text() { return this.#lent?.text === this.state.text ? '' : this.state.text; } // 기기에 남길 글
  /** 시트의 것({ text, items })을 작업에 넘겨 보내는 동안 기기에는 작업 쪽에만 둬요: 그사이 앱이 꺼져도 한 곳에만 돌아와요. null: 다시 시트의 것 */
  lend(what) { this.#lent = what; this.#save(true); }
  /** 입력칸의 것으로 기기에 남긴 파일. 보내는 중인 지시의 파일(진행을 보이려고 칸에 남아 있음)은 그 지시의 것이에요. 작업에 넘긴 것도 빼요(껐다 켰을 때 두 곳에 나타나지 않게). */
  #mine() {
    const going = new Set([...[...this.#sent.values()].flatMap((x) => x.items || []), ...(this.#lent?.items || [])].map((f) => f.key));
    return [...this.state.files, ...(this.state.image ? [this.state.image] : [])].filter((f) => (f.kept || f.onMac) && !going.has(f.key));
  }

  /** 붙인 파일을 기기에 남겨요. 남길 자리가 없으면 까닭이 든 오류를 던져요(bridge/fileKeep.js). */
  async keep(f) {
    if (f.kept) return;
    await keepFile(this.store, f);
    if (!f.kept) return;
    if ([...this.state.files, this.state.image, ...[...this.#sent.values()].flatMap((x) => x.items || [])].includes(f)) this.#save(true); else this.forget([f]); // 남기는 사이에 뺐어요
  }
  /** 찍은 위치가 남은 것들(keep 이 던진 ask)을 그대로 붙일지 한 번에 물어요. → 그대로 붙이겠다고 한 것들의 지문 */
  askPlaces(ids) { return this.store.askPlaces(ids, { attaching: true }); }
  /** 껐다 켠 뒤 돌아온 파일의 내용. 읽지 못하면 false */
  read(f) { return readFile(this.store, f); }
  /** 껐다 켠 뒤 돌아온 입력칸 파일의 내용을 읽어 미리보기를 보여요(그 입력칸을 열 때). 읽을 수 없는 것은 빼고 까닭을 알려요(tell). */
  async load(tell = this.tell) {
    this.tell = tell;
    if (tell && this.missed.length) tell(unreadable(this.missed.splice(0).join(', ')).message);
    if (this.loading) return;
    this.loading = true;
    try {
      const later = new Set(); // 지금은 읽지 못한 것
      for (;;) {
        const f = [...this.state.files, this.state.image].find((x) => x && !x.blob && !x.onMac && !later.has(x.key));
        if (!f) break;
        const next = { ...f };
        if (await this.read(next)) next.url = next.image ? pictureUrl(next.preview) : '';
        else if (stillKept(this.store, f)) { later.add(f.key); continue; } else next.gone = true;
        const swap = (x) => (x?.key !== f.key ? x : next.gone ? null : next);
        if (![...this.state.files, this.state.image].some((x) => x?.key === f.key)) release(next); // 읽는 사이에 뺐어요
        this.set('files', (cur) => (cur.some((x) => x.key === f.key) ? cur.map(swap).filter(Boolean) : cur));
        this.set('image', swap);
        if (!next.gone) continue;
        if (!writingIn(this.state)) this.set('start', plainStart); // 쓰던 것이 다 빠졌으면 승인 방식도 이어 쓰지 않아요
        this.tell?.(unreadable(f.name).message);
      }
    } finally { this.loading = false; }
  }
  /** 보내기 전에: 아직 남기지 않은 것은 남기고, 껐다 켠 뒤 돌아온 것은 내용을 채워요. 하나라도 읽을 수 없으면 그 이름이 든 오류를 던져요(빠진 채 보내지 않음). → 보낼 것(위치가 남아 붙이지 않겠다고 한 것은 입력칸에서도 빠져요) */
  async ready(items) {
    const no = await askTogether(items, async (f) => {
      if (f.onMac) return;
      if (!(await this.read(f))) throw unreadable(f.name);
      await this.keep(f);
      if (f.one) f.bytes = await readBlob(f.blob);
    }, (ids) => this.askPlaces(ids));
    this.still(); // 여기까지 기다리는 사이 계정을 바꿨으면 보내지 않아요
    if (!no.length) return items;
    this.set('files', (cur) => cur.filter((f) => !no.includes(f)));
    this.set('image', (now) => (no.includes(now) ? null : now));
    return items.filter((f) => !no.includes(f));
  }
  /** Mac 이 받은 지시의 파일. 줄에 서 있는 동안 취소하면 그대로 돌려놓게 내용을 메모리에 들고 있어요(기기에 남긴 것은 바로 지움, 줄이 비면 letGo, 오래된 것부터 HOLD_MAX 안에서). */
  hold(tag, files) {
    if (files.length) this.#held.set(tag, files);
    const size = () => [...this.#held.values()].flat().reduce((n, f) => n + f.size, 0);
    while (this.#held.size && size() > HOLD_MAX) this.#held.delete(this.#held.keys().next().value);
  }
  letGo() { this.#held.clear(); }
  /** 취소한 지시의 파일을 입력칸에 붙여 둔 것 앞에 붙여요. 이 폰이 보낸 것이면 그 내용으로, 아니면(Mac 에서 붙였거나 그사이 앱을 껐다 켬) Mac 이 돌려준 번호(files)로. 붙일 수 있는 수(max)까지 → { added: 붙인 것들, left: 자리가 없어 못 붙인 수 } */
  giveBack(tag, files, max) {
    const mine = this.#held.get(tag);
    this.#held.delete(tag);
    const back = mine
      ? mine.map(({ kept: _k, ...f }) => ({ ...f, key: f.onMac ? f.key : crypto.randomUUID(), url: f.preview ? pictureUrl(f.preview) : '' }))
      : files.map(({ id, name, size, image }) => ({ key: macKey(id), onMac: id, name, size, mime: '', image: !!image, blob: null, preview: null, url: '' }));
    this.set('files', (cur) => [...back.slice(0, Math.max(0, max - cur.length)), ...cur]);
    const added = this.state.files.filter((f) => back.includes(f));
    const spare = files.map((f) => f.id).filter((id) => !added.some((f) => f.onMac === id)); // 폰에 내용이 있거나 다 붙이지 못한 것: Mac 의 사본은 필요 없어요
    if (spare.length) this.store?.dropOnMac(spare);
    return { added, left: back.length - added.length };
  }
  /** 다 보낸 파일은 기기에서 바로 지워요. */
  forget(files) { this.store?.files?.drop(files.filter((f) => f.kept).map((f) => f.key)); }

  /**
   * 지시를 보내기 시작해요: Mac 이 받았다고 답하거나(answered) 실패 줄을 지울 때까지 적어 둬요. 돌려주는 값은 이 지시의 번호(tag)예요.
   * 다시 보낼 때는 처음 번호를 넘겨요: 처음 보낸 때를 이어 가고(늦게 보인 기록을 알아보게), 보냈던 Mac 이 켜져 있으면 지금 보는 Mac(mac)이 아니라 그 Mac 으로 가요(macOf).
   */
  asking({ body, typed, list, img, tag = crypto.randomUUID(), mac = '', notes = null }) {
    const items = itemsOf({ list, img });
    const { x: was, old } = this.#before?.tag === tag ? this.#before : {};
    this.#before = null;
    const lost = was && (was.lostAt === undefined ? was.was : { mac: was.mac, lostAt: was.lostAt, ...(was.by ? { by: was.by } : {}) });
    const home = this.#home(was); // 보냈던 Mac 으로 다시 가면 그 Mac 이 번호를 아는지는 보낼 때 본 것(지금 보는 Mac 은 다른 Mac 일 수 있음)
    const by = this.#remote?.traceMac?.(home || mac);
    this.#sent.set(tag, {
      text: typed, body, at: was?.at ?? Date.now(), num: (!was || !!was.num) && (!!home || !!this.#asked), ...(items.length ? { names: named(items), items } : {}),
      ...(mac ? { mac: home || mac } : {}), ...(by ? { by } : {}), ...(notes ? { notes } : {}), ...(was?.not ? { not: was.not } : {}), ...(lost ? { was: lost } : {}), ...((was?.skew ?? this.#skew) ? { skew: was?.skew ?? this.#skew } : {}),
    });
    this.#old.set(tag, old || new Set(this.#known));
    this.#save(true);
    return tag;
  }
  /** 다시 보낼 지시(x)를 보냈던, 지금 켜져 있는 Mac. 없으면 ''. 거절된 것은 가지 않은 것이라 사람이 직접 고른 Mac 이 있으면 그 Mac 으로 */
  #home(x) {
    const sids = x ? [x.lostAt === undefined && byHand(this.#remote) ? '' : x.mac, x.was?.mac] : [];
    return sids.find((sid) => sid && this.#remote?.macs?.some((m) => m.sid === sid && m.online)) || '';
  }
  /** 이 지시가 가는 Mac */
  macOf = (tag) => this.#sent.get(tag)?.mac || '';
  /** Mac 이 받지 않았어요: 다시 보내도 돼요. 앞서 다른 Mac 이 받았을지 모르면 그 Mac 을 다시 기억해요 */
  #refused(x) { Object.assign(x, { free: true }, x.was); delete x.was; }
  answered(tag) {
    const { items: _files, ...x } = this.#sent.get(tag) || {};
    if (!this.#sent.delete(tag)) return;
    this.#before = { tag, x, old: this.#old.get(tag) };
    this.#old.delete(tag);
    this.#save(true);
  }
  /** Mac 이 이 지시를 받았어요 */
  received(tag) { this.#got(); this.answered(tag); }
  #got() { // 이 작업은 이제 Mac 의 목록에 있어요
    if (!this.first) return;
    this.first = null;
    this.#save(true);
    this.onFirst?.();
  }
  listed() { this.#got(); }
  /** 작업 목록에 폰이 그릴 줄(unsentTasks). checking: 갔는지 확인하는 중(아직 실패가 아니에요). 없으면 null */
  unsentRow() {
    const { text, files, image } = this.state;
    if (!this.first || !(this.failed.length || text || files.length || image)) return null;
    const { ai, cwd, mac, at } = this.first;
    const name = [...this.failed.map((e) => e.text), text, ...this.failed.map((e) => e.files?.[0]?.name), files[0]?.name, image?.name].find((x) => x?.trim()) || '';
    return { key: this.scopeKey.slice('solo:'.length), ai, cwd, mac, at, name: name.replace(/\s+/g, ' ').trim().slice(0, 40), unsent: true, ...(this.failed.length && this.failed.every((e) => e.back) ? { checking: true } : { failed: true }) };
  }
  #like(e, x, skew = this.#skew) { return arrived(e, x.body, x.at, x.names || (x.files ? [{}] : null), skew); } // files: 이름을 적지 않던 옛 줄
  /** 옛 Mac: 같은 말이 다른 지시의 것으로 밝혀지면(그 줄이 진짜 줄로 바뀜) 적어 둬요. 앱을 껐다 켠 뒤 이 지시가 간 것으로 잘못 보고 지우지 않게 */
  #others() {
    let more = false;
    for (const [tag, x] of this.#sent) {
      const not = this.#log.filter((e) => !e.local && !e.askId && e.tag && e.tag !== tag && !x.not?.includes(e.id) && this.#like(e, x)).map((e) => e.id);
      if (!not.length) continue;
      this.#notMine(tag, not);
      more = true;
    }
    if (more) this.#save(true);
  }
  /** 기록의 이 줄들(ids)은 이 지시(tag)의 것이 아니에요. 그 줄 때문에 못 보낸 줄이 감춰지지도 않게 줄에도 적어요(withFailed) */
  #notMine(tag, ids) {
    const x = this.#sent.get(tag);
    x.not = [...(x.not || []), ...ids].slice(-20);
    if (this.failed.some((e) => e.tag === tag)) this.#setFailed(this.failed.map((e) => (e.tag === tag ? { ...e, not: x.not } : e)));
  }
  /** 적어 둔 지시를 Mac 이 받았는지 */
  #went(tag) {
    const x = this.#sent.get(tag);
    return !!x && (!!x.got || !!this.#asked?.includes(tag) || !!this.#seen(tag));
  }
  // 보고 있는 기록의 Mac 으로 보낸 지시인지: 글로 견줄 때 다른 Mac 의 같은 글을 제 것으로 보지 않게. 다시 로그인해 번호가 바뀐 Mac 은 sameMac 이 알아봐요
  #sentHere(x) {
    const [from, remote, to] = [this.#from, this.#remote, [x, x.was].filter((y) => y?.mac)];
    if (!x.mac || !from || to.some((y) => y.mac === from || remote?.sameMac?.(y.mac, y.by) === from)) return true;
    return to.every((y) => !y.by && !remote?.seenMacs?.has(y.mac)); // 적어 둔 것이 없던 옛 판의 지시는 글만 봐요
  }
  /** 보고 있는 기록에서 그 지시의 줄 */
  #seen(tag) {
    const x = this.#sent.get(tag);
    return this.#log.find((e) => isAsk(e, tag, !!this.#asked && x.num, () => this.#sentHere(x) && !this.#old.get(tag)?.has(e.id) && !x.not?.includes(e.id) && this.#like(e, x)));
  }
  /** 기록의 줄(e)이 이 지시(tag)의 것이에요: 같은 글을 여러 번 보냈어도 줄 하나는 지시 하나의 것이라, 다른 지시에는 아니라고 적어요(번호를 아는 Mac 으로 보낸 것도 옛 Mac 의 기록과는 글로 견줘요) */
  #took(tag, e) {
    if (!e || e.askId) return;
    for (const [other, y] of this.#sent) if (other !== tag && !y.not?.includes(e.id) && this.#like(e, y, y.skew || 0)) this.#notMine(other, [e.id]);
    for (const y of this.#passed) if (y.tag !== tag) y.not = [...y.not, e.id].slice(-20);
  }
  /** 그 Mac 의 기록(log)에서, 받은 것을 이미 아는 지시들(#passed)의 줄부터 짝지어요. 글로 견주기 전에 늘 먼저 불러요 */
  #claim(mac, log) {
    for (const x of this.#passed.filter((y) => y.mac === mac)) {
      const e = log.find((l) => !l.askId && !l.tag && !x.not.includes(l.id) && this.#like(l, x, x.skew));
      if (!e) continue;
      this.#passed = this.#passed.filter((y) => y !== x);
      this.#took(x.tag, e);
    }
  }
  /** 지금 보지 않는 Mac(mac)의 소식: 화면에 넣지 않고, 그 Mac 으로 보낸 지시가 간 것만 적어요. asked: 그 Mac 이 받은 번호들 · log: 그 Mac 의 기록 줄들 */
  #heard(feed, mac, { asked, log }) {
    try { this.still(); } catch { return; } // 그사이 로그인이 바뀜
    const rows = (log || []).filter((e) => e?.type === 'me');
    this.#claim(mac, rows);
    const went = [];
    const going = ([, x]) => (x.lostAt === undefined && !x.free ? 0 : 1); // 같은 글이 여럿이면 방금 보내는 중인 것부터: 막 온 줄은 그것의 것이에요
    for (const [tag, x] of [...this.#sent].sort((a, b) => going(a) - going(b))) {
      if (x.got) continue;
      const e = rows.find((l) => isAsk(l, tag, x.num, () => (x.mac === mac || x.was?.mac === mac) && !this.#old.get(tag)?.has(l.id) && !x.not?.includes(l.id) && this.#like(l, x, x.skew || 0)));
      if (!e && !asked?.includes?.(tag)) continue;
      x.got = true;
      this.#took(tag, e);
      went.push(tag);
    }
    if (!went.length) return;
    this.#got();
    this.#save(true);
    for (const tag of went) feed.left?.(tag, mac);
    for (const id of this.#settle(feed)) feed.drop(id);
  }
  /** Mac 이 받은 것을 본 지시를 적어 둬요: 답이 오기 전에 다른 Mac 을 골라 기록과 번호가 그 Mac 것으로 바뀌어도 갔다고 알게 */
  #see() {
    if (!this.#sent.size) return;
    for (const id of [...(this.#asked || []), ...this.#log.map((e) => (e.type === 'me' && !e.local ? e.askId || e.tag : ''))]) { const x = id && this.#sent.get(id); if (x) x.got = true; }
  }
  /**
   * 지금 보는 Mac 이 아닌 켜져 있는 Mac 이 받았을지 모르는 지시들(tags, 없으면 확인할 것 모두)을 그 Mac 의 기록과 견줘요. ↻ 가 그 Mac 으로 가서 두 번 일하거나, 간 것이 못 보낸 것으로 남지 않게.
   * 번호를 아는 Mac 은 한 번만 봐요(looked, 다시 가도 Mac 이 막음). 모르는 옛 Mac 은 글로 견주고, 못 찾거나 읽지 못하면 그대로 두어요(1분 뒤 사람에게 맡김).
   * 기다리는 사이 로그인이 바뀌면 'cancelled' 로 멈춰요. → 받은 것을 찾았거나 다 봤는지
   */
  async #checkFar(feed, tags = null) {
    const far = new Map(); // Mac → 번호들
    for (const [tag, x] of this.#sent) {
      const to = !x.got && !x.looked && (tags ? tags.includes(tag) && !x.num && x.was && x.mac : x.lostAt !== undefined && !x.free && this.#home(x));
      if (to && to !== feed.remote.mac?.sid) far.set(to, [...(far.get(to) || []), tag]);
    }
    let found = false;
    await Promise.all([...far].map(async ([to, list]) => {
      const log = await feed.logOf(to);
      this.still();
      this.#claim(to, log || []);
      for (const tag of list) {
        const x = this.#sent.get(tag);
        if (x) x.asked = true;
        if (x?.num) x.looked = found = true;
        const e = x && log?.find((e) => isAsk(e, tag, x.num, () => !this.#old.get(tag)?.has(e.id) && !x.not?.includes(e.id) && this.#like(e, x, x.skew || 0)));
        if (!e) continue;
        x.got = found = true;
        this.#took(tag, e);
      }
    }));
    return found;
  }
  /** 답을 놓친 것을 묻는 때마다(watchUnsure): 다른 Mac 의 기록도 견줘 정리해요 */
  async checkFar(feed) {
    try { if (await this.#checkFar(feed)) this.#save(true); } catch { return; } // 그사이 로그인이 바뀜
    for (const id of this.#settle(feed)) feed.drop(id);
  }

  /**
   * 보내지 못했어요. 돌려주는 값은 그 글이 있는 곳이에요(그림·파일도 같은 곳에 둬요, AiParts.jsx run).
   * 'row' 말풍선 줄(↻ | ✕)에만 · 'wait' 그 줄에 있고 갔는지 확인하는 중(아직 실패가 아니에요) · 'composer' 거절됐는데 줄이 없어 빈 입력칸에 되돌림(그사이 새로 쓴 글이 있으면 건드리지 않고 줄을 만들어요) · 'sent' Mac 기록에 이미 있음(답만 받지 못함)
   * why: { failed 줄에 보일 까닭, failedCode, file 올리다 끊긴 파일 }. 답만 놓쳤으면 줄이 없어도 번호를 지닌 줄을 만들어요: 입력칸에 돌려놓으면 새 번호로 가서 Mac 이 두 번 일해요.
   */
  bounced(tag, { file, ...why } = {}) {
    const row = this.failed.find((e) => e.tag === tag);
    if (row) return row.back ? 'wait' : 'row';
    const x = this.#sent.get(tag);
    if (!x) return 'sent'; // 그사이 로그아웃했거나 지운 작업
    if (this.#went(tag)) { this.#took(tag, this.#seen(tag)); this.received(tag); return 'sent'; }
    if (answerLost({ code: why.failedCode, file })) {
      Object.assign(x, { lostAt: Date.now(), free: false, asked: false });
      this.#save(true);
      this.#setFailed([...this.failed, rowOf(tag, x, { ...why, back: true })]);
      return 'wait';
    }
    if (this.state.text) { this.#refused(x); this.#save(true); this.#setFailed([...this.failed, rowOf(tag, x, why)]); return 'row'; }
    this.set('text', x.text);
    // 줄의 ↻ 로 보낸 것은 파일 타일이 칸에 없어요. 처음 보낸 것은 칸에 남아 있어 두 번 넣지 않아요(그림 한 장은 화면이 되돌림)
    const gone = (x.items || []).filter((f) => !f.one && !this.state.files.some((y) => y.key === f.key)).map((f) => ({ ...f, url: f.preview ? pictureUrl(f.preview) : '' }));
    if (gone.length) this.set('files', (cur) => [...gone, ...cur]); // 적어 둔 지시를 지우기 전에: 기기에 남긴 파일이 주인 없이 지워지지 않게
    this.answered(tag); // 이제 쓰던 글이에요(껐다 켤 때 두 번 넣지 않게)
    return 'composer';
  }

  /** 의견을 보내는 중이거나 갔는지 확인하는 중인지 */
  checking = () => [...this.#sent.values()].some((x) => x.notes && !x.free);
  /** 답을 놓쳐 갔는지 확인해야 하는 것들 가운데 가장 늦게 놓친 때. 없으면 -1 */
  lastLost() { return Math.max(-1, ...[...this.#sent.values()].filter((x) => x.lostAt !== undefined && !x.free).map((x) => x.lostAt)); }
  unsure = () => this.lastLost() >= 0;
  /** 확인할 것 가운데 번호로는 알 수 없는 것이 있는지(기록까지 읽어야 해요) */
  byText = () => [...this.#sent.values()].some((x) => x.lostAt !== undefined && !x.free && !x.num);
  #noted(tag) {
    const x = this.#sent.get(tag);
    if (!x?.notes) return;
    const ids = new Set(x.notes); // 번호는 겹치지 않아, 보내는 사이에 단 의견이나 다른 계정의 의견은 그대로예요
    setReviewComments(this.scopeKey, reviewComments(this.scopeKey).filter((c) => !ids.has(c.id)));
    this.received(tag);
    this.#told(tag, true);
  }
  /** 답을 놓친 의견을 사람이 모두 지웠으면(list: 지금 있는 의견) 적어 둔 글도 지우고 더 확인하지 않아요. */
  pruneNotes(list) {
    const have = new Set(list.map((c) => c.id));
    for (const [tag, x] of [...this.#sent]) if (x.notes && x.lostAt !== undefined && !x.notes.some((id) => have.has(id))) { this.answered(tag); this.#told(tag, null); }
  }
  #told(tag, went) {
    const tell = this.#waits.get(tag);
    this.#waits.delete(tag);
    this.#emit();
    tell?.(went);
  }

  /**
   * 변경 의견을 보내요(send(tag)). c: { body, notes: 의견 번호들, mac }. 간 의견은 여기서 지워요.
   * 거절되면 던지고, 답만 받지 못했으면 Mac 기록과 견줄 때까지 기다려요. 돌려주는 값은 갔는지예요(false: 가지 않았거나 끝내 알 수 없음, 의견은 그대로 · null: 그사이 사람이 의견을 지움).
   */
  async sendNotes({ body, notes, mac }, send) {
    let same; // 앞서 가지 않은 것으로 확인한 보내기: 같은 의견이면 그 번호로(늦게라도 Mac 이 받았으면 두 번 일하지 않게)
    for (const [t, x] of this.#sent) if (x.notes && x.body !== body) this.answered(t); else if (x.notes) same = t;
    if (same) this.answered(same);
    const tag = this.asking({ body, typed: body, mac, notes, tag: same });
    this.#emit();
    try { await send(tag); } catch (e) {
      const x = this.#sent.get(tag);
      if (!x) return true; // 그사이 로그아웃함
      if (!this.#went(tag)) {
        if (!answerLost(e)) {
          if (x.was) { this.#refused(x); this.#save(true); } else this.answered(tag);
          this.#emit();
          throw e;
        }
        Object.assign(x, { lostAt: Date.now(), asked: false });
        this.#save(true);
        this.#emit();
        return new Promise((tell) => { this.#waits.set(tag, tell); });
      }
    }
    this.#noted(tag);
    return true;
  }

  /** 새 작업 시트의 요청(body)을 보낼, 앞서 만들어 둔 작업. 이미 보내 본 작업은 같은 글일 때만: 고친 글은 새 작업이에요. */
  startedTask(sid, settings, body) {
    const t = this.task;
    return t && t.sid === sid && t.settings === settings && (t.asked === undefined || t.asked === body) ? t : null;
  }

  /**
   * 새 작업 시트에서 막 만든 작업에 첫 요청을 보내요(send(tag)). c: { body, typed, list, img, mac }(AiParts.jsx run 과 같은 모양).
   * 보내지 못하면 글과 파일을 이 작업의 실패 줄(↻ | ✕)로 남겨요: 이름 없는 빈 작업이 남거나, 답만 늦은 요청을 시트에서 한 번 더 보내지 않게.
   * 보내지 않기로 했거나(동의·위치 묻기) stay(e)(로그아웃, 보내기 전에 다른 Mac 을 고름)면 줄을 만들지 않고 던져 모두 시트에 남아요. why(e): 줄에 보일 까닭
   * first: { ai, cwd, mac }. Mac 이 받을 때까지 이 작업을 폰의 목록에 보여요(unsentTasks).
   * from: 글이 있던 시트의 AiDraft. 보내는 동안 앱이 꺼지면 글과 파일은 이 작업의 줄로만 돌아와요. 시트에서 같은 것을 다시 누르면 같은 번호로 가요(Mac 이 두 번 일하지 않게).
   */
  async firstAsk(c, send, { stay, why, from = null, first = null }) {
    const [t, items] = [from?.task, itemsOf(c)];
    const same = t?.asked === c.body && t.items?.length === items.length && items.every((f, i) => f.key === t.items[i].key);
    this.first = first && { ...first, at: new Date().toISOString() };
    const tag = this.asking({ ...c, tag: same ? t.tag : undefined });
    if (t) Object.assign(t, { asked: c.body, tag, items });
    from?.lend({ text: c.typed, items });
    try { await send(tag); } catch (e) {
      const x = this.#sent.get(tag);
      const no = e?.code === 'consent_declined' || e?.code === 'cancelled';
      if (no && t && !same) Object.assign(t, { asked: undefined, tag: undefined, items: undefined }); // 아무것도 보내지 않은 작업: 고친 글도 여기서 시작
      if (!x || no || stay(e)) { from?.lend(null); this.first = null; this.answered(tag); throw e; }
      if (answerLost(e)) x.lostAt = Date.now(); else this.#refused(x);
      this.#save(true);
      this.attach.links.set(tag, { ...c, tag });
      this.#setFailed([...this.failed, rowOf(tag, x, { failed: why(e), failedCode: e?.code || '', back: answerLost(e) })]);
      return false;
    }
    this.received(tag);
    return true;
  }

  /** 파일이 없는 옛 줄과 파일을 다 남기기 전에 꺼진 줄(e): 쓴 글과 남은 파일을 입력칸에 돌려놓고(쓰던 글이 있으면 그 뒤에) 줄을 없애요. 빠진 파일은 이름을 한 번 알려요. */
  takeBack(e) {
    const { text = '', items = [], names = [] } = this.#sent.get(e.tag) || {};
    const mine = this.state.text;
    if (text && mine.trim() !== text.trim()) this.set('text', mine.trim() ? `${mine.trimEnd()}\n\n${text}` : text);
    const left = items.map((f) => f.name);
    for (const { name } of names) { const i = left.indexOf(name); if (i < 0) this.missed.push(name); else left.splice(i, 1); }
    if (items.length) this.set('files', (cur) => [...cur, ...items]);
    this.drop(e.id);
    void this.load();
  }

  #touch = null;
  /** 앱을 껐다 켜도 남게 기기 보관(bridge/draftStore.js)에 이어요. 남아 있던 글이 있으면 되살려요. */
  keepIn(store, scope) {
    if (!store) return;
    this.store = store;
    const kept = store.attach(scope, {
      files: () => [...this.state.files, this.state.image].filter(Boolean).map((f) => f.key), // 아직 기기에 남기는 중인 것도(#mine 은 다 남긴 것만)
      read: () => {
        const { note, start } = this.state;
        const text = this.#text();
        const files = keptList(this.#mine());
        const asks = [...this.#sent].map(([tag, { items, ...x }]) => ({ ...x, tag, ...(items ? { kept: keptList(items) } : {}) }));
        return text || note || asks.length || files.length ? { text, note, ...(this.first ? { first: this.first } : {}), ...(start ? { start } : {}), ...(files.length ? { kept: files } : {}), ...(asks.length ? { asks } : {}) } : null;
      },
      clear: () => { this.dispose(); this.#emit(); },
    });
    if (kept) {
      this.first = kept.first || null;
      const back = (list) => { const all = keptFiles(store, list).map((f) => ({ ...f, url: '' })); return { files: all.filter((f) => !f.one), image: all.find((f) => f.one) || null }; };
      this.state = { ...this.state, text: kept.text || '', note: kept.note || null, start: kept.start || null, ...back(kept.kept) };
      this.failed = Object.freeze((kept.asks || []).flatMap(({ kept: list, tag = crypto.randomUUID(), ...x }) => {
        if (x.not) this.#old.set(tag, new Set(x.not));
        const { files, image } = back(list);
        const items = [...files, ...(image ? [image] : [])];
        const lost = items.length < (x.names?.length || (x.files ? 1 : 0));
        const free = !!x.free && !lost; // 거절됐거나 이미 맡긴 것은 껐다 켜도 바로 다시 보낼 수 있어요
        this.#sent.set(tag, { ...x, ...(items.length ? { items } : {}), ...(free ? {} : { lostAt: 0 }), free, looked: false, asked: false });
        if (x.notes) return []; // 의견은 시트에 그대로 있어요
        this.attach.links.set(tag, { tag, body: x.body, typed: x.text, list: files, img: image });
        return rowOf(tag, this.#sent.get(tag), { back: !this.#sent.get(tag).free, ...(lost ? { lost } : {}) });
      }));
    }
    this.#touch = (none, now) => store.touch(scope, none, now);
  }

  /**
   * 다시 보내게 열어도 되는지. 보낸 Mac: 답을 놓친 뒤에 물었는데 받은 번호에 없음(번호를 몰랐던 지시는 기록까지 읽고).
   * 다른 Mac: 사람이 직접 고른 Mac 이면 바로(↻ 가 갈 Mac 이 켜져 있으면 그 Mac 의 기록과 견준 뒤에, checkFar). 저절로 바뀌었으면 보낸 Mac 이 받았을 수 있어 1분은 기다려요. 옛 Mac 도 놓친 지 1분이 넘었고 기록을 다 읽었으면 열어요(보냈던 다른 Mac 이 켜져 있으면 그 기록도 청해 본 뒤에. 껐다 켜면 1분은 이미 지나 있어요).
   */
  #missed(x, feed) {
    const { at, mac, full } = feed.read || {};
    if (at === undefined || !(this.#asked || full)) return false;
    if (x.mac && mac && x.mac !== mac) { if (byHand(feed.remote) && (x.looked || !this.#home(x))) return true; } else if (this.#asked && (x.num || full) && at >= x.lostAt + LATE_MS) return true;
    const home = this.#home(x);
    return !!full && at >= Math.max(x.lostAt, x.at) + HAND_OVER_MS && (!home || home === mac || !!x.asked);
  }
  /** 다시 보낼 수 있게 열어요. 파일이 빠진 줄은 입력칸에 돌려놔요. 없앤 줄의 번호들을 돌려줘요 */
  #open(tags) {
    if (!tags.length) return [];
    for (const tag of tags) this.#sent.get(tag).free = true;
    const lost = this.failed.filter((e) => e.lost && tags.includes(e.tag));
    for (const e of lost) this.takeBack(e);
    this.#save(true);
    this.#setFailed(this.failed.map((e) => (e.back && tags.includes(e.tag) ? { ...e, back: false } : e)));
    for (const tag of tags) this.#told(tag, false); // 의견: 늦게라도 간 것으로 밝혀지면 그때 지워요
    return lost.map((e) => e.id);
  }
  /** 끝내 갔는지 알 수 없음: when 까지 답을 놓친 것을 사람에게 맡겨요. */
  handOver(when = Infinity) { return this.#open([...this.#sent].filter(([, x]) => x.lostAt <= when && !x.free).map(([tag]) => tag)); }

  /** Mac 이 받은 줄과 의견은 지우고, 가지 않은 것은 다시 보낼 수 있게 열어요. 없앤 줄의 번호들을 돌려줘요. */
  #settle(feed) {
    const went = [];
    for (const { id, tag } of this.failed) if (this.#went(tag)) { this.#took(tag, this.#seen(tag)); this.drop(id); went.push(id); }
    for (const [tag, x] of [...this.#sent]) if (x.notes && x.lostAt !== undefined && this.#went(tag)) this.#noted(tag); // 보내는 중이면 답을 기다려요
    return [...went, ...this.#open([...this.#sent].filter(([, x]) => x.lostAt !== undefined && !x.free && this.#missed(x, feed)).map(([tag]) => tag))];
  }

  #setFailed(list) {
    this.failed = Object.freeze(list);
    this.#emit();
  }

  /** 이 범위의 기록(ScopeFeed)을 따라가며 보내지 못한 줄을 적어 둬요. 화면이 닫힌 뒤 늦게 실패한 요청도 여기 남아요. */
  follow(feed) {
    feed.attach = this.attach;
    feed.macOf = this.macOf;
    feed.gotFar = (tag) => this.#checkFar(feed, [tag]);
    feed.heard = (mac, news) => this.#heard(feed, mac, news);
    feed.passed = (e, mac) => {
      const x = this.#sent.get(e.tag);
      if (x ? x.num : feed.state.asked) return; // 번호를 적는 Mac 의 줄은 번호로 알아봐요
      this.#passed = [...this.#passed, { tag: e.tag, mac, body: e.text, at: x?.at ?? Date.parse(e.at), names: e.files, skew: x?.skew ?? this.#skew, not: x?.not || [] }].slice(-20);
    };
    this.#remote = feed.remote;
    let known = new Set(); // 이 기록에서 본 실패 줄의 번호
    return feed.subscribe((s) => {
      this.#log = s.entries;
      this.#from = feed.from;
      for (const e of s.entries) if (e.type === 'me' && !e.local) this.#known.add(e.id);
      this.#asked = s.asked || null;
      this.#skew = s.skew || 0;
      if (this.#asked?.length || s.entries.some((e) => e.type === 'me' && !e.local)) this.#got();
      if (this.#passed.length) this.#claim(feed.from, s.entries);
      this.#see();
      this.#others();
      const noted = s.entries.filter((e) => isFailed(e) && this.#sent.get(e.tag)?.notes); // 의견은 시트에 남으므로 대화에 같은 글의 줄을 두지 않아요
      const now = s.entries.filter((e) => isFailed(e) && !noted.includes(e));
      const ids = new Set(now.map((e) => e.id));
      const gone = [...known].filter((id) => !ids.has(id)); // 지웠거나, Mac 이 받은 줄로 바뀜
      const fresh = now.filter((e) => !known.has(e.id)).map((e) => { const { not } = this.#sent.get(e.tag) || {}; return not ? { ...e, not } : e; }); // not: 화면을 나갔다 와도 남의 줄 때문에 감춰지지 않게(withFailed)
      known = ids;
      for (const e of this.failed) if (gone.includes(e.id)) this.answered(e.tag);
      for (const e of fresh) {
        const x = this.#sent.get(e.tag);
        if (x && e.back) Object.assign(x, { lostAt: Date.now(), free: false, asked: false }); else if (x) this.#refused(x);
      }
      if (fresh.length) this.#save(true);
      if (gone.length || fresh.length) this.#setFailed([...this.failed.filter((e) => !gone.includes(e.id)), ...fresh]);
      for (const e of noted) feed.drop?.(e.id);
      for (const id of this.#settle(feed)) feed.drop?.(id); // 열린 화면의 기록에서도 빼요(진짜 줄이 이미 있음)
    });
  }

  /** 이 실패 줄을 지우기 전에 불러요: 돌려주는 함수를 부르면 줄과 이어 둔 내용(글·그림·파일)을 그대로 되살려요. */
  saved(id) {
    const e = this.failed.find((x) => x.id === id);
    const sent = this.#sent.get(e?.tag);
    const link = this.attach.links.get(e?.tag);
    return e && (() => {
      if (this.failed.some((x) => x.id === id)) return;
      if (sent) this.#sent.set(e.tag, sent);
      if (link) this.attach.links.set(e.tag, link);
      this.#setFailed([...this.failed, e]);
      this.#save(true);
    });
  }
  drop(id) {
    const e = this.failed.find((x) => x.id === id);
    if (!e) return;
    if (e.tag) this.attach.links.delete(e.tag);
    this.answered(e.tag);
    this.#setFailed(this.failed.filter((x) => x !== e));
  }
  dropTag(tag) {
    this.answered(tag);
    if (tag && this.failed.some((x) => x.tag === tag)) this.#setFailed(this.failed.filter((x) => x.tag !== tag));
  }

  dispose() {
    release(this.state.image);
    this.state.files.forEach(release);
    this.state = empty();
    this.failed = Object.freeze([]);
    this.attach.links.clear();
    this.#sent.clear();
    this.#old.clear();
    this.#known.clear();
    this.#held.clear();
    this.#passed = [];
    this.#before = null;
    this.task = null;
    this.#lent = null;
    if (this.first) { this.first = null; this.onFirst?.(); }
    for (const tag of [...this.#waits.keys()]) this.#told(tag, true); // 로그아웃: 기다리던 보내기를 조용히 끝내요
  }
}

/**
 * 기록에 앞서 이 화면에서 보내지 못한 줄을 보낸 때의 자리에 끼워요(지금 기록에 이미 있는 줄은 그 자리에, 갔는지 모르는지(back)는 보관의 값으로).
 * 실패로 보였지만 Mac 기록에 같은 말이 그 뒤에 남았으면 실제로는 간 것이라 보이지 않아요.
 */
export function withFailed(entries, failed, byId = false, skew = 0) {
  const have = new Set(entries.map((e) => e.id));
  const mine = new Map(failed.map((f) => [f.id, f]));
  if (entries.some((e) => mine.has(e.id) && !e.back !== !mine.get(e.id).back)) entries = entries.map((e) => (mine.has(e.id) && !e.back !== !mine.get(e.id).back ? mine.get(e.id) : e));
  const rest = failed.filter((f) => !have.has(f.id) && !entries.some((e) => isAsk(e, f.tag, byId, () => !f.not?.includes(e.id) && arrived(e, f.text, Date.parse(f.at), f.files || (f.lost ? [{}] : null), skew))));
  return rest.length ? placeByTime(entries, rest, skew) : entries;
}

/**
 * 답을 놓친 것(draft.unsure)이 갔는지 이 Mac 에 몇 번 묻고(CHECK_AT, 앞서 묻는 것이 끝난 뒤에), 끝내 모르면 HAND_OVER_MS 뒤 사람에게 맡겨요.
 * Mac 이 꺼져 있거나 바뀌면 멈추고, 켜지면 처음부터 셈해요. 돌려주는 함수로 그만둬요.
 */
export function watchUnsure({ draft, feed }) {
  const { remote } = feed; // 작업이면 그 작업의 Mac
  const [asks, hands] = [new Set(), new Set()]; // 걸어 둔 타이머
  let [sid, seen, reading, again, live] = [null, -1, false, false, true];
  const clear = (set) => { for (const x of set) clearTimeout(x); set.clear(); };
  const later = (set, ms, fn) => { const x = setTimeout(() => { set.delete(x); fn(); }, ms); set.add(x); };
  const ask = async () => {
    if (reading) { again = true; return; }
    reading = true;
    const had = draft.lastLost();
    await feed.check(draft.byText());
    if (live) await draft.checkFar(feed);
    reading = false;
    if (had >= 0 && !draft.unsure() && feed.running && !feed.read?.full) void feed.load(); // 받은 것을 번호로만 알았어요: 그 말이 기록의 줄로 보이게
    if (!again) return;
    again = false;
    if (live && sid && draft.unsure()) void ask();
  };
  const look = () => {
    const now = remote.mac?.sid || null;
    if (now !== sid) { sid = now; seen = -1; clear(asks); clear(hands); }
    const lost = sid ? draft.lastLost() : -1;
    if (lost < 0) { seen = -1; clear(asks); clear(hands); return; }
    if (lost <= seen) return;
    seen = lost; // 새로 놓친 것이 있음: 묻기는 처음부터, 앞의 것을 맡기는 때는 그대로
    clear(asks);
    for (const ms of CHECK_AT) later(asks, ms, ask);
    later(hands, HAND_OVER_MS, () => { for (const id of draft.handOver(lost)) feed.drop(id); });
  };
  remote.on('macs', look);
  const off = draft.subscribe(look);
  look();
  return () => { live = false; off(); remote.off('macs', look); clear(asks); clear(hands); };
}

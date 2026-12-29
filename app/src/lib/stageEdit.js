// 진행 단계를 고치는 대로 저장하기: Mac 의 "단계 고치기" 창과 iPhone 의 진행 단계 설정이 함께 써요.
// 저장 단추가 없는 대신 지키는 것: 저장은 하나씩 차례로, 함께 고치던 사람의 변경은 덮지 않고 합치고, 연결이 끊기면 적은 것을 남겨 뒀다가 다시 연결되면 저장해요.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { stageTasks } from './flow.js';
import { newStageKeys, roomStages, sameStages, stageLabel, stageRowProblems, stagesPayload, stagesProblem } from './stages.js';

/** 할 일이 있는 단계는 삭제하지 못해요(D-19, 서버도 거절해요). '안 함'은 세지 않아요. */
export const stageHasTasks = (stage, tasks) => !!stage?.id && stageTasks(tasks, stage.id).length > 0;
/** 단계 묶음을 통째로 바꾸면 할 일이 있는 단계가 없어지는지(그 할 일은 서버가 앞 단계로 옮겨요) */
export const losesTasks = (old, next, tasks) => old.some((s) => stageHasTasks(s, tasks) && !next.some((n) => n.id === s.id));
/** 워크스페이스 기본 단계로 바꾼 목록. 이름이 같은 단계는 지금 단계의 번호를 이어받아 할 일이 그대로 남아요. */
export const defaultsOver = (list, defaults) => defaults.map((d) => {
  const same = list.find((s) => stageLabel(s.label) === stageLabel(d.label));
  return { ...(same?.id ? { id: same.id } : {}), ...(same?.key ? { key: same.key } : {}), label: d.label, ...(Array.isArray(d.roles) ? { roles: [...d.roles] } : {}) };
});
const rolesOf = (s) => (Array.isArray(s?.roles) ? s.roles.join('\n') : '');
/** 지금 목록이 기본 단계와 다른지([워크스페이스 기본 단계로 바꾸기]를 보일지) */
export const differsFrom = (list, defaults) => list.length !== defaults.length || defaults.some((d, i) => stageLabel(d.label) !== stageLabel(list[i].label) || rolesOf(d) !== rolesOf(list[i]));

const sameName = (a, b) => stageLabel(a?.label) === stageLabel(b?.label);
// 새 단계의 번호는 앱이 정해 보내요(서버와 같은 모양). 응답을 받지 못해 다시 보내도 같은 단계라 둘이 되거나 겹침으로 막히지 않아요. 저장되기 전에는 id 가 아니라 fresh 에 둬요.
const newStageId = () => `s${[...crypto.getRandomValues(new Uint8Array(5))].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
const withKeys = (list) => list.map((s) => (s.key && (s.id || s.fresh) ? s : { ...s, key: s.key || s.id || newStageKeys(1)[0], ...(s.id ? {} : { fresh: s.fresh || newStageId() }) }));
const toSend = (list) => stagesPayload(list.map((s) => (s.id ? s : { ...s, id: s.fresh })));
const byId = (list, id) => list.find((s) => s.id === id);
// 지금 저장할 수 있는 목록: 이름을 저장하지 못하는 줄(found)만 두고 가요. 있던 단계는 저장된 이름으로 보내고, 새 단계는 고친 뒤에 보내요.
const sendable = (list, base, found) => list.flatMap((s, i) => { const saved = found[i] && byId(base, s.id); return !found[i] ? [s] : saved ? [{ ...s, label: saved.label }] : []; });
const unmark = ({ was, ...s }) => s;

// source 에만 있는 줄(extra)을 source 에서 바로 앞에 있던 줄 뒤에 끼워 넣어요
function weave(list, extra, source) {
  const out = [...list];
  const spot = (x) => {
    for (let i = source.indexOf(x) - 1; i >= 0; i -= 1) {
      const at = out.findIndex((s) => (source[i].id ? s.id === source[i].id : s.key && s.key === source[i].key));
      if (at >= 0) return at + 1;
    }
    return 0;
  };
  for (const x of extra) out.splice(spot(x), 0, x);
  return out;
}

/**
 * 같은 목록(base)에서 내가 고친 것(mine)과 다른 사람이 고친 것(theirs)을 합쳐요.
 * 이름과 역할은 내가 바꾼 것만 내 것을, 나머지는 새 것을 따라요. 차례는 내가 옮겼으면 내 차례예요. 상대가 삭제한 단계는 내가 고치던 것만 남겨요.
 */
export function mergeStages(base, mine, theirs) {
  const taken = new Set(mine.map((s) => s.id || byId(theirs, s.fresh)?.id).filter(Boolean)); // 번호가 맞는 것부터 짝지어요: 이름만 같은 앞줄이 뒷줄의 단계를 가져가지 않게
  const rows = mine.flatMap((m) => {
    const was = m.id ? byId(base, m.id) : null;
    // 새 단계는 같은 번호나 같은 이름의 새 단계가 이미 있으면 그것이에요(응답을 받지 못해 다시 보내는 경우나 둘이 같은 단계를 만든 경우)
    const now = m.id ? byId(theirs, m.id) : (m.fresh && byId(theirs, m.fresh)) || stageLabel(m.label) && theirs.find((x) => !taken.has(x.id) && !byId(base, x.id) && sameName(x, m));
    const named = !was || !sameName(was, m);
    const cast = was ? rolesOf(was) !== rolesOf(m) : Array.isArray(m.roles);
    if (!now) return was && !named && !cast ? [] : [m];
    taken.add(now.id);
    const { roles, ...rest } = now;
    const mineRoles = cast ? m.roles : roles;
    return [{ ...rest, key: m.key, label: named || sameName(now, m) ? m.label : now.label, ...(mineRoles ? { roles: mineRoles } : {}), ...(m.was !== undefined && named && !sameName(now, m) ? { was: m.was } : {}) }];
  });
  const shared = (list) => list.map((s) => s.id).filter((id) => id && byId(base, id) && byId(mine, id) && byId(theirs, id)).join('\n');
  const added = theirs.filter((x) => !taken.has(x.id) && !byId(base, x.id)).map((x) => ({ ...x, key: x.key || x.id }));
  if (shared(base) !== shared(mine)) return weave(rows, added, theirs);
  const inTheirs = [...rows.filter((r) => byId(theirs, r.id)), ...added].sort((a, b) => theirs.findIndex((x) => x.id === a.id) - theirs.findIndex((x) => x.id === b.id));
  return weave(inTheirs, rows.filter((r) => !byId(theirs, r.id)), mine.map((m) => rows.find((r) => r.key === m.key) || m));
}

/** 방금 삭제한 단계를 있던 자리에 되돌려요(그사이 고친 다른 단계는 그대로). before: 삭제하기 전의 목록 */
export const putStageBack = (list, before, stage) => (list.some((s) => s.key === stage.key) ? list : weave(list, [stage], before.map((s) => (s.key === stage.key ? stage : s))));

/** 창을 닫을 때의 목록: 이름을 적지 않은 새 단계(비운 사이 다른 사람이 삭제한 단계도)는 만들지 않고, 비워 둔 이름은 저장된 이름으로 둬요. */
export const tidyStages = (list, saved) => list.filter((s) => stageLabel(s.label) || byId(saved, s.id)).map((s) => (stageLabel(s.label) ? s : { ...s, label: byId(saved, s.id).label }));

// 연결이 끊겼거나 서버가 잠깐 답하지 못한 것: 저장됐는지 모르니 적은 것을 버리지 않아요(Mac 은 상태 번호 없이 이름만 와요)
const NOT_NOW = new Set(['offline', 'server_busy', 'not_room_server', 'too_fast', 'server_error', 'disk_full', 'error']);
const passing = (e) => !e?.code || NOT_NOW.has(e.code) || Number(e.status) >= 500;
const MERGES = 5; // 저장하는 사이 계속 바뀔 때 합쳐서 다시 보내는 횟수
const AGAIN_MS = [3_000, 6_000, 12_000, 30_000, 60_000]; // 저장하지 못한 것을 스스로 다시 저장하는 간격

/** 단계 목록 하나를 고치는 대로 저장하는 것. state: { list, saving, error: { text, retry } | null, kept: 할 일이 있어 되돌린 줄의 열쇠 } */
export class StageSaver {
  constructor(room, send) {
    this.send = send;
    this.base = withKeys(roomStages(room)); // 서버에 있는 것으로 아는 목록
    this.revision = Number(room?.planRevision) || 0;
    this.whole = false; // 통째로 바꾸는 중(할 일을 앞 단계로 옮기기로 답함)
    this.late = null; // 저장하는 동안 도착한 방의 값
    this.running = null;
    this.dropped = false; // 저장하는 사이 버림: 끝나면 그때 저장된 것으로
    this.more = false; // 저장하는 사이 또 저장할 것이 생김
    this.typing = false; // 마지막으로 저장하려 한 뒤에 또 고침(적는 중인 이름은 스스로 저장하지 않아요. 칸을 떠날 때 저장)
    this.tries = 0; // 이어서 저장하지 못한 횟수
    this.failed = null; // 마지막 저장이 실패한 까닭(오류 그대로). 화면이 사라진 뒤 알릴지 정할 때 봐요
    this.state = { list: this.base, saving: false, error: null, kept: '' };
    this.watchers = new Set();
    this.subscribe = (fn) => { this.watchers.add(fn); return () => this.watchers.delete(fn); };
    this.get = () => this.state;
  }

  set(patch) { this.state = { ...this.state, ...patch }; for (const fn of this.watchers) fn(); }

  /** 저장하지 않은 것이 있는지 */
  get dirty() { return this.whole || !sameStages(this.state.list, this.base); }

  /** 화면의 목록만 바꿔요(적는 중). 저장은 commit */
  edit(list) { this.dropped = false; this.typing = true; this.set({ list: withKeys(list), kept: '' }); }

  /** 단계 묶음을 통째로 바꿔요(한 번 물은 뒤). 없어지는 단계의 할 일은 서버가 앞 단계로 옮겨요. */
  replace(list) { this.whole = true; this.edit(list); return this.commit(); }

  /** 저장돼 있는 그 단계(줄의 열쇠는 그대로). 저장된 적이 없거나 삭제됐으면 null. [되돌리기]는 적다 만 이름이 아니라 이것으로 해요. */
  saved(stage) { const s = stage?.id && byId(this.base, stage.id); return s ? { ...s, key: stage.key } : null; }

  /** 고친 것을 저장해요. 이름이 비었거나 겹친 줄은 고칠 때까지 기다리고(까닭은 그 줄에: stageErrors) 나머지는 저장해요. → 남은 것 없이 저장됐는지 */
  async commit({ quiet = false } = {}) {
    this.more = true;
    this.quiet = quiet; // 스스로 다시 저장하는 중: 까닭을 지웠다 다시 띄우지 않아요
    this.running ||= this.#save().finally(() => { this.running = null; if (this.dropped) this.drop(); this.set({ saving: false }); if (this.late) this.follow(this.late); });
    await this.running;
    return !this.dirty && !this.state.error;
  }

  /** 저장하지 못한 것을 스스로 다시 저장해요 */
  again() { if (this.state.error?.retry && !this.typing && !this.running) void this.commit({ quiet: true }); }

  /** 서버의 값으로 되돌려요(저장하지 못한 것을 버리기) */
  drop() { this.whole = false; this.dropped = !!this.running; this.set({ list: this.base, error: null, kept: '' }); }

  /** 방의 값이 바뀜(다른 사람이 고쳤거나 다시 읽음): 내가 고치던 것 위에 합쳐요. 늦게 온 옛 값은 버려요. */
  follow(room) {
    if (this.running) { this.late = room; return; }
    this.late = null;
    const revision = Number(room?.planRevision) || 0;
    if (revision < this.revision) return;
    this.revision = revision;
    this.#take(this.base, withKeys(roomStages(room)));
    if (this.dirty && !this.typing && !this.state.error) void this.commit({ quiet: true }); // 동료의 고침으로 겹침이 풀렸으면 기다리던 이름도 저장
  }

  #take(base, theirs) {
    const list = mergeStages(base, this.state.list, theirs);
    this.base = theirs;
    if (!sameStages(list, this.state.list) || list.some((s, i) => s.key !== this.state.list[i].key)) this.set({ list });
  }

  async #save() {
    this.failed = null;
    for (let merges = 0; ;) {
      this.more = false;
      this.typing = false;
      const { list } = this.state;
      const found = stageRowProblems(list, this.base);
      const sent = sendable(list, this.base, found);
      // 여기서 받아들인 이름은 더 견주지 않아요: 저장하는 사이 동료가 같아 보이는 단계를 더해도 이어서 저장돼요
      this.state = { ...this.state, list: list.map((s, i) => (found[i] ? s : unmark(s))) };
      const whole = this.whole;
      if (sameStages(sent, this.base) || stagesProblem(sent)) { this.whole = false; this.tries = 0; if (this.state.error) this.set({ error: null }); return; }
      this.set({ saving: true, ...(this.quiet ? {} : { error: null }) });
      try {
        const room = (await this.send({ stages: toSend(sent), expectedStages: this.base.map(({ id, label, roles }) => ({ id, label, ...(Array.isArray(roles) ? { roles } : {}) })), ...(whole ? { stagesReplace: true } : {}) }))?.room;
        this.whole = false;
        this.tries = 0;
        if (this.state.error) this.set({ error: null });
        this.revision = Math.max(this.revision, Number(room?.planRevision) || 0);
        this.#saved(sent, Array.isArray(room?.stages) ? room.stages : sent);
        if (!this.more) return; // 적는 중인 이름은 칸을 떠날 때 저장해요
      } catch (e) {
        const now = Array.isArray(e?.detail?.stages) ? withKeys(e.detail.stages) : null;
        if (e?.code === 'stages_changed' && now && (merges += 1) <= MERGES) this.#take(this.base, now);
        else if (e?.code === 'stage_has_tasks' && now && (merges += 1) <= MERGES) {
          // 그사이 할 일이 생긴 단계: 삭제만 되돌려 그 줄에 까닭을 말하고, 나머지는 이어서 저장해요
          const busy = new Set(e.detail.busy || []);
          this.#take(this.base.filter((s) => !busy.has(s.id)), now);
          this.set({ kept: this.state.list.find((s) => busy.has(s.id))?.key || '' });
        } else if (passing(e)) { this.failed = e; this.tries += 1; this.set({ error: { text: e?.message || '', retry: true } }); return; }
        else { this.failed = e; this.whole = false; this.set({ list: this.base, error: { text: e?.message || '', retry: false } }); return; }
      }
    }
  }

  // 저장된 목록에는 새 단계의 번호가 들어 있어요. 보낸 뒤에 더 고친 것은 그대로 두고 번호만 이어받아요.
  #saved(sent, back) {
    const ids = new Map(back.length === sent.length ? sent.map((s, i) => [s.key, back[i].id]) : []);
    const named = (list) => list.map((s) => { if (!ids.has(s.key)) return s; const { fresh, ...rest } = s; return { ...rest, id: ids.get(s.key) }; });
    this.state = { ...this.state, list: named(this.state.list) };
    this.#take(named(sent), back.map((s, i) => ({ ...s, key: back.length === sent.length ? sent[i].key : s.id })));
  }
}

/** 방의 진행 단계를 고치는 대로 저장하는 것(화면이 떠 있는 동안 하나). 저장하지 못한 것은 online 이 돌아오면 바로, 끊긴 줄 모를 만큼 짧았으면 조금 뒤에 스스로 다시 저장해요. → [saver, state] */
export function useStageSaver(room, send, online = true) {
  const ref = useRef(null);
  ref.current ||= new StageSaver(room, null);
  const saver = ref.current;
  saver.send = send;
  const state = useSyncExternalStore(saver.subscribe, saver.get);
  useEffect(() => { saver.follow(room); }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (online) saver.again(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!online || !state.error?.retry) return undefined;
    const timer = setTimeout(() => saver.again(), AGAIN_MS[Math.min(saver.tries, AGAIN_MS.length) - 1]);
    return () => clearTimeout(timer);
  }, [online, state.error]); // eslint-disable-line react-hooks/exhaustive-deps
  return [saver, state];
}

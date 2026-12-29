// ⌘K 에서 고른 에이전트 작업을 여는 길(App 의 openBoardAgent)과, 작업 기록으로 찾은 자리로 옮겨 갈 표(jump)를 Home 에 건네는 상자.
// - 따로 띄운 창(popout)도 같은 ⌘K 로 작업을 찾고 열어요: 주 창은 작업 책상으로(goHome), 따로 띄운 창은 그 창의 작업 화면으로(showDesk).
// - Home 이 아직 한 번도 마운트되지 않았으면(처음 여는 작업) 옮겨 갈 표를 상자에 두었다가 Home 이 마운트될 때 가져가요(attach).
// 화면과 떼어 시험해요(test/unifiedRefreshBar.test.mjs).

/** 맡겨 둔 표가 유효한 시간: 이보다 늦게 마운트된 Home 은 가져가지 않아요(한참 뒤 다른 길로 그 작업을 열 때 엉뚱하게 옮겨 가지 않게). */
export const JUMP_KEEP_MS = 5000;

/**
 * 옮겨 갈 표 상자: send(jump) — Home 이 있으면 바로, 없으면 보낸 시각과 함께 맡겨 둠 · attach(set) — Home 이 마운트될 때 부름
 * (맡겨 둔 지 JUMP_KEEP_MS 안이면 넘기고 아니면 버림, 떼는 함수를 돌려줌). now: 시험용 시계.
 */
export function jumpBox({ now = () => Date.now(), keepMs = JUMP_KEEP_MS } = {}) {
  let set = null;
  let pending = null; // { jump, at }
  const fresh = () => (pending && now() - pending.at <= keepMs ? pending.jump : null);
  return {
    send(jump) {
      if (set) set(jump);
      else pending = jump ? { jump, at: now() } : null;
    },
    attach(fn) {
      set = fn;
      const p = fresh();
      pending = null;
      if (p) fn(p);
      return () => { if (set === fn) set = null; };
    },
    get pending() { return fresh(); },
  };
}

/**
 * 에이전트 작업 하나를 열어요(⌘K 의 '에이전트 작업' 줄 · 홈 대시보드의 에이전트 줄).
 * jump: 작업 기록으로 찾았으면 { key, entryId, query, n }, 이름으로 찾았으면 null(앞서 남은 자리 옮김을 지움), 넘기지 않으면 그대로.
 */
export async function openAgentTask(r, jump, { popout = false, openAi, allowHome, notify, showDesk, goHome, setKey, jumps }) {
  if (r.channel && !r.channel.workspace) return openAi(r.channel.roomId);
  if (r.home && !r.homeOk) {
    try { await allowHome(r.key); } catch (e) { if (e?.code !== 'cancelled') notify?.(e.message); return undefined; }
  }
  if (popout) showDesk(); else goHome();
  if (jump !== undefined) jumps?.send(jump);
  return setKey(r.key);
}

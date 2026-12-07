// 마피아(숨은 역할 D 묶음) 규칙 모듈(design.md 5.2, arch.md 5.4).
// - 5~10명. [시작] 하면 서버가 씨앗으로 역할을 나눠요: 5~6명 마피아 1·경찰 1·의사 1, 7~9명 마피아 2, 10명 마피아 3, 나머지 시민.
//   역할은 각자의 비밀 칸(game_secrets 'role')으로만 보내요(마피아는 동료 목록도). 모든 역할·밤 행동·조사 결과는 서버만 아는 칸(hidden)에 둬요.
// - 밤(60초): 마피아는 지목(마피아끼리 다수결, 동점이면 서버 무작위), 의사는 보호(자기도 가능, 같은 사람 이틀 연속 안 됨), 경찰은 조사(결과는 경찰에게만).
//   밤 행동은 비밀 수로 서버에 보내요. 공개 상태에는 아무것도 바뀌지 않고, "기다리는 사람"(waiting)도 밤에는 비워 둬요(누가 행동하는지로 역할이 새지 않게).
//   행동할 사람이 모두 고르거나 60초가 되면 서버가 계산해요. 마피아는 동료의 지금 고름을 비밀 칸으로 봐요.
// - 낮(3분 토론 + 60초 투표): 아침에 "밤사이 ○○님이 쓰러졌어요"(지켜졌거나 지목이 없으면 "아무도 쓰러지지 않았어요" — 어느 쪽인지 밝히지 않음).
//   토론은 카드 스레드(살아 있는 참가자만 쓸 수 있어요, 서버 games.js threadProblem). 살아 있는 사람 절반 넘게 [바로 투표]를 누르면 투표로 넘어가요.
//   투표는 카드에서(최다 득표 처형, 동점이거나 기권이 가장 많으면 처형 없음). 처형된 사람 역할은 끝날 때까지 공개하지 않아요.
// - 승리: 마피아가 모두 사라지면 시민 승, 마피아 수 ≥ 나머지면 마피아 승. 나감 = 사망 처리(역할 공개 없음).
// - AI 진행자(고르기, config.ai): 단계가 바뀔 때 진행 멘트 일(state.job, soft: 기다리지 않음)을 내요. 진행자 AI 는 공개 상태만 받아요(jobInput).
//   진행자가 없거나 답하지 않아도 게임은 서버 시간표대로 이어지고, 화면은 앱 기본 멘트를 보여요.
// 공개 상태: { n, alive, dead: [{ id, n, how: 'night'|'vote'|'left' }], events: [{ n, kind: 'night', died } | { n, kind: 'vote', out, counts, abstain }],
//            ballots(투표 단계: { [voter]: target | 0(기권) }), skip(낮: [바로 투표]를 누른 사람), host: { key, text } | null, job, jobs, reveal(끝: { roles }) }
// 서버만 아는 내용(hidden): { roles: { [id]: 'mafia'|'police'|'doctor'|'citizen' }, night: { [id]: target }, protect(어젯밤 보호), checks: [{ n, target, mafia }], log: [{ n, kill, protect, check, killed }] }
// 본인 몫(secrets): role: { role, mates? } · night: { n, picks?(마피아: 동료 고름), mine?, last?(의사: 어젯밤 보호) } · checks: [{ n, target, mafia }](경찰)
// 결과: { winner: 'mafia'|'citizens', reason, roles, nights }
// 이 파일의 사본이 server/src/games/·server/test/support/games/ 에 있어요. 고치면 함께 맞춰요.
import { t } from '../i18n/index.mjs';
import { newJob, oneLine, verdictProblem as jobProblem } from './judge.mjs';

export const MAFIA_NIGHT_MS = 60000;
export const MAFIA_DAY_MS = 180000;
export const MAFIA_VOTE_MS = 60000;
export const MAFIA_SAY_MAX = 140;
export const MAFIA_ROLES = ['mafia', 'police', 'doctor', 'citizen'];
const ACTORS = ['mafia', 'police', 'doctor'];

/** 인원별 마피아 수(design.md 5.2) */
export const mafiaCount = (n) => (n >= 10 ? 3 : n >= 7 ? 2 : 1);

const key = (id) => String(id);
const roleOf = (h, id) => h?.roles?.[key(id)] || 'citizen';
const mafiaAlive = (h, alive) => alive.filter((id) => roleOf(h, id) === 'mafia');

/** 진행 멘트 일(진행자 AI 가 있을 때만). soft: 기다리지 않아요(답이 없어도 단계는 서버 시간표대로) */
function hostJob(g, st, moment) {
  if (!g.config?.ai) return { job: null };
  return newJob(st, 'host_line', { soft: true, moment, n: st.n });
}
/** 밤 시작: 행동할 사람들의 비밀 칸을 새 밤으로 */
function nightStep(g, st, hidden) {
  const next = { ...st, ballots: null, skip: [], ...hostJob(g, st, 'night') };
  const secrets = {};
  for (const id of next.alive) {
    const role = roleOf(hidden, id);
    if (role === 'mafia') secrets[key(id)] = { night: { n: next.n, picks: {} } };
    else if (role === 'doctor') secrets[key(id)] = { night: { n: next.n, mine: null, last: hidden.protect ?? null } };
    else if (role === 'police') secrets[key(id)] = { night: { n: next.n, mine: null } };
  }
  return { phase: `night-${next.n}`, state: next, hidden: { ...hidden, night: {} }, secrets, deadlineMs: MAFIA_NIGHT_MS };
}
const dayStep = (g, st) => ({ phase: `day-${st.n}`, state: { ...st, ballots: null, skip: [], ...hostJob(g, st, 'morning') }, deadlineMs: MAFIA_DAY_MS });
const voteStep = (g, st) => ({ phase: `vote-${st.n}`, state: { ...st, ballots: {}, skip: [], ...hostJob(g, st, 'vote') }, deadlineMs: MAFIA_VOTE_MS });

/** 승패: 마피아가 없으면 시민, 마피아 수 ≥ 나머지면 마피아 */
function winnerOf(h, alive) {
  const m = mafiaAlive(h, alive).length;
  if (!m) return 'citizens';
  if (m >= alive.length - m) return 'mafia';
  return null;
}
function finish(st, hidden, winner, reason) {
  const roles = { ...(hidden.roles || {}) };
  return {
    phase: 'done', state: { ...st, ballots: null, skip: [], job: null, reveal: { roles } }, hidden,
    result: { winner, reason, roles, nights: hidden.log || [] },
  };
}
/** 밤 행동이 남았는지: 살아 있는 마피아 모두·의사·경찰이 골랐으면 끝 */
function nightDone(st, hidden) {
  return st.alive.filter((id) => ACTORS.includes(roleOf(hidden, id))).every((id) => hidden.night?.[key(id)] != null);
}
/** 밤 계산: 마피아 다수결(동점이면 서버 무작위) → 의사 보호 → 쓰러짐. 경찰 조사 결과는 경찰 비밀 칸에만. */
function resolveNight(g, st, hidden, rand) {
  const night = hidden.night || {};
  const counts = new Map();
  for (const id of mafiaAlive(hidden, st.alive)) {
    const t = night[key(id)];
    if (t != null && st.alive.includes(t)) counts.set(t, (counts.get(t) || 0) + 1);
  }
  let kill = null;
  if (counts.size) {
    const max = Math.max(...counts.values());
    const top = [...counts.keys()].filter((t) => counts.get(t) === max).sort((a, b) => a - b);
    kill = top.length > 1 ? top[rand.int('kill', top.length)] : top[0];
  }
  const doctor = st.alive.find((id) => roleOf(hidden, id) === 'doctor');
  const police = st.alive.find((id) => roleOf(hidden, id) === 'police');
  const protect = doctor != null ? night[key(doctor)] ?? null : null;
  const target = police != null ? night[key(police)] ?? null : null;
  const check = target != null ? { n: st.n, target, mafia: roleOf(hidden, target) === 'mafia' } : null;
  const killed = kill != null && kill !== protect ? kill : null;
  const checks = check ? [...(hidden.checks || []), check] : hidden.checks || [];
  const nextHidden = { ...hidden, night: {}, protect, checks, log: [...(hidden.log || []), { n: st.n, kill, protect, check: target, killed }] };
  const alive = killed != null ? st.alive.filter((id) => id !== killed) : st.alive;
  const next = {
    ...st, alive, dead: killed != null ? [...st.dead, { id: killed, n: st.n, how: 'night' }] : st.dead,
    events: [...st.events, { n: st.n, kind: 'night', died: killed }],
  };
  const secrets = police != null && check ? { [key(police)]: { checks } } : {};
  const w = winnerOf(nextHidden, alive);
  if (w) return { ...finish(next, nextHidden, w, 'night'), secrets };
  return { ...dayStep(g, next), hidden: nextHidden, secrets };
}
/** 낮 투표 계산: 최다 득표 한 사람이고 기권보다 많으면 처형. 그 밖에는 처형 없음 */
function resolveVote(g, st, hidden) {
  const ballots = st.ballots || {};
  const counts = {};
  let abstain = 0;
  for (const [voter, t] of Object.entries(ballots)) {
    if (!st.alive.includes(Number(voter))) continue;
    if (t === 0) abstain++;
    else if (st.alive.includes(t)) counts[key(t)] = (counts[key(t)] || 0) + 1;
  }
  const vals = Object.values(counts);
  const max = vals.length ? Math.max(...vals) : 0;
  const top = Object.keys(counts).filter((k) => counts[k] === max).map(Number);
  const out = max > 0 && top.length === 1 && max > abstain ? top[0] : null;
  const alive = out != null ? st.alive.filter((id) => id !== out) : st.alive;
  const next = {
    ...st, alive, dead: out != null ? [...st.dead, { id: out, n: st.n, how: 'vote' }] : st.dead,
    events: [...st.events, { n: st.n, kind: 'vote', out, counts, abstain }],
  };
  const w = winnerOf(hidden, alive);
  if (w) return finish(next, hidden, w, 'vote');
  return nightStep(g, { ...next, n: st.n + 1 }, hidden);
}
const allVoted = (st) => st.alive.every((id) => st.ballots?.[key(id)] != null);
const phaseKind = (phase) => String(phase || '').split('-')[0];

export default {
  type: 'mafia',
  get name() { return t('games.names.mafia'); },
  emoji: '🌙',
  minPlayers: 5,
  maxPlayers: 10,
  dmOk: false,
  referee: 'optional', // AI 진행자(고르기): 공개 정보만 받아 진행 멘트를 해요
  simultaneous: true, // 밤 행동·투표는 모두 한꺼번에(단계 이름 night-n·day-n·vote-n 이 바뀔 때만 차례 번호가 올라요)
  turnMs: MAFIA_NIGHT_MS,
  turnMsOf: (game) => {
    const k = phaseKind(game?.phase);
    return k === 'day' ? MAFIA_DAY_MS : k === 'vote' ? MAFIA_VOTE_MS : MAFIA_NIGHT_MS;
  },
  phaseLabel: (game) => {
    const k = phaseKind(game?.phase);
    const n = game?.state?.n || 1;
    return k === 'night' ? t('games.pill.night', { n }) : k === 'day' ? t('games.pill.dayTalk', { n }) : k === 'vote' ? t('games.pill.dayVote', { n }) : t('games.pill.running');
  },

  configProblem: (config, tr = t) => (config == null || (typeof config === 'object' && !Array.isArray(config)) ? null : tr('games.problem.common.settings', { name: tr('games.names.mafia') })),
  cleanConfig: (config) => ({ ai: config?.ai === true }),

  initial({ config, players, rand }) {
    const order = rand.shuffle('roles', players);
    const m = mafiaCount(players.length);
    const roles = {};
    order.forEach((id, i) => { roles[key(id)] = i < m ? 'mafia' : i === m ? 'police' : i === m + 1 ? 'doctor' : 'citizen'; });
    const mafia = order.slice(0, m);
    const hidden = { roles, night: {}, protect: null, checks: [], log: [] };
    const st = { n: 1, alive: [...players], dead: [], events: [], ballots: null, skip: [], host: null, job: null };
    const out = nightStep({ config }, st, hidden);
    const secrets = {};
    for (const id of players) {
      const role = roles[key(id)];
      secrets[key(id)] = { role: { role, ...(role === 'mafia' ? { mates: mafia.filter((x) => x !== id) } : {}) }, ...(out.secrets[key(id)] || {}) };
    }
    return { ...out, secrets };
  },
  waiting(g) {
    // 밤에는 비워요: 누가 밤 행동을 기다리는지가 공개되면 역할이 새요. 낮 토론도 꼭 할 일이 없어 비워요.
    if (phaseKind(g.phase) === 'vote') return g.state.alive.filter((id) => g.players.includes(id) && g.state.ballots?.[key(id)] == null);
    return [];
  },
  moveProblem(g, move, userId, tr = t) {
    const st = g.state;
    const k = phaseKind(g.phase);
    if (!g.players.includes(userId)) return tr('games.problem.common.playersOnly');
    if (!st.alive.includes(userId)) return tr('games.problem.mafia.spectator');
    const target = move?.data?.target;
    if (move?.kind === 'night') {
      if (k !== 'night') return tr('games.problem.mafia.notNight');
      const role = roleOf(g.hidden, userId);
      if (!ACTORS.includes(role)) return tr('games.problem.mafia.waitNight');
      if (!Number.isSafeInteger(target) || !st.alive.includes(target)) return tr('games.problem.common.pickAlive');
      if (role === 'mafia' && roleOf(g.hidden, target) === 'mafia') return tr('games.problem.mafia.noMates');
      if (role === 'police' && target === userId) return tr('games.problem.mafia.noSelfCheck');
      if (role === 'doctor' && target === g.hidden.protect) return tr('games.problem.mafia.noRepeatProtect');
      return null;
    }
    if (move?.kind === 'skip') return k === 'day' ? (st.skip.includes(userId) ? tr('games.problem.mafia.alreadyPressed') : null) : tr('games.problem.mafia.notDiscussion');
    if (move?.kind === 'vote') {
      if (k !== 'vote') return tr('games.problem.common.notTimeVote');
      if (target === 0) return null;
      if (!Number.isSafeInteger(target) || !st.alive.includes(target)) return tr('games.problem.common.pickAlive');
      if (target === userId) return tr('games.problem.common.dontPickSelf');
      return null;
    }
    return tr('games.problem.common.badAction');
  },
  apply(g, move, userId, rand) {
    const st = g.state;
    if (move.kind === 'night') {
      const hidden = { ...g.hidden, night: { ...(g.hidden.night || {}), [key(userId)]: move.data.target } };
      const role = roleOf(hidden, userId);
      const secrets = {};
      if (role === 'mafia') {
        // 마피아끼리 지금 고름을 나눠 봐요(동료의 비밀 칸만 바뀌어요)
        const team = mafiaAlive(hidden, st.alive);
        const picks = Object.fromEntries(team.filter((id) => hidden.night[key(id)] != null).map((id) => [key(id), hidden.night[key(id)]]));
        for (const id of team) secrets[key(id)] = { night: { n: st.n, picks } };
      } else secrets[key(userId)] = { night: { n: st.n, mine: move.data.target, ...(role === 'doctor' ? { last: hidden.protect ?? null } : {}) } };
      if (nightDone(st, hidden)) {
        const out = resolveNight(g, st, hidden, rand);
        return { ...out, secrets: { ...secrets, ...out.secrets } };
      }
      return { state: st, hidden, secrets, keepDeadline: true };
    }
    if (move.kind === 'skip') {
      const skip = [...st.skip, userId];
      const next = { ...st, skip };
      return skip.length * 2 > st.alive.length ? voteStep(g, next) : { state: next, keepDeadline: true };
    }
    const next = { ...st, ballots: { ...(st.ballots || {}), [key(userId)]: move.data.target } };
    return allVoted(next) ? resolveVote(g, next, g.hidden) : { state: next, keepDeadline: true };
  },
  onDeadline(g, rand) {
    const k = phaseKind(g.phase);
    if (k === 'night') return resolveNight(g, g.state, g.hidden, rand);
    if (k === 'day') return voteStep(g, g.state);
    if (k === 'vote') return resolveVote(g, g.state, g.hidden);
    return {};
  },
  // 나감 = 사망 처리(역할은 공개하지 않아요). 그 사람의 밤 행동·표와 그 사람에게 던진 표는 지워요.
  onLeave(g, userId, rand) {
    const st = g.state;
    const players = g.players.filter((id) => id !== userId);
    const gg = { ...g, players };
    if (!st.alive.includes(userId)) return { state: st, keepDeadline: true };
    const alive = st.alive.filter((id) => id !== userId);
    const ballots = st.ballots ? Object.fromEntries(Object.entries(st.ballots).filter(([v, t]) => Number(v) !== userId && t !== userId)) : null;
    const night = Object.fromEntries(Object.entries(g.hidden.night || {}).filter(([v, t]) => Number(v) !== userId && t !== userId));
    const hidden = { ...g.hidden, night };
    const next = { ...st, alive, dead: [...st.dead, { id: userId, n: st.n, how: 'left' }], ballots, skip: st.skip.filter((id) => id !== userId) };
    const w = winnerOf(hidden, alive);
    if (w) return finish(next, hidden, w, 'left');
    const k = phaseKind(g.phase);
    if (k === 'vote' && allVoted(next)) return resolveVote(gg, next, hidden);
    if (k === 'night' && nightDone(next, hidden)) return resolveNight(gg, next, hidden, rand);
    if (k === 'day' && next.skip.length * 2 > alive.length) return voteStep(gg, next);
    return { state: next, hidden, keepDeadline: true };
  },
  /** 진행자 AI 입력: 공개 상태만(살아 있는 사람·쓰러진 사람·투표 결과). 역할·밤 행동·조사 결과(hidden)는 넣지 않아요. 사람은 {u:번호} 자리표로만 써요. */
  jobInput(g) {
    const st = g.state;
    if (st.job?.task !== 'host_line') return null;
    const u = (id) => `{u:${id}}`;
    const last = st.events[st.events.length - 1] || null;
    const night = [...st.events].reverse().find((e) => e.kind === 'night' && e.n === st.n) || null;
    const vote = [...st.events].reverse().find((e) => e.kind === 'vote') || null;
    return {
      task: 'host_line', moment: st.job.moment, n: st.n, alive: st.alive.map(u), aliveCount: st.alive.length,
      ...(st.job.moment === 'morning' ? { died: night?.died != null ? u(night.died) : null } : {}),
      ...(st.job.moment === 'night' && vote && last?.kind === 'vote' ? { executed: vote.out != null ? u(vote.out) : null } : {}),
    };
  },
  verdictProblem(g, ev, tr = t) {
    const p = jobProblem(g.state, ev, tr);
    if (p) return p;
    if (g.state.job.task === 'host_line' && !oneLine(ev.data?.say, MAFIA_SAY_MAX)) return tr('games.problem.mafia.sayEmpty');
    return null;
  },
  onVerdict(g, ev) {
    const st = g.state;
    const say = oneLine(ev.data?.say, MAFIA_SAY_MAX);
    return { state: { ...st, job: null, host: { key: `${st.job.moment}-${st.job.n}`, text: say } }, keepDeadline: true };
  },
  humanProblem: (g, tr = t) => tr('games.problem.mafia.noHuman'),
  onHuman: () => ({}),
  publicView: (state) => state,
  privateView: () => null,
  plainText: (content, tr = t) => `🌙 ${tr('games.names.mafia')}${content.title ? `: ${content.title}` : ''}`,
};

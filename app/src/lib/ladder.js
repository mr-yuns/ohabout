// 사다리 게임 만들기 화면(Mac components/Ladder.jsx, 폰 mobile/src/ui/Ladder.jsx)의 도움 함수. 순수 함수(시험: test/ladder.test.mjs).
import { LADDER_MAX, LADDER_MIN, ladderProblem, makeRungs, shuffled } from '../../core/ladder.mjs';
import { koT, t } from '../../core/i18n/index.mjs';

/** 처음 채워 둘 참가자와 결과: 나를 맨 앞에, 대화 구성원 이름을 차례로(최대 10명). 결과는 첫 줄만 "당첨", 나머지는 "꽝". */
export function ladderDefaults(members, me) {
  const names = [];
  for (const name of [me?.name, ...(members || []).filter((m) => !m?.disabled && m?.userId !== me?.id).map((m) => m?.name)]) {
    const v = String(name ?? '').trim();
    if (v && !names.includes(v) && names.length < LADDER_MAX) names.push(v);
  }
  while (names.length < LADDER_MIN) names.push('');
  return names.map((player, i) => ({ player, result: i === 0 ? t('chat.ladder.win') : t('chat.ladder.miss') }));
}

export const PICK_SHOWN = 12; // 이보다 많은 대화에서는 사람을 이만큼만 보이고 나머지는 찾아요(GameSetupParts.jsx NamePick)
export const picksByFind = (people) => people.length > PICK_SHOWN;

const clean = (v) => String(v ?? '').trim();
const uniq = (list) => [...new Set(list.map(clean).filter(Boolean))];
/** 꽝인지(비워 둔 것도 꽝). 만든 사람과 보는 사람의 언어가 달라도 알아봐요. */
export const isMiss = (r) => !clean(r) || clean(r) === t('chat.ladder.miss') || clean(r) === koT('chat.ladder.miss') || clean(r) === 'Miss';

/** 참가자로 고를 수 있는 이름: 나 먼저, 대화 구성원 모두(같은 이름은 하나) */
export const ladderPeople = (members, me) => uniq([me?.name, ...(members || []).filter((m) => !m?.disabled && m?.userId !== me?.id).map((m) => m?.name)]);

/**
 * 만들기 화면의 상태(두 앱 같이). 평소에는 참가자와 당첨 수만 정하고(own: false), 결과를 하나하나 쓰고 싶으면 그 자리에서 줄마다 적는 칸(own: true)으로 바꿔요.
 *   picks 참가자, extra 직접 쓴 이름, text 아직 [추가]하지 않은 이름, wins·prizes 당첨 수와 내용, every 모두에게 당첨이 하나씩(직접 쓴 결과에서 넘어온 것), rows 직접 쓴 줄 [{ player, result }]
 */
const START = { title: '', own: false, picks: [], extra: [], text: '', wins: 1, prizes: [], every: false, rows: [] };

/** 줄 → 참가자와 당첨 수. 꽝이 아닌 결과가 당첨 내용이에요. */
export function ladderCount(rows, people) {
  const players = uniq(rows.map((r) => r.player));
  const prizes = rows.map((r) => clean(r.result)).filter((r) => !isMiss(r));
  return { own: false, picks: players, extra: players.filter((p) => !people.includes(p)), text: '', wins: Math.max(1, prizes.length), prizes: prizes.map((p) => (p === t('chat.ladder.win') ? '' : p)), every: prizes.length > 1 && prizes.length >= players.length };
}

/** 처음 모습. kept: 쓰던 값, draft: AI 제안. 이름이 비었거나 꽝 없이 결과가 다 적힌 것은 고치기 쉽게 줄마다 적는 칸으로 열어요. */
export function ladderStart({ kept = null, draft = null, members, me } = {}) {
  if (kept?.picks) return { ...START, ...kept };
  const people = ladderPeople(members, me);
  const rows = kept?.rows || (draft ? draft.players.map((player, i) => ({ player, result: draft.results[i] ?? '' })) : ladderDefaults(members, me).filter((r) => r.player));
  const title = (kept || draft)?.title || '';
  const plain = rows.every((r) => clean(r.player)) && new Set(rows.map((r) => clean(r.player))).size === rows.length && (rows.length < LADDER_MIN || rows.some((r) => isMiss(r.result)));
  return plain ? { ...START, title, ...ladderCount(rows, people) } : { ...START, title, own: true, rows };
}

/** 실제 당첨 수: 모두 같은 결과면 뽑을 것이 없어 참가자보다 하나 적게까지예요. */
export const ladderWins = (s, n = s.picks.length) => Math.min(s.wins, s.every ? Math.max(1, n) : Math.max(1, n - 1));

/**
 * 지금 정해 둔 줄 [{ player, result }]. 이름을 쓰고 [추가]를 누르지 않은 것도 참가자로 봐요.
 * people: 대화 구성원 이름(ladderPeople). 많은 대화에서는 이름 칸이 찾기도 겸해서, 누군가를 찾던 글("김")은 참가자가 아니에요.
 */
export function ladderRows(s, people = []) {
  if (s.own) return s.rows;
  const text = clean(s.text);
  const names = [...people, ...s.extra];
  const typed = picksByFind(names) && !names.includes(text) && names.some((name) => name.toLocaleLowerCase().includes(text.toLocaleLowerCase())) ? '' : text;
  const players = s.picks.length < LADDER_MAX ? uniq([...s.picks, typed]) : s.picks;
  const wins = ladderWins(s, players.length);
  return players.map((player, i) => ({ player, result: i < wins ? clean(s.prizes[i]) || t('chat.ladder.win') : t('chat.ladder.miss') }));
}

/** 줄마다 적는 칸으로 바꾸기(적어도 두 줄) */
export function ladderOwn(s, people = []) {
  const rows = ladderRows(s, people);
  while (rows.length < LADDER_MIN) rows.push({ player: '', result: t(rows.length ? 'chat.ladder.miss' : 'chat.ladder.win') });
  return { own: true, text: '', rows };
}

/**
 * 만들기 화면에 쓴 값 → 올릴 사다리. 비워 둔 결과는 "꽝"입니다. 문제가 있으면 { error }.
 * 결과 순서도 섞어 올립니다(적은 순서대로면 첫 참가자 아래에 첫 결과가 놓여 보임). 사다리는 암호용 난수로 만듭니다.
 */
const ladderOf = ({ title, rows }, tr) => ({ title, players: rows.map((r) => r.player), results: rows.map((r) => String(r.result ?? '').trim() || tr('chat.ladder.miss')) });
/** 아직 올릴 수 없는 까닭(없으면 null) */
export const ladderHold = (draft, tr = t) => ladderProblem(ladderOf(draft, tr), { needRungs: false, fresh: true }, tr);
export function ladderRequest({ title, rows }, tr = t) {
  const { players, results } = ladderOf({ title, rows }, tr);
  const error = ladderHold({ title, rows }, tr);
  if (error) return { error };
  return { ladder: { title, players, results: shuffled(results, secureRandom), ...makeRungs(rows.length, secureRandom) } };
}

/** [0, 1) 난수. 사다리 모양을 아무도 미리 맞히지 못하게 암호용 난수를 씁니다. */
export function secureRandom() {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

/** 사다리가 칸보다 넓을 때: 이 세로줄(col)이 보이는 폭의 가운데에 오게 옆으로 밀어요. 다 보이면 그대로. */
export function showEnd(box, col, n, smooth = true) {
  if (!(box?.scrollWidth > box?.clientWidth + 1)) return;
  box.scrollTo({ left: ((col + 0.5) / n) * box.scrollWidth - box.clientWidth / 2, behavior: smooth ? 'smooth' : 'auto' });
}

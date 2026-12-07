// 게임 화면에 보이는 이름·알약 글자(Mac·폰 공용). core/games 는 서버·알림도 쓰는 한국어 원문이라 그대로 두고,
// 화면은 종류·맵·규칙·주제의 번호(id)로 사전(games.names·maps·rules·liarTopics·groups·catalog·pill)을 읽어요.
// 모르는 번호는 core 원문으로 돌아가요. 읽는 순간에 번역하므로 언어를 바꾸면 바로 따라가요(모듈 단계에서 풀지 않음).
import { GAMES_PER_ROOM, catalogEntry, catalogState, gameModule, gameName as coreGameName, gamePill as corePill } from '../../core/games/index.mjs';
import { LIAR_CATEGORIES, liarCategory } from '../../core/games/liarWords.mjs';
import { MAPS as CORE_MAPS, mapInfo as coreMapInfo } from '../../core/games/marble/maps.mjs';
import { TWENTY_QUESTIONS } from '../../core/games/twenty.mjs';
import { t } from '../../core/i18n/index.mjs';

const NAME_TYPES = ['wheel', 'dice', 'lots', 'rps', 'ladder', 'marble', 'wordchain', 'choseong', 'quiz', 'twenty', 'omok', 'liar', 'mafia'];
const MAP_IDS = CORE_MAPS.map((m) => m.id);
const RULE_IDS = ['first', 'last', 'all'];
const GROUP_IDS = ['quick', 'word', 'skill', 'secret'];

/** 게임 종류 이름(돌림판·주사위…) */
export function gameName(type) {
  if (NAME_TYPES.includes(type)) return t(`games.names.${type}`);
  const core = coreGameName(type);
  return core === coreGameName('') ? t('games.names.unknown') : core;
}
/** 고르기 창 묶음 이름 */
export const groupLabel = (group) => (GROUP_IDS.includes(group?.id) ? t(`games.groups.${group.id}`) : group?.label || '');
/** 고르기 창 칸의 인원·시간 */
export const catalogPeople = (entry) => (NAME_TYPES.includes(entry?.type) ? t(`games.catalog.${entry.type}.people`) : entry?.people || '');
export const catalogTime = (entry) => (NAME_TYPES.includes(entry?.type) ? t(`games.catalog.${entry.type}.time`) : entry?.time || '');
/** 고르기 창 칸이 흐린 까닭(core catalogState 와 같은 조건) */
export function catalogReason(entry, opts) {
  const st = catalogState(entry, opts);
  if (!st.reason) return '';
  if (!entry.ready) return t('games.catalog.reasonSoon');
  if (opts?.dm && !entry.dmOk) return t('games.catalog.reasonDm');
  return t('games.catalog.reasonFull', { max: GAMES_PER_ROOM });
}

/** 맵: core 맵에 이름·짧은 이름·소개만 사전 값으로 덮어요(읽을 때 번역, 나머지 값은 그대로) */
function displayMap(m) {
  const out = Object.create(m);
  for (const k of ['name', 'short', 'tagline']) Object.defineProperty(out, k, { enumerable: true, get: () => t(`games.maps.${m.id}.${k}`) });
  return out;
}
const SHOWN = new Map(CORE_MAPS.map((m) => [m.id, displayMap(m)]));
export const MAPS = CORE_MAPS.map((m) => SHOWN.get(m.id));
export const mapInfo = (id) => { const m = coreMapInfo(id); return m && MAP_IDS.includes(m.id) ? SHOWN.get(m.id) : m; };

/** 구슬 경주 순위 규칙 이름 */
export const MARBLE_RULE_NAMES = Object.fromEntries(RULE_IDS.map((id) => [id, null]));
for (const id of RULE_IDS) Object.defineProperty(MARBLE_RULE_NAMES, id, { enumerable: true, get: () => t(`games.rules.${id}`) });

/** 라이어 주제 이름 */
const TOPIC_IDS = LIAR_CATEGORIES.map((c) => c.id);
export const topicName = (id) => (TOPIC_IDS.includes(id) ? t(`games.liarTopics.${id}`) : liarCategory(id)?.name || '');

/** 상태 알약: core 알약의 key 는 그대로, 글자만 사전에서 */
export function gamePill(game, meId) {
  const pill = corePill(game, meId);
  if (!game) return { ...pill, label: t('games.pill.loading') };
  const mod = gameModule(game.type);
  switch (pill.key) {
    case 'open':
      if (mod?.openLabel) return { ...pill, label: game.type === 'omok' ? t('games.pill.omokOpen') : game.type === 'marble' ? t('games.pill.marbleOpen') : pill.label };
      return { ...pill, label: t('games.pill.open', { a: game.players?.length || 0, b: game.max ?? mod?.maxPlayers ?? '' }) };
    case 'paused': return { ...pill, label: t('games.pill.paused') };
    case 'ended': return { ...pill, label: t('games.pill.ended') };
    case 'cancelled': return { ...pill, label: t('games.pill.cancelled') };
    case 'judging': return { ...pill, label: game.state?.job && !game.state.job.soft && String(game.state.job.task).startsWith('make_') ? t('games.pill.prepare') : t('games.pill.judging') };
    case 'turn': return { ...pill, label: t('games.pill.turn') };
    default: {
      if (game.phaseLabel) return pill;
      return { ...pill, label: runningLabel(game) || t('games.pill.running') };
    }
  }
}

// 진행 중 알약 글자(각 core 규칙 모듈의 phaseLabel 과 같은 조건, 값이 없으면 '')
function runningLabel(game) {
  const st = game.state || {};
  const p = String(game.phase || '');
  switch (game.type) {
    case 'dice':
    case 'rps': return game.status === 'running' && st.round > 1 ? t('games.rounds.round', { n: st.round }) : '';
    case 'wheel': return game.status === 'running' && st.rounds?.length ? t('games.rounds.session', { n: st.rounds.length }) : '';
    case 'omok': return game.status !== 'running' ? '' : p === 'undo' ? t('games.pill.undo') : st.turn === 'w' ? t('games.pill.white') : t('games.pill.black');
    case 'quiz': return p === 'prepare' ? t('games.pill.prepare') : p.startsWith('vote') ? t('games.pill.peopleJudge') : t('games.pill.progress', { a: st.n || 1, b: st.count || 5 });
    case 'twenty': return p === 'prepare' ? t('games.pill.prepare') : p === 'vote' ? t('games.pill.peopleJudge') : t('games.wordUi.questionsLeft', { n: st.left ?? TWENTY_QUESTIONS });
    case 'wordchain': return p === 'vote' ? t('games.pill.peopleJudge') : t('games.pill.nthWord', { n: (st.chain?.length || 0) + 1 });
    case 'choseong': return p === 'prepare' ? t('games.pill.prepare') : t('games.pill.progress', { a: st.round || 1, b: st.rounds || 10 });
    case 'mafia': {
      const k = p.split('-')[0];
      const n = st.n || 1;
      return k === 'night' ? t('games.pill.night', { n }) : k === 'day' ? t('games.pill.dayTalk', { n }) : k === 'vote' ? t('games.pill.dayVote', { n }) : '';
    }
    case 'liar':
      if (p.startsWith('describe-')) return t('games.pill.describe', { a: (st.lines?.length || 0) + 1, b: (st.order?.length || 0) * (st.rounds || 1) });
      return p === 'vote-1' ? t('games.pill.voteOne') : p === 'vote-2' ? t('games.pill.voteTwo') : p === 'guess' ? t('games.pill.guess') : p === 'judging' ? t('games.pill.judging') : '';
    default: return '';
  }
}

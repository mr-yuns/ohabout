// 핀볼 구슬 경주(바로 결정 묶음) 규칙 모듈(marble.md). 항목(사람·직접 쓴 글) 하나가 이름 붙은 구슬 하나예요.
// - 올리면 '준비' 카드(모집 상태, 올린 사람 혼자 참가자)이고, 올린 사람이 [출발]을 누르면 그 앱이 salt 를 보태 시작해요.
// - 시작하면 서버가 씨앗으로 경주를 끝까지 계산해(marble/engine.mjs) 순서를 확정하고 hidden(서버만)에 둬요.
//   씨앗·salt 는 출발 때 공개(revealSeed 'start')해 모든 화면이 같은 경주를 직접 굴려요. 결과 카드는 마감(endsAt)에 실어요(스포일러 방지).
// - 마감(deadlineMs) = 재생 여유(LEAD_MS) + 재생 시간표 길이(슬로모션·2배속 포함). 마감이 되면 결과(result)를 공개해요.
// - 출발한 경주는 취소·여기서 끝내기를 할 수 없어요(lockedRun, 결과가 이미 정해짐). 방을 나간 사람의 구슬도 끝까지 달려요.
// - 준비 카드가 30분 동안 출발하지 않으면 서버가 저절로 취소해요(openTtlMs).
// - 항목 글자는 잠긴 본문(labels, people)에만 있고, 서버는 개수(config.count)·맵·규칙만 알아요.
// 이 파일의 사본이 server/src/games/marble.mjs·server/test/support/games/marble.mjs 에 있어요. 고치면 함께 맞춰요.
import { t } from '../i18n/index.mjs';
import { LEAD_MS, MAX_BALLS, MIN_BALLS, RULES, SIM_VERSION, simulate } from './marble/engine.mjs';
import { MAP_IDS, mapInfo } from './marble/maps.mjs';

export const MARBLE_LABEL_MAX = 20;
export const MARBLE_RULE_NAMES = {
  get first() { return t('games.rules.first'); },
  get last() { return t('games.rules.last'); },
  get all() { return t('games.rules.all'); },
};

export default {
  type: 'marble',
  get name() { return t('games.names.marble'); },
  emoji: '🎱',
  // 참가자 = 올린 사람(출발 누르는 사람) 하나. 다른 사람은 구경해요(구슬은 항목이라 참가와 무관).
  minPlayers: 1,
  maxPlayers: 1,
  dmOk: false,
  referee: 'none',
  simultaneous: false,
  turnMs: 60000,
  hideTimer: true,
  revealSeed: 'start',
  lockedRun: true,
  get openLabel() { return t('games.pill.marbleOpen'); },
  // 준비 카드는 30분 동안 출발하지 않으면 서버가 저절로 취소해요(marble.md 1절, 씨앗 공개).
  openTtlMs: 30 * 60e3,

  configProblem(config, tr = t) {
    if (config == null || typeof config !== 'object' || Array.isArray(config)) return tr('games.problem.common.settings', { name: tr('games.names.marble') });
    if (!Number.isSafeInteger(config.count) || config.count < MIN_BALLS || config.count > MAX_BALLS) return tr('games.problem.marble.balls', { min: MIN_BALLS, max: MAX_BALLS });
    if (!MAP_IDS.includes(config.map)) return tr('games.problem.marble.map');
    if (config.rule !== undefined && !RULES.includes(config.rule)) return tr('games.problem.marble.rule');
    if (config.source !== undefined && config.source !== 'room' && config.source !== 'custom') return tr('games.problem.marble.source');
    if (config.simVersion !== undefined && config.simVersion !== SIM_VERSION) return tr('games.problem.marble.update');
    if (config.mapVersion !== undefined && config.mapVersion !== mapInfo(config.map).version) return tr('games.problem.marble.update');
    return null;
  },
  cleanConfig: (config) => ({
    count: config.count, map: config.map, rule: config.rule || 'first', source: config.source === 'room' ? 'room' : 'custom',
    mapVersion: mapInfo(config.map).version, simVersion: SIM_VERSION,
  }),

  // 출발: 끝까지 계산해 순서를 확정(hidden)하고, 화면이 재생할 시간표 길이만 공개해요.
  initial({ config, rand }) {
    const sim = simulate({ map: config.map, n: config.count, rule: config.rule || 'first', rand });
    return {
      phase: 'race',
      state: { leadMs: LEAD_MS, durationMs: sim.durationMs },
      hidden: { order: sim.order, finishMs: sim.finishMs, photo: sim.photo, timeout: sim.timeout, leadChanges: sim.leadChanges },
      deadlineMs: LEAD_MS + sim.durationMs,
    };
  },
  waiting: () => [],
  moveProblem: (g, move, userId, tr = t) => tr('games.problem.marble.noMove'),
  apply: (g) => ({ state: g.state, keepDeadline: true }),
  onDeadline: (g) => ({ phase: 'done', state: g.state, result: g.hidden }),
  // 출발 뒤 나가도 경주는 그대로(결과가 이미 정해짐)
  onLeave: (g) => ({ state: g.state, keepDeadline: true }),
  publicView: (state) => state,
  privateView: () => null,

  // 잠긴 본문: 제목 + 항목 글자 + (방 사람이면) 항목별 사용자 번호(내 구슬 강조)
  contentProblem(content, tr = t) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return tr('games.problem.common.titleMax', { max: 60 });
    const labels = content?.labels;
    if (!Array.isArray(labels) || labels.length < MIN_BALLS || labels.length > MAX_BALLS) return tr('games.problem.marble.balls', { min: MIN_BALLS, max: MAX_BALLS });
    if (!labels.every((l) => typeof l === 'string' && l.trim() && l.trim().length <= MARBLE_LABEL_MAX)) return tr('games.problem.common.itemLen', { max: MARBLE_LABEL_MAX });
    if (content.people !== undefined && (!Array.isArray(content.people) || content.people.length !== labels.length || !content.people.every((id) => id === null || (Number.isSafeInteger(id) && id > 0)))) return tr('games.problem.marble.people');
    if (content.config && content.config.count !== labels.length) return tr('games.problem.common.itemMismatch');
    return null;
  },
  cleanContent: (content) => ({
    title: String(content?.title ?? '').trim(), labels: content.labels.map((l) => l.trim()),
    ...(Array.isArray(content.people) ? { people: content.people.slice() } : {}),
  }),
  plainText: (content, tr = t) => {
    const labels = content.labels || [];
    const list = labels.length > 6 ? tr('games.plain.more', { list: labels.slice(0, 6).join(' · '), n: labels.length - 6 }) : labels.join(' · ');
    return `🎱 ${tr('games.names.marble')}${content.title ? `: ${content.title}` : ''}${list ? ` / ${list}` : ''}`;
  },
};

// 핀볼 구슬 경주(바로 결정 묶음) 규칙 모듈(marble.md). 항목(사람·직접 쓴 글) 하나가 이름 붙은 구슬 하나예요.
// - 올리면 '준비' 카드(모집 상태, 올린 사람 혼자 참가자)이고, 올린 사람이 [출발]을 누르면 그 앱이 salt 를 보태 시작해요.
// - 시작하면 서버가 씨앗으로 경주를 끝까지 계산해(marble/engine.mjs) 순서를 확정하고 hidden(서버만)에 둬요.
//   씨앗·salt 는 출발 때 공개(revealSeed 'start')해 모든 화면이 같은 경주를 직접 굴려요. 결과 카드는 마감(endsAt)에 실어요(스포일러 방지).
// - 마감(deadlineMs) = 재생 여유(LEAD_MS) + 재생 시간표 길이(슬로모션·2배속 포함). 마감이 되면 결과(result)를 공개해요.
// - 출발한 경주는 취소·여기서 끝내기를 할 수 없어요(lockedRun, 결과가 이미 정해짐). 방을 나간 사람의 구슬도 끝까지 달려요.
// - 준비 카드가 30분 동안 출발하지 않으면 서버가 저절로 취소해요(openTtlMs).
// - 항목 글자는 잠긴 본문(labels, people)에만 있고, 서버는 개수(config.count)·맵·규칙만 알아요.
// 이 파일의 사본이 server/src/games/marble.mjs·server/test/support/games/marble.mjs 에 있어요. 고치면 함께 맞춰요.
import { LEAD_MS, MAX_BALLS, MIN_BALLS, RULES, SIM_VERSION, simulate } from './marble/engine.mjs';
import { MAP_IDS, mapInfo } from './marble/maps.mjs';

export const MARBLE_LABEL_MAX = 20;
export const MARBLE_RULE_NAMES = { first: '1등만', last: '꼴등 뽑기', all: '전체 순서' };

export default {
  type: 'marble',
  name: '핀볼 경주',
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
  openLabel: '준비',
  // 준비 카드는 30분 동안 출발하지 않으면 서버가 저절로 취소해요(marble.md 1절, 씨앗 공개).
  openTtlMs: 30 * 60e3,

  configProblem(config) {
    if (config == null || typeof config !== 'object' || Array.isArray(config)) return '핀볼 경주 설정을 확인해 주세요.';
    if (!Number.isSafeInteger(config.count) || config.count < MIN_BALLS || config.count > MAX_BALLS) return `구슬은 ${MIN_BALLS}~${MAX_BALLS}개로 정해 주세요.`;
    if (!MAP_IDS.includes(config.map)) return '맵을 골라 주세요.';
    if (config.rule !== undefined && !RULES.includes(config.rule)) return '순위 규칙을 확인해 주세요.';
    if (config.source !== undefined && config.source !== 'room' && config.source !== 'custom') return '항목 종류를 확인해 주세요.';
    if (config.simVersion !== undefined && config.simVersion !== SIM_VERSION) return '앱을 업데이트하면 이 경주를 열 수 있어요.';
    if (config.mapVersion !== undefined && config.mapVersion !== mapInfo(config.map).version) return '앱을 업데이트하면 이 경주를 열 수 있어요.';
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
  moveProblem: () => '경주 중에는 할 수 있는 행동이 없어요.',
  apply: (g) => ({ state: g.state, keepDeadline: true }),
  onDeadline: (g) => ({ phase: 'done', state: g.state, result: g.hidden }),
  // 출발 뒤 나가도 경주는 그대로(결과가 이미 정해짐)
  onLeave: (g) => ({ state: g.state, keepDeadline: true }),
  publicView: (state) => state,
  privateView: () => null,

  // 잠긴 본문: 제목 + 항목 글자 + (방 사람이면) 항목별 사용자 번호(내 구슬 강조)
  contentProblem(content) {
    const title = String(content?.title ?? '').trim();
    if (title.length > 60) return '제목은 60자까지 쓸 수 있어요.';
    const labels = content?.labels;
    if (!Array.isArray(labels) || labels.length < MIN_BALLS || labels.length > MAX_BALLS) return `구슬은 ${MIN_BALLS}~${MAX_BALLS}개로 정해 주세요.`;
    if (!labels.every((l) => typeof l === 'string' && l.trim() && l.trim().length <= MARBLE_LABEL_MAX)) return `항목은 1~${MARBLE_LABEL_MAX}자로 입력해 주세요.`;
    if (content.people !== undefined && (!Array.isArray(content.people) || content.people.length !== labels.length || !content.people.every((id) => id === null || (Number.isSafeInteger(id) && id > 0)))) return '항목의 사람을 확인해 주세요.';
    if (content.config && content.config.count !== labels.length) return '항목 수가 맞지 않아요.';
    return null;
  },
  cleanContent: (content) => ({
    title: String(content?.title ?? '').trim(), labels: content.labels.map((l) => l.trim()),
    ...(Array.isArray(content.people) ? { people: content.people.slice() } : {}),
  }),
  plainText: (content) => {
    const labels = content.labels || [];
    const list = labels.length > 6 ? `${labels.slice(0, 6).join(' · ')} 외 ${labels.length - 6}개` : labels.join(' · ');
    return `🎱 핀볼 경주${content.title ? `: ${content.title}` : ''}${list ? ` / ${list}` : ''}`;
  },
};

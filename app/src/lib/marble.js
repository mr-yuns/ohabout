// 핀볼 구슬 경주의 화면 공용 규칙(Mac components/MarbleRace.jsx·폰 ui/MarbleFull.jsx 가 같이 씀). 그리기는 lib/marbleView.js.
// - 경주 계산: 출발 때 공개된 씨앗·salt 로 엔진(core/games/marble/engine.mjs)을 한 번 끝까지 돌려 그리기 기록을 만들어 둬요(loadRace: 화면 밖 일꾼, raceOf: 이 자리).
//   서버와 같은 엔진·같은 뽑기라 같은 궤적·같은 순위예요. 끝나면 서버 결과와 맞춰 "공정성 확인됨 ✓"(lib/games.js fairness).
// - 재생 시각: 서버가 시작을 확정한 시각(startedAt) + 여유(state.leadMs)가 재생 0초예요. 내 시계와 서버 시계 차이는 시간 맞추기(syncClock)로 보정해요.
//   늦게 들어와도 "지금 시각"으로 그릴 프레임을 바로 구해 지금 위치부터 보여요(기록이 있어 따로 따라잡을 계산이 없음).
import { MAX_BALLS, MIN_BALLS, PRE_STEPS, frameAtMs, msAtStep } from '../../core/games/marble/engine.mjs';
import { getMap } from '../../core/games/marble/maps.mjs';
import { MAPS, MARBLE_RULE_NAMES, mapInfo } from './gameNames.js';
import { distinctInitials } from './format.js';
import { runGameWork } from './gameWork.js';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';
import { computeRace, raceInput } from './raceCalc.js';

export { MAPS, mapInfo, MARBLE_RULE_NAMES };
export const MARBLE_LEVELS = tTable('games.marble.level', { 1: 'l1', 2: 'l2', 3: 'l3', 4: 'l3', 5: 'l5' });
// 맵별 대략 시간(엔진으로 12명·씨앗 여러 개를 돌려 잰 끝 도착 시간, STAGE3.md)
export const MARBLE_SECONDS = { grove: 16, doors: 25, stairs: 30, bubbles: 16, hourglass: 21 };

/** 같은 이름이 여럿이면 뒤에 번호를 붙여요("지영", "지영 2") */
export function numberedLabels(names) {
  const seen = new Map();
  return names.map((raw) => {
    const name = String(raw || '').trim();
    const k = (seen.get(name) || 0) + 1;
    seen.set(name, k);
    return k > 1 ? `${name} ${k}`.slice(0, 20) : name;
  });
}
/**
 * 구슬 글자: 이름의 첫 글자(번호를 뗀). 첫 글자가 겹치면 구분 글자 규칙(format.js distinctInitials)을 따라
 * 여러 낱말 이름은 대화 얼굴과 같은 한 글자('회사 직원' → '직'), 한 낱말 이름은 두 글자('하린'), 번호가 붙은 같은 이름은 글자 + 번호('지2').
 */
export function ballLetters(labels) {
  const plain = labels.map((l) => String(l).replace(/\s+\d+$/, ''));
  const base = plain.map((l) => [...l][0] || '?');
  const count = new Map();
  for (const b of base) count.set(b, (count.get(b) || 0) + 1);
  const words = distinctInitials(plain);
  return labels.map((l, i) => {
    if (count.get(base[i]) < 2) return base[i];
    const num = /\s(\d+)$/.exec(l)?.[1];
    if (num) return `${base[i]}${num}`;
    if (/\s/.test(plain[i])) return words.get(plain[i]) || base[i];
    return [...plain[i]].slice(0, 2).join('');
  });
}

/** 카드 머리 아래 한 줄: "회전문 · 보통 · 약 25초 · 1등만" */
export function marbleMapLine(config) {
  const m = mapInfo(config?.map);
  if (!m) return '';
  return t('games.marble.mapLine', { map: m.name, level: MARBLE_LEVELS[m.level], sec: MARBLE_SECONDS[m.id], rule: MARBLE_RULE_NAMES[config.rule] || t('games.marble.ruleFirst') });
}

/** 맵 이름을 뺀 나머지 줄("보통 · 약 25초 · 1등만"): 맵 고르기 칸의 이름 아래 글 */
export function marbleMapDetail(config) {
  const m = mapInfo(config?.map);
  if (!m) return '';
  return t('games.marble.mapDetail', { level: MARBLE_LEVELS[m.level], sec: MARBLE_SECONDS[m.id], rule: MARBLE_RULE_NAMES[config.rule] || t('games.marble.ruleFirst') });
}

// ── 경주 계산(한 번만): 게임 번호 + 씨앗 + salt + 설정이 같으면 같은 기록을 다시 써요.
// 화면은 loadRace(일꾼에서 계산, lib/gameWork.js)로 미리 받아 두고 peekRace 로 꺼내 써요. 메인 스레드에서 끝까지 굴리면
// 경주 하나에 수십~수백 ms 동안 앱 전체가 멈춰요(30개·느린 기기). raceOf 는 시험·설정 창 미리보기처럼 바로 필요한 곳만 써요.
const races = new Map();
const loading = new Map(); // 열쇠 → 계산 중인 Promise
const raceSubs = new Set();
export function raceKey(game) {
  const c = game?.config || {};
  return `${game?.id}:${game?.seed}:${game?.salt}:${c.map}:${c.count}:${c.rule}`;
}
const canRace = (game) => !!game?.seed && !!game.startedAt && game.type === 'marble';
const RACES_KEEP = 4;
function keep(key, game, { sim, simMs }) {
  const c = game.config;
  const race = { key, map: getMap(c.map), sim, rec: sim.rec, n: c.count, rule: c.rule || 'first', gateMs: msAtStep(sim.rec, 0), simMs };
  races.set(key, race);
  // 오래 쓰지 않은 경주 기록부터 버려요(한 경주에 수 MB). 꺼낼 때마다 순서를 새로 해(LRU) 보고 있는 경주가 밀려나지 않게 하고,
  // 화면은 받은 경주를 따로 쥐고 있어(useRace) 여기서 버려져도 다시 계산하지 않아요.
  while (races.size > RACES_KEEP) races.delete(races.keys().next().value);
  return race;
}
// 꺼내면 가장 최근으로 옮겨요(LRU)
function touch(key) {
  const race = races.get(key);
  if (race) { races.delete(key); races.set(key, race); }
  return race || null;
}
/**
 * 그리기 기록이 있는 경주(씨앗이 공개된 뒤에만, 이 자리에서 바로 계산). 없으면 null.
 * @returns {{ map, sim, rec, n, rule, gateMs }} gateMs: 재생 시각으로 문이 열리는 때(카운트다운 끝)
 */
export function raceOf(game) {
  if (!canRace(game)) return null;
  const key = raceKey(game);
  return touch(key) || keep(key, game, computeRace(raceInput(game)));
}
/** 이미 계산해 둔 경주(없으면 null, 계산하지 않음) */
export function peekRace(game) {
  return canRace(game) ? touch(raceKey(game)) : null;
}
/** 경주를 화면 밖(일꾼)에서 계산해 둬요. 끝나면 구독자에게 알려요. 같은 경주를 여러 곳이 불러도 한 번만 계산해요. */
export function loadRace(game) {
  if (!canRace(game)) return Promise.resolve(null);
  const key = raceKey(game);
  if (races.has(key)) return Promise.resolve(touch(key));
  if (!loading.has(key)) {
    const job = runGameWork('race', raceInput(game))
      .then((out) => keep(key, game, out))
      .catch(() => keep(key, game, computeRace(raceInput(game)))) // 일꾼 계산이 실패하면 이 자리에서
      .finally(() => { loading.delete(key); for (const fn of raceSubs) fn(); });
    loading.set(key, job);
  }
  return loading.get(key);
}
/** 경주 계산이 끝날 때마다 불러요(화면 다시 그리기) */
export function onRaces(fn) { raceSubs.add(fn); return () => raceSubs.delete(fn); }
/** 시안·시험용: 씨앗 없이 아무 값으로 경주를 만들어요(설정 창 맵 미리보기 등) */
export function demoRace(mapId, n, seed = '0'.repeat(63) + '1', rule = 'first') {
  return raceOf({ id: 0, type: 'marble', seed, salt: 'demo-salt', startedAt: 'x', config: { map: mapId, count: n, rule } });
}

// ── 시간 맞추기(서버 시계와 내 시계 차이)
let offset = 0;
let synced = null;
/** 서버 시각 기준의 지금(ms) */
export const serverNow = () => Date.now() + offset;
/** 시간 맞추기: /api/games/clock 를 세 번 재서 왕복이 가장 짧은 것의 가운데로 차이를 정해요(10분마다 다시). */
export function syncClock(api) {
  if (synced && Date.now() - synced.at < 600000) return synced.promise;
  const promise = (async () => {
    let best = null;
    for (let k = 0; k < 3; k++) {
      const t0 = Date.now();
      try {
        const out = await api('GET', '/api/games/clock');
        const t1 = Date.now();
        if (Number.isFinite(out?.now) && (!best || t1 - t0 < best.rtt)) best = { rtt: t1 - t0, off: out.now - (t0 + t1) / 2 };
      } catch { break; }
    }
    if (best) offset = Math.round(best.off);
    return offset;
  })();
  synced = { at: Date.now(), promise };
  return promise;
}
export const _setClockOffset = (ms) => { offset = ms; };

/** 재생 0초의 서버 시각(ms) */
export const playOrigin = (game) => Date.parse(game.startedAt) + (game.state?.leadMs ?? 600);
/** 지금 재생 시각(ms). 카운트다운 전이면 음수 */
export const liveMs = (game, now = serverNow()) => now - playOrigin(game);

/** 고를 수 있는 빠르기와, 판을 누르고 있는 동안의 빠르기(구슬 경주 창·폰 전체 화면) */
export const SPEEDS = [1, 2, 4];
export const HOLD_SPEED = 3;
/** 기록이 끝나는 재생 시각(ms). 소수로 두면 셈이 어긋나 마지막 장면에 못 미치는 경주가 있어서(결과가 안 나와요) 올림해요 */
export const recEndMs = (rec) => Math.ceil((rec.ticks[rec.frames - 1] * 1000) / 245760);

/**
 * 재생 시계(화면과 떼어 낸 계산, MarbleRace.jsx usePlayback 이 씀).
 * mode 'live': 서버 시각 기준 지금 위치(늦게 들어와도 지금부터). 150ms 넘게 어긋나면 순간 이동 대신 ±5% 빠르기로 따라잡아요(2초 넘으면 바로).
 * mode 'replay': 내 화면에서만 보는 자리(처음부터 다시, 빨리 보기). 다른 사람 화면과 무관해요.
 * 빠르기(1×·2×·4×)와 누르고 있기(3×)는 보는 속도만 바꿔요. 결과는 이미 정해져 있어 그대로예요.
 * 실시간으로 보다가 빠르게 하면 그 자리에서 '내 화면' 보기로 바뀌고, live() 로 다시 모두와 같은 자리로 돌아가요.
 * @param {{ live: () => number, end?: () => number, now?: () => number }} o live: 지금 실시간 재생 시각(ms), end: 기록 끝(ms), now: 내 시계(ms)
 */
export function createPlayClock({ live, end = () => Infinity, now = () => performance.now() }) {
  const s = { mode: 'live', at: 0, from: 0, shown: null, rate: 1, hold: false };
  const rateOf = () => (s.hold ? Math.max(HOLD_SPEED, s.rate) : s.rate);
  const own = () => Math.min(end(), s.from + (now() - s.at) * rateOf());
  // 빠르기를 바꿀 때 보는 자리가 튀지 않게 지금 자리에서 다시 셈해요. 실시간이면 '내 화면' 보기로 바뀌어요.
  const rebase = () => {
    const pos = s.mode === 'replay' ? own() : (s.shown ?? live());
    s.mode = 'replay'; s.from = pos; s.at = now(); s.shown = null;
  };
  return {
    ms(dt = 0) {
      if (s.mode === 'replay') return own();
      const target = live();
      if (s.shown == null || Math.abs(target - s.shown) > 2000) s.shown = target;
      else {
        s.shown += dt * 1000;
        const err = target - s.shown;
        if (Math.abs(err) > 150) s.shown += Math.max(-dt * 50, Math.min(dt * 50, err));
        else s.shown += err * Math.min(1, dt * 2);
      }
      return s.shown;
    },
    live() { Object.assign(s, { mode: 'live', at: 0, from: 0, shown: null, rate: 1, hold: false }); },
    replay(from = 0) { s.mode = 'replay'; s.at = now(); s.from = from; s.shown = null; },
    setSpeed(n) {
      if (!SPEEDS.includes(n) || n === s.rate) return;
      if (s.mode === 'replay' || n !== 1 || s.hold) rebase();
      s.rate = n;
    },
    hold(on) {
      if (!!on === s.hold) return;
      if (s.mode === 'replay' || on) rebase();
      s.hold = !!on;
    },
    get mode() { return s.mode; },
    get speed() { return s.rate; },
    get holding() { return s.hold; },
    /** 지금 보는 빠르기(누르고 있으면 3배 이상) */
    get rate() { return rateOf(); },
  };
}

/**
 * 프레임(소수)의 순위·진행: 도착한 구슬(도착 순) 다음 아직 달리는 구슬(더 내려간 순).
 * @returns {{ order: number[], done: boolean[], progress: number[], finished: number, step: number }}
 */
export function standingsAt(race, frame) {
  const { rec, map, n } = race;
  const f = Math.max(0, Math.min(rec.frames - 1, Math.floor(frame)));
  const step = f * rec.stride - PRE_STEPS;
  const gate = map.def.gateY; const fin = map.def.finishY;
  const done = []; const progress = []; const ys = [];
  for (let i = 0; i < n; i++) {
    const y = rec.pos[(f * n + i) * 3 + 1];
    ys.push(y);
    done.push(rec.finStep[i] >= 0 && rec.finStep[i] <= step);
    progress.push(Math.max(0, Math.min(1, (y - gate) / (fin - gate))));
  }
  const arrived = []; const running = [];
  for (let i = 0; i < n; i++) (done[i] ? arrived : running).push(i);
  arrived.sort((a, b) => rec.fin[a] - rec.fin[b] || race.sim.order.indexOf(a) - race.sim.order.indexOf(b));
  running.sort((a, b) => ys[b] - ys[a] || a - b);
  return { order: arrived.concat(running), done, progress, finished: arrived.length, step };
}
export { frameAtMs, msAtStep };

/** 결과 시각 글: 1등은 "0:13.42", 나머지는 "+0.97초" */
export function finishText(ms, firstMs) {
  if (ms == null) return t('games.marble.didNotFinish');
  if (firstMs == null || ms === firstMs) { const s = ms / 1000; const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`; }
  return t('games.marble.behind', { s: ((ms - firstMs) / 1000).toFixed(2) });
}
/** 결과 한 줄(카드 읽기·모아 보기): "1등 쌀국수", "꼴등 도윤", "1등 쌀국수 · 2등 라멘 …" */
export function marbleResultText(game, labels = []) {
  const r = game?.result;
  if (!r?.order) return r?.stopped ? t('games.result.stopped') : '';
  const name = (i) => labels[i] ?? t('games.marble.ballN', { n: i + 1 });
  const rule = game.config?.rule || 'first';
  if (rule === 'last') return t('games.marble.resultLast', { name: name(r.order[r.order.length - 1]) });
  if (rule === 'all') return r.order.slice(0, 3).map((i, k) => t('games.marble.resultPlace', { n: k + 1, name: name(i) })).join(' · ') + (r.order.length > 3 ? ' …' : '');
  return t('games.marble.resultFirst', { name: name(r.order[0]) });
}

/**
 * 설정 창 값 → 올릴 game 요청 조각. source 'room': 사람(번호), 'custom': 직접 쓴 항목.
 * @returns {{ error } | { labels, people?, config }}
 */
export function marbleItems({ source, people = [], nameOf, text = '', splitItems }) {
  const custom = source !== 'room';
  const names = custom ? splitItems(text) : people.map(nameOf);
  if (names.length < MIN_BALLS) return { error: t('games.marble.tooFew', { min: MIN_BALLS }) };
  if (names.length > MAX_BALLS) return { error: t('games.marble.tooMany', { max: MAX_BALLS }) };
  if (names.some((l) => l.length > 20)) return { error: t('games.err.itemLen') };
  const labels = numberedLabels(names);
  return { labels, ...(custom ? {} : { people: people.slice() }) };
}

/** 지난번에 고른 맵(이 기기, 기본 산들 핀숲) */
export function lastMap() {
  try { return mapInfo(globalThis.localStorage?.getItem('ohabout.marble.map'))?.id || 'grove'; } catch { return 'grove'; }
}
export function rememberMap(id) {
  try { globalThis.localStorage?.setItem('ohabout.marble.map', id); } catch { /* 저장 못 해도 괜찮아요 */ }
}

/** 경주 화면의 읽기 한 줄(3초마다): "선두 하린, 2위 준호, 3위 태오. 서연님 5위" */
export function standingsLine(st, labels, meIndex = -1) {
  const name = (i) => labels[i] ?? t('games.marble.ballN', { n: i + 1 });
  const head = st.order.slice(0, 3).map((i, k) => (k === 0 ? t('games.marble.lead', { name: name(i) }) : t('games.marble.rank', { n: k + 1, name: name(i) }))).join(', ');
  const me = meIndex >= 0 ? st.order.indexOf(meIndex) : -1;
  return me >= 3 ? t('games.marble.mine', { head, name: name(meIndex), n: me + 1 }) : head;
}

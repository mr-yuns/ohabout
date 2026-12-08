// 구슬 경주 맵 다섯 개(공용 데이터, marble.md 3장). Mac·폰·서버가 같은 판으로 같은 경주를 굴려요.
// - 세계 좌표: 판 너비 400(벽 중심 x=8·392), 아래로 y 증가, 공 반지름 7. 출발 문 y=150, 결승선 아래 190에 받침.
// - 엔진(engine.mjs)은 여기서 만든 정수 판(Q16 = 1/65536 단위)만 써요. 화면(lib/marbleView.js)은 같은 판의 실수 좌표(world)를 그려요.
// - 맵을 만드는 계산은 사칙연산·Math.round 만 써요(기기마다 같은 값). Math.hypot·Math.sin 은 쓰지 않아요.
// - 맵 규칙(3.6): 모든 틈은 공 지름 14보다 넓게(되도록 22 이상), 범퍼 사이는 70 이상. 바꾸면 그 맵의 version 을 올려요(예전 경주 다시 보기).
// 이 파일의 사본이 server/src/games/marble/·server/test/support/games/marble/ 에 있어요. 고치면 함께 맞춰요.
import { t } from '../../i18n/index.mjs';
import { isin, icos } from './trig.mjs';

export const W = 400;
export const BALL_R = 7;
export const Q = 65536; // 길이 단위: 1/65536
export const CELL = 48; // 넓은 단계 격자(세계 단위)
const q = (v) => Math.round(v * Q);

// 회전체 각: 한 바퀴 2^24. 회전 속도(rad/s)를 간격(1/240초)당 각으로 바꿔 둬요(사칙연산만이라 기기마다 같음).
export const ANG_TURN = 16777216;
const angPerStep = (omega) => Math.round((omega * ANG_TURN) / (2 * Math.PI * 240));
// 닿은 점의 표면 속도(ω × r): 간격당 라디안 × 2^20
const radPerStepQ20 = (omega) => Math.round((omega * 1048576) / 240);

function isqrt(n) {
  if (n <= 0) return 0;
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}
export { isqrt };

class Builder {
  constructor(def) {
    this.def = def;
    this.segs = []; this.circles = []; this.spinners = []; this.labels = []; this.gates = [];
  }
  /** 선(벽·비탈·튕김판). t: 두께 반지름, e: 반발(1000 = 1), kick: 튕김 세기(세계 단위/초) */
  seg(x1, y1, x2, y2, o = {}) {
    const s = { x1, y1, x2, y2, t: o.t ?? 3, e: o.e ?? 300, kind: o.kind || 'wall', kick: o.kick || 0 };
    (o.gate ? this.gates : this.segs).push(s);
    return s;
  }
  /** 비탈 선반: 0~1 사이 구멍 [u1, u2] 들을 빼고 이어 그려요 */
  shelf(xa, ya, xb, yb, holes = [], o) {
    let u = 0;
    const at = (k) => [xa + (xb - xa) * k, ya + (yb - ya) * k];
    for (const [h1, h2] of holes) { const a = at(u); const b = at(h1); this.seg(a[0], a[1], b[0], b[1], o); u = h2; }
    const a = at(u); const b = at(1); this.seg(a[0], a[1], b[0], b[1], o);
  }
  pin(x, y, r = 4, o = {}) { this.circles.push({ x, y, r, e: o.e ?? 450, kind: 'pin', kick: 0 }); }
  bumper(x, y, r, kick, kind = 'bumper') { this.circles.push({ x, y, r, e: 900, kind, kick }); }
  /** 회전체: 가운데(cx, cy), 날 길이 len, 회전 rad/s(양수 = 시계 방향), arms: 가운데를 지나는 날 수(1 = 외날 막대, 2 = 십자, 3 = 여섯 갈래), phase: 처음 각(rad) */
  spinner(cx, cy, len, omega, arms = 1, phase = 0) { this.spinners.push({ cx, cy, len, omega, arms, phase, t: 4, e: 400 }); }
  /** 판에 그려 넣는 짧은 이름표. 글자는 그리는 순간의 언어로 풀어요(만들어 둔 판은 그대로 다시 써서 미리 풀면 언어를 바꿔도 안 바뀌어요). */
  label(y, key) { const id = this.def.id; this.labels.push({ y, get text() { return t(`games.maps.${id}.labels.${key}`); } }); }
  walls() { this.seg(8, 0, 8, this.def.H); this.seg(392, 0, 392, this.def.H); }
}

/* 다섯 맵. 이름·성격·구성은 marble.md 3장과 같아요(시안 엔진의 판을 맵 규칙에 맞게 조금 고쳤어요). */
export const MAPS = [
  {
    id: 'grove', version: 1, level: 1, hue: 'blue', tone: 0,
    H: 1680, gateY: 150, finishY: 1470,
    build(b) {
      b.walls();
      b.seg(8, 175, 150, 262); b.seg(392, 175, 250, 262);
      b.label(300, 'pins');
      for (let row = 0, y = 300; y <= 1180; row++, y += 34) {
        if (row % 2 === 0) for (let k = 0; k < 8; k++) b.pin(46 + k * 44, y, 4);
        else for (let k = 0; k < 7; k++) b.pin(68 + k * 44, y, 4);
      }
      b.label(1220, 'funnel');
      b.seg(8, 1230, 160, 1380); b.seg(392, 1230, 240, 1380);
      b.pin(200, 1300, 7);
      b.seg(8, 1658, 392, 1658);
    },
  },
  {
    id: 'doors', version: 1, level: 2, hue: 'green', tone: 1,
    H: 2290, gateY: 150, finishY: 2080,
    build(b) {
      b.walls();
      b.seg(8, 190, 300, 250); b.seg(392, 318, 100, 378);
      b.label(480, 'row');
      b.spinner(95, 540, 88, 2.0, 2, 0.3); b.spinner(200, 540, 88, -2.0, 2, 0.9); b.spinner(305, 540, 88, 2.0, 2, 0.1);
      for (let x = 40; x <= 360; x += 40) b.pin(x, 650, 4);
      for (let x = 60; x <= 340; x += 40) b.pin(x, 690, 4);
      b.label(740, 'first');
      b.seg(8, 760, 165, 850); b.seg(392, 760, 235, 850);
      b.spinner(200, 878, 62, 3.2, 1);
      b.label(960, 'bigCross');
      b.spinner(130, 1060, 150, 1.4, 2); b.spinner(270, 1270, 150, -1.4, 2, 0.4);
      b.seg(392, 990, 330, 1030); b.seg(8, 1180, 70, 1220); b.seg(392, 1350, 320, 1390);
      for (let row = 0, y = 1450; y <= 1720; row++, y += 36) {
        const off = row % 2 ? 23 : 0;
        for (let x = 34 + off; x <= 370; x += 46) b.pin(x, y, 4);
      }
      b.label(1770, 'second');
      b.seg(8, 1780, 162, 1900); b.seg(392, 1780, 238, 1900);
      b.spinner(200, 1934, 70, -2.6, 3);
      b.seg(8, 2268, 392, 2268);
    },
  },
  {
    id: 'stairs', version: 1, level: 3, hue: 'amber', tone: 2,
    H: 2590, gateY: 150, finishY: 2380,
    build(b) {
      b.walls();
      for (let k = 0; k < 7; k++) {
        const y0 = 230 + k * 285;
        if (k === 0) b.label(y0 - 40, 'steps');
        if (k % 2 === 0) {
          b.shelf(8, y0, 322, y0 + 64, [[0.46, 0.535]]);
          b.pin(8 + 314 * 0.74, y0 + 64 * 0.74 - 26, 5);
        } else {
          b.shelf(392, y0, 78, y0 + 64, [[0.46, 0.535]]);
          b.pin(392 - 314 * 0.74, y0 + 64 * 0.74 - 26, 5);
        }
      }
      b.label(2100, 'funnel');
      b.seg(8, 2140, 165, 2280); b.seg(392, 2140, 235, 2280);
      b.seg(8, 2568, 392, 2568);
    },
  },
  {
    id: 'bubbles', version: 1, level: 3, hue: 'purple', tone: 3,
    H: 2070, gateY: 150, finishY: 1860,
    build(b) {
      b.walls();
      b.seg(8, 175, 120, 240); b.seg(392, 175, 280, 240);
      b.label(290, 'bubbles');
      const bub = [[120, 340], [280, 340], [200, 480], [80, 610], [320, 610], [200, 745], [130, 885], [270, 885]];
      for (const [x, y] of bub) b.bumper(x, y, 24, 300, 'bubble');
      for (let row = 0, y = 410; y <= 960; row++, y += 70) {
        for (let x = 40 + (row % 2 ? 40 : 0); x <= 372; x += 80) {
          if (bub.every(([bx, by]) => (bx - x) * (bx - x) + (by - y) * (by - y) > 44 * 44)) b.pin(x, y, 4);
        }
      }
      b.label(990, 'springs');
      b.seg(8, 990, 92, 1080, { kind: 'kicker', kick: 280, e: 800, t: 4 });
      b.seg(392, 990, 308, 1080, { kind: 'kicker', kick: 280, e: 800, t: 4 });
      b.label(1150, 'dots');
      for (let row = 0, y = 1170; y <= 1530; row++, y += 72) {
        const off = row % 2 ? 35 : 0;
        for (let x = 60 + off; x <= 345; x += 70) b.bumper(x, y, 10, 220, 'badge');
      }
      b.seg(8, 1610, 162, 1750); b.seg(392, 1610, 238, 1750);
      b.bumper(200, 1650, 20, 200, 'bubble');
      b.seg(8, 2048, 392, 2048);
    },
  },
  {
    id: 'hourglass', version: 1, level: 5, hue: 'coral', tone: 4,
    H: 2850, gateY: 150, finishY: 2640,
    build(b) {
      b.walls();
      b.seg(8, 175, 150, 240); b.seg(392, 175, 250, 240);
      for (let row = 0, y = 280; y <= 690; row++, y += 38) {
        const off = row % 2 ? 24 : 0;
        for (let x = 34 + off; x <= 370; x += 48) b.pin(x, y, 4);
      }
      b.label(730, 'hourglass');
      b.seg(8, 760, 186, 1010); b.seg(392, 760, 214, 1010);
      b.seg(186, 1010, 186, 1040); b.seg(214, 1010, 214, 1040);
      b.spinner(200, 952, 46, 4.2, 1);
      b.label(1240, 'rebound');
      b.seg(8, 1300, 170, 1440); b.seg(392, 1300, 230, 1440);
      b.bumper(200, 1360, 16, 520, 'boost');
      b.label(1490, 'threeWay');
      b.spinner(200, 1528, 96, 2.4, 1);
      b.seg(140, 1590, 140, 2270); b.seg(260, 1590, 260, 2270);
      for (let y = 1650, i = 0; y < 2200; y += 90, i++) {
        if (i % 2 === 0) b.seg(8, y, 100, y + 30); else b.seg(140, y, 48, y + 30);
      }
      for (let row = 0, y = 1640; y <= 2220; row++, y += 30) {
        const off = row % 2 ? 15 : 0;
        for (let x = 170 + off; x <= 230; x += 30) b.pin(x, y, 4);
      }
      b.spinner(326, 1770, 72, -2.2, 2); b.spinner(326, 2030, 72, 2.2, 2, 0.5);
      b.seg(8, 2340, 165, 2500); b.seg(392, 2340, 235, 2500);
      b.seg(8, 2828, 392, 2828);
    },
  },
];
// 이름·짧은 이름·소개·구성은 사전에서 읽을 때 풀어요(모듈을 읽을 때 풀면 언어를 바꿔도 안 바뀌어요).
const PART_KEYS = { grove: ['pins', 'fork', 'funnel'], doors: ['slopes', 'cross', 'single', 'bigCross'], stairs: ['shelves', 'shortcuts', 'hooks', 'funnel'], bubbles: ['bumpers', 'springs', 'dot', 'fork'], hourglass: ['pins', 'neck', 'rebound', 'threeWay'] };
for (const def of MAPS) {
  for (const k of ['name', 'short', 'tagline']) Object.defineProperty(def, k, { enumerable: true, get: () => t(`games.maps.${def.id}.${k}`) });
  Object.defineProperty(def, 'parts', { enumerable: true, get: () => PART_KEYS[def.id].map((k) => t(`games.maps.${def.id}.parts.${k}`)) });
}
export const MAP_IDS = MAPS.map((m) => m.id);
export const mapInfo = (id) => MAPS.find((m) => m.id === id) || null;

/**
 * 판을 만들어요(한 번 만들어 두고 다시 써요). 돌려주는 것:
 *   world: 실수 좌표 판(그리기용) { segs, circles, spinners, labels, gates }
 *   segs/circles/spinners: 엔진용 정수 판(Q16), grid: 격자 칸별 { s: [선 번호], c: [원 번호] }
 */
const cache = new Map();
export function getMap(id) {
  if (cache.has(id)) return cache.get(id);
  const def = mapInfo(id);
  if (!def) throw new Error('알 수 없는 맵이에요.'); // hangul-ok: internal error text, never shown to users
  const b = new Builder(def);
  def.build(b);
  if (!b.gates.length) b.seg(8, def.gateY, 392, def.gateY, { gate: true });
  const intSeg = (s) => {
    const ax = q(s.x1); const ay = q(s.y1); const bx = q(s.x2); const by = q(s.y2);
    const dx = bx - ax; const dy = by - ay;
    const len = isqrt(dx * dx + dy * dy) || 1;
    return { ax, ay, len, ux: Math.trunc((dx * 16384) / len), uy: Math.trunc((dy * 16384) / len), r: q(s.t + BALL_R), e: s.e, kick: kickQ(s.kick), kind: s.kind };
  };
  const segs = b.segs.map(intSeg);
  const gates = b.gates.map(intSeg);
  const circles = b.circles.map((c) => ({ x: q(c.x), y: q(c.y), r: q(c.r + BALL_R), e: c.e, kick: kickQ(c.kick), kind: c.kind }));
  const spinners = b.spinners.map((s) => ({
    cx: q(s.cx), cy: q(s.cy), half: q(s.len / 2), r: q(s.t + BALL_R), e: s.e, arms: s.arms,
    a0: Math.round((s.phase * ANG_TURN) / (2 * Math.PI)), da: angPerStep(s.omega), w: radPerStepQ20(s.omega),
    reach: q(s.len / 2 + s.t + BALL_R + 2),
  }));
  // 넓은 단계 격자: 칸마다 닿을 수 있는 선·원 번호(만든 순서 그대로라 기기마다 같아요)
  const cols = Math.ceil(W / CELL) + 1;
  const rows = Math.ceil(def.H / CELL) + 1;
  const grid = Array.from({ length: cols * rows }, () => ({ s: [], c: [] }));
  const pad = BALL_R + 3;
  const put = (x0, y0, x1, y1, key, idx) => {
    const c0 = Math.max(0, Math.floor((x0 - pad) / CELL)); const c1 = Math.min(cols - 1, Math.floor((x1 + pad) / CELL));
    const r0 = Math.max(0, Math.floor((y0 - pad) / CELL)); const r1 = Math.min(rows - 1, Math.floor((y1 + pad) / CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r * cols + c][key].push(idx);
  };
  b.segs.forEach((s, i) => put(Math.min(s.x1, s.x2) - s.t, Math.min(s.y1, s.y2) - s.t, Math.max(s.x1, s.x2) + s.t, Math.max(s.y1, s.y2) + s.t, 's', i));
  b.circles.forEach((c, i) => put(c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r, 'c', i));
  const map = {
    id: def.id, version: def.version, def, H: def.H, gateY: q(def.gateY), finishY: q(def.finishY),
    world: { segs: b.segs, circles: b.circles, spinners: b.spinners, labels: b.labels, gates: b.gates },
    segs, gates, circles, spinners, grid, cols, rows,
  };
  cache.set(id, map);
  return map;
}
function kickQ(kick) { return kick ? Math.round((kick * Q) / 240) : 0; }

/** 회전체 날 방향(정수 표): 간격 step 에서 날 k 의 (cos, sin) × 16384 를 out 에 적어요 */
export function spinnerDir(sp, step, k, out = [0, 0]) {
  const a = sp.a0 + sp.da * step + Math.trunc((k * ANG_TURN) / (2 * sp.arms));
  const idx = Math.floor((((a % ANG_TURN) + ANG_TURN) % ANG_TURN) / 4096);
  out[0] = icos(idx); out[1] = isin(idx);
  return out;
}
/** 그리기용 회전체 각(라디안, 소수 간격도 받음) */
export const spinnerAngle = (sp, step, k) => ((sp.a0 + sp.da * step) / ANG_TURN) * 2 * Math.PI + (k * Math.PI) / sp.arms;

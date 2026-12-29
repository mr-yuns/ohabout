// 구슬 경주 결정론 물리 엔진(공용, marble.md 4·5장). Mac 화면·폰 화면·방 서버(Node)가 같은 코드로 같은 궤적·같은 순위를 내요.
// - 고정 간격 1/240초. 위치·속도·시간은 모두 정수(길이 Q16 = 1/65536 세계 단위, 속도는 간격당 Q16)예요.
//   곱은 2^53 안에서만 하고(범위는 아래 주석), 나눗셈은 Math.trunc 로 잘라요. 32비트를 넘을 수 있는 값에는 >>·| 를 쓰지 않아요.
// - 제곱근은 정수 제곱근(isqrt), 삼각함수는 trig.mjs 의 정수 표만 써요. Math.sin·Math.exp·Math.random 같은 것은 이 폴더에서 쓰지 않아요.
// - 무작위는 받은 rand(random.mjs makeRand: 서버 씨앗 + 시작한 사람 salt 의 HMAC 뽑기)로만: 'slot'(출발 칸 섞기), 'jitter'(출발 흔들림),
//   'nudge'(끼임 풀기), 'tie'(사진 판정). 뽑는 차례도 늘 같아서, 같은 씨앗·같은 항목 수면 어디서 돌려도 같은 경주예요.
// - 재생 시간표(슬로모션·2배속)도 경주 상태만으로 정해(간격마다 배속), 서버 endsAt 과 모든 화면의 "지금 그릴 간격"이 같아요.
// 이 파일의 사본이 server/src/games/marble/·server/test/support/games/marble/ 에 있어요. 고치면 함께 맞추고, 결과가 바뀌면 SIM_VERSION 을 올려요.
import { BALL_R, CELL, Q, getMap, isqrt, spinnerDir } from './maps.mjs';

export const SIM_VERSION = 1;
export const HZ = 240;
export const MAX_BALLS = 30;
export const MIN_BALLS = 2;
export const PRE_STEPS = 720; // 출발 전 3초: 문이 닫힌 채 구슬이 자리 잡고 회전체가 돌아요(카운트다운 3·2·1)
export const LIMIT_STEPS = 150 * HZ; // 출발 뒤 150초가 지나면 아직 달리는 구슬은 더 내려간 순서로 뒤에 놓아요
export const HOLD_STEPS = 216; // 마지막 도착 뒤 0.9초 더 굴려 받침에 모이는 모습까지
export const REC = 2; // 그리기용 기록 간격(2 간격 = 1/120초). 화면은 기록 사이를 보간해요
export const LEAD_MS = 600; // 서버가 시작을 확정한 뒤 재생 시작까지 여유(실시간 이벤트가 닿는 시간)
export const RULES = ['first', 'last', 'all'];

// 시간표: 배속은 1024 = 1배. 진짜 시간 눈금 1 = 1/(240×1024)초(정수로 쌓아요)
export const RATE_ONE = 1024;
const RATE_SLOW = 328; // 0.32배
const RATE_FAST = 2048; // 2배(1등만: 1등 도착 1.6초 뒤부터)
const RATE_RAMP = 11; // 간격마다 바뀌는 배속 한도: 0.4초(96간격)에 걸쳐 0.32↔1 사이를 바꿔요
export const TICKS_PER_SEC = HZ * RATE_ONE; // 245760
export const ticksToMs = (ticks) => Math.ceil((ticks * 1000) / TICKS_PER_SEC);

// 물리 매개변수(marble.md 4.1). 간격당 Q16 으로 바꾼 값
const tr = Math.trunc;
const perStep = (unitsPerSec) => tr((unitsPerSec * Q) / HZ);
const G = 796; // 700/s² → 700·65536/240² = 796.4
const DRAG_DIV = 2000; // 공기 저항 초당 0.12 → 간격당 1/2000
const VMAX = perStep(1100);
const R = BALL_R * Q;
const D = 2 * R;
const E_BALL = 550; // 공끼리 반발(1000 = 1)
const VN_BALL = perStep(30); // 이보다 느리게 부딪치면 공끼리는 튀지 않아요(떨림 방지)
const VN_REST = perStep(40); // 판: 이보다 느리면 튀지 않음
const VN_KICK = perStep(60); // 범퍼·튕김판이 밀어 주는 최소 충돌 속도
const MU = 180; // 쿨롱 마찰 0.18
const NEAR = 190 * Q; // 슬로모션: 결승 190 앞
const STILL_V2 = perStep(10) * perStep(10); // 거의 멈춤(속력 10 미만)
const STILL_STEPS = 288; // 1.2초
const STUCK_STEPS = 720; // 3초 동안
const PROGRESS = 20 * Q; // 20 이상 내려가지 못하면
const HIT_MIN = perStep(40); // 범퍼 번쩍임으로 남길 충돌 세기

/**
 * 경주 하나를 끝까지 계산해요.
 * @param {{ map: string, n: number, rule?: 'first'|'last'|'all', rand: { int(label, n): number, shuffle(label, list): any[] }, record?: boolean }} o
 *   record: 그리기용 기록(REC 간격마다 위치·회전, 범퍼 번쩍임, 시간표)을 함께 돌려줘요(화면). 서버는 끄고 순위만 계산해요.
 * @returns {{ order: number[], finishMs: (number|null)[], photo: number[][], timeout: number[], leadChanges: number, durationTicks: number, durationMs: number, endStep: number, steps: number, rec?: object }}
 *   order: 항목 번호를 순위대로. finishMs: 항목별 출발(문 열림)부터 결승까지 걸린 시간(물리 시간 ms, 못 들어오면 null)
 */
export function simulate({ map: mapId, n, rule = 'first', rand, record = false }) {
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_BALLS) throw new Error('구슬 수가 올바르지 않아요.'); // hangul-ok: internal error text, never shown to users
  if (!RULES.includes(rule)) throw new Error('순위 규칙이 올바르지 않아요.'); // hangul-ok: internal error text, never shown to users
  const m = getMap(mapId);
  const x = new Float64Array(n); const y = new Float64Array(n); const vx = new Float64Array(n); const vy = new Float64Array(n);
  const ang = new Float64Array(n);
  const fin = new Float64Array(n).fill(-1); // 결승을 지난 눈금(간격 × 1024, 간격 안에서 보간). -1 = 아직
  const finStep = new Int32Array(n).fill(-1);
  const still = new Int32Array(n); const best = new Float64Array(n); const bestStep = new Int32Array(n);
  const ord = Array.from({ length: n }, (_, i) => i); // 공끼리 넓은 단계: y 순서(삽입 정렬)

  // 출발 칸: 한 줄 15칸 × 두 줄. 칸 배정은 씨앗으로 섞어 출발 자리 유불리를 이름과 떼어 놓아요(5.2).
  const slotOf = rand.shuffle('slot', Array.from({ length: n }, (_, i) => i));
  for (let i = 0; i < n; i++) {
    const k = slotOf[i]; const row = Math.floor(k / 15);
    const sx = 46 + (k % 15) * 22 + (row % 2 ? 11 : 0);
    const sy = m.def.gateY - 12 - row * 17;
    x[i] = sx * Q + tr(((rand.int('jitter', 301) - 150) * Q) / 100); // ±1.5
    y[i] = sy * Q;
    vx[i] = tr(((rand.int('jitter', 2401) - 1200) * Q) / (100 * HZ)); // ±12/s
    vy[i] = 0;
    ang[i] = rand.int('jitter', 65536); // 처음 회전각(1바퀴 65536)
    best[i] = y[i];
  }

  const segs = m.segs; const circles = m.circles; const spinners = m.spinners; const grid = m.grid; const cols = m.cols; const rows = m.rows;
  const spDir = spinners.map((sp) => Array.from({ length: sp.arms }, () => [0, 0]));
  const cellW = CELL * Q;

  // 기록(그리기용)
  let rec = null;
  if (record) {
    // 처음엔 60초 남짓 자리를 잡고 모자라면 두 배로 늘려요
    rec = { stride: REC, n, frames: 0, pos: new Float32Array(Math.ceil((PRE_STEPS + 60 * HZ) / REC) * n * 3), ticks: [], rates: [], hitsC: new Map(), hitsS: new Map(), slot: slotOf.slice() };
  }
  const hit = (store, idx, step, imp) => {
    if (!rec || imp < HIT_MIN) return;
    let list = store.get(idx);
    if (!list) store.set(idx, (list = []));
    if (list[list.length - 1] !== step) list.push(step);
  };

  // 판에 닿기: 점(cx, cy)에서 반지름 rr 안이면 밀어내고 속도를 고쳐요. vsx·vsy 는 닿은 면의 속도(회전체)
  function contact(i, cx, cy, rr, e, kick, vsx, vsy) {
    const dx = x[i] - cx; const dy = y[i] - cy;
    if (dx >= rr || dx <= -rr || dy >= rr || dy <= -rr) return 0; // |dx|,|dy| < 31 × 65536 → 제곱 합 < 2^53
    const d2 = dx * dx + dy * dy;
    if (d2 >= rr * rr) return 0;
    const d = isqrt(d2);
    let nx; let ny;
    if (d === 0) { nx = 0; ny = -16384; } else { nx = tr((dx * 16384) / d); ny = tr((dy * 16384) / d); }
    const push = rr - d;
    x[i] += tr((nx * push) / 16384); y[i] += tr((ny * push) / 16384);
    // 법선·접선 나누기
    const rvx = vx[i] - vsx; const rvy = vy[i] - vsy;
    const vn = tr((rvx * nx + rvy * ny) / 16384);
    if (vn >= 0) return 0;
    let tx = rvx - tr((vn * nx) / 16384); let ty = rvy - tr((vn * ny) / 16384);
    let nvn = vn < -VN_REST ? tr((-vn * e) / 1000) : 0;
    if (kick && vn < -VN_KICK && nvn < kick) nvn = kick;
    const dvn = nvn - vn;
    const tl2 = tx * tx + ty * ty;
    if (tl2 > 0) {
      const tl = isqrt(tl2);
      if (tl > 0) {
        const f = Math.min(tl, tr((MU * dvn) / 1000));
        tx -= tr((tx * f) / tl); ty -= tr((ty * f) / tl);
      }
    }
    vx[i] = vsx + tx + tr((nx * nvn) / 16384); vy[i] = vsy + ty + tr((ny * nvn) / 16384);
    return -vn;
  }
  // 선분 [a, a + u·len] 의 가장 가까운 점에 닿기
  function seg(i, s) {
    const rx = x[i] - s.ax; const ry = y[i] - s.ay; // < 450 × 65536 → u(16384)와 곱해도 < 2^53
    let along = tr((rx * s.ux + ry * s.uy) / 16384);
    if (along < 0) along = 0; else if (along > s.len) along = s.len;
    return contact(i, s.ax + tr((s.ux * along) / 16384), s.ay + tr((s.uy * along) / 16384), s.r, s.e, s.kick, 0, 0);
  }

  const total = PRE_STEPS + LIMIT_STEPS;
  let step = -PRE_STEPS;
  let finished = 0; let allAt = -1; let endStep = -1;
  let ticks = 0; let rate = RATE_ONE;
  let leader = -1; let leadChanges = 0;
  let firstFin = -1; let lastFin = -1;
  const finOrder = [];
  for (let s = 0; s <= total + HOLD_STEPS; s++, step++) {
    // 1) 힘과 이동
    for (let i = 0; i < n; i++) {
      vy[i] += G;
      vx[i] -= tr(vx[i] / DRAG_DIV); vy[i] -= tr(vy[i] / DRAG_DIV);
      const sp2 = vx[i] * vx[i] + vy[i] * vy[i];
      if (sp2 > VMAX * VMAX) { const sp = isqrt(sp2); vx[i] = tr((vx[i] * VMAX) / sp); vy[i] = tr((vy[i] * VMAX) / sp); }
      x[i] += vx[i]; y[i] += vy[i];
    }
    // 회전체 날 방향: 시간(간격 번호)의 결정론 함수
    for (let k = 0; k < spinners.length; k++) {
      const sp = spinners[k];
      for (let a = 0; a < sp.arms; a++) spinnerDir(sp, step, a, spDir[k][a]);
    }
    // 2) 충돌 두 번(공끼리 → 판)
    for (let it = 0; it < 2; it++) {
      // y 순서로 줄 세워(삽입 정렬, 같으면 번호순) 가까운 것끼리만 봐요
      for (let a = 1; a < n; a++) {
        const v = ord[a]; let b = a - 1;
        while (b >= 0 && (y[ord[b]] > y[v] || (y[ord[b]] === y[v] && ord[b] > v))) { ord[b + 1] = ord[b]; b--; }
        ord[b + 1] = v;
      }
      for (let a = 0; a < n; a++) {
        const i = ord[a];
        for (let b = a + 1; b < n; b++) {
          const j = ord[b];
          const dy = y[j] - y[i];
          if (dy >= D) break;
          if (dy <= -D) continue;
          const dx = x[j] - x[i];
          if (dx >= D || dx <= -D) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 >= D * D || d2 === 0) continue;
          const d = isqrt(d2);
          const nx = tr((dx * 16384) / d); const ny = tr((dy * 16384) / d);
          const p = tr((D - d) / 2);
          const ox = tr((nx * p) / 16384); const oy = tr((ny * p) / 16384);
          x[i] -= ox; y[i] -= oy; x[j] += ox; y[j] += oy;
          const vn = tr(((vx[j] - vx[i]) * nx + (vy[j] - vy[i]) * ny) / 16384);
          if (vn < 0) {
            const jm = tr((-(1000 + (vn < -VN_BALL ? E_BALL : 0)) * vn) / 2000);
            const jx = tr((jm * nx) / 16384); const jy = tr((jm * ny) / 16384);
            vx[i] -= jx; vy[i] -= jy; vx[j] += jx; vy[j] += jy;
          }
        }
      }
      for (let i = 0; i < n; i++) {
        let c = Math.floor(x[i] / cellW); let r = Math.floor(y[i] / cellW);
        c = c < 0 ? 0 : c >= cols ? cols - 1 : c; r = r < 0 ? 0 : r >= rows ? rows - 1 : r;
        const cell = grid[r * cols + c];
        for (let k = 0; k < cell.s.length; k++) {
          const si = cell.s[k]; const sg = segs[si];
          const imp = seg(i, sg);
          if (sg.kick) hit(rec?.hitsS, si, step, imp);
        }
        for (let k = 0; k < cell.c.length; k++) {
          const ci = cell.c[k]; const cc = circles[ci];
          const imp = contact(i, cc.x, cc.y, cc.r, cc.e, cc.kick, 0, 0);
          if (cc.kick) hit(rec?.hitsC, ci, step, imp);
        }
        if (step < 0) for (let k = 0; k < m.gates.length; k++) seg(i, m.gates[k]);
        for (let k = 0; k < spinners.length; k++) {
          const sp = spinners[k];
          if (x[i] - sp.cx > sp.reach || sp.cx - x[i] > sp.reach || y[i] - sp.cy > sp.reach || sp.cy - y[i] > sp.reach) continue;
          for (let a = 0; a < sp.arms; a++) {
            const ux = spDir[k][a][0]; const uy = spDir[k][a][1];
            const rx = x[i] - sp.cx; const ry = y[i] - sp.cy;
            let along = tr((rx * ux + ry * uy) / 16384);
            if (along < -sp.half) along = -sp.half; else if (along > sp.half) along = sp.half;
            const qx = tr((ux * along) / 16384); const qy = tr((uy * along) / 16384);
            // 닿은 점의 표면 속도 = ω × r (간격당 라디안 × 2^20)
            contact(i, sp.cx + qx, sp.cy + qy, sp.r, sp.e, 0, -tr((sp.w * qy) / 1048576), tr((sp.w * qx) / 1048576));
          }
        }
      }
    }
    // 3) 기록: 굴러간 각, 결승, 끼임 풀기
    for (let i = 0; i < n; i++) {
      ang[i] = (ang[i] + tr((vx[i] * 1490) / 65536)) & 0xffff; // 굴러간 만큼(둘레 2π·7) 돌아요
      if (fin[i] < 0 && y[i] >= m.finishY) {
        let sub = tr(((y[i] - m.finishY) * 1024) / Math.max(vy[i], 1));
        if (sub > 1024) sub = 1024;
        fin[i] = step * 1024 - sub; finStep[i] = step;
        finished++; finOrder.push(i);
        if (firstFin < 0) firstFin = step;
        lastFin = step;
      }
      if (step >= 0 && fin[i] < 0) {
        if (vx[i] * vx[i] + vy[i] * vy[i] < STILL_V2) still[i]++; else still[i] = 0;
        if (y[i] > best[i] + PROGRESS) { best[i] = y[i]; bestStep[i] = step; }
        if (still[i] > STILL_STEPS || step - bestStep[i] > STUCK_STEPS) {
          // 가운데 쪽으로 살짝 밀어요(가로 70~160, 위로 40~100). 세기는 씨앗 뽑기라 모든 화면이 같아요(4.3).
          const dir = x[i] < 200 * Q ? 1 : -1;
          vx[i] += dir * perStep(70 + rand.int('nudge', 91));
          vy[i] -= perStep(40 + rand.int('nudge', 61));
          still[i] = 0; bestStep[i] = step; best[i] = y[i];
        }
      }
    }
    if (finished === n && allAt < 0) allAt = step;
    // 선두(아직 달리는 구슬 가운데 가장 아래, 같으면 번호순)와 바뀐 횟수
    if (step >= 0) {
      let lead = -1;
      for (let i = 0; i < n; i++) if (fin[i] < 0 && (lead < 0 || y[i] > y[lead])) lead = i;
      // 1등이 들어온 뒤는 세지 않아요
      if (firstFin < 0 && lead >= 0 && lead !== leader) { if (leader >= 0) leadChanges++; leader = lead; }
    }
    // 4) 시간표: 지금 상태로 배속을 정하고(규칙별 슬로모션) 0.4초에 걸쳐 따라가요
    const want = rateFor(rule, step, n, finished, firstFin, lastFin, y, fin, m.finishY);
    if (rate < want) rate = Math.min(want, rate + RATE_RAMP); else if (rate > want) rate = Math.max(want, rate - RATE_RAMP);
    if (s > 0) ticks += tr((1048576) / rate);
    if (rec && s % REC === 0) {
      const f = rec.frames++; const base = f * n * 3;
      if (base + n * 3 > rec.pos.length) { const grown = new Float32Array(rec.pos.length * 2); grown.set(rec.pos); rec.pos = grown; }
      for (let i = 0; i < n; i++) { rec.pos[base + i * 3] = x[i] / Q; rec.pos[base + i * 3 + 1] = y[i] / Q; rec.pos[base + i * 3 + 2] = ang[i] / 65536; }
      rec.ticks.push(ticks); rec.rates.push(rate);
    }
    if (allAt >= 0 && step - allAt >= HOLD_STEPS) { endStep = step; break; }
    if (step >= LIMIT_STEPS) { endStep = step; break; }
  }
  if (endStep < 0) endStep = step;

  // 순위: 도착 눈금순. 눈금까지 같으면 씨앗 뽑기로 정하고 '사진 판정'으로 남겨요. 못 들어온 구슬은 더 내려간 순서로 뒤에
  const done = finOrder.slice().sort((a, b) => fin[a] - fin[b] || a - b);
  const order = []; const photo = [];
  for (let k = 0; k < done.length;) {
    let e = k + 1;
    while (e < done.length && fin[done[e]] === fin[done[k]]) e++;
    const group = done.slice(k, e);
    if (group.length > 1) { const shuffled = rand.shuffle('tie', group); order.push(...shuffled); photo.push(shuffled); } else order.push(group[0]);
    k = e;
  }
  const timeout = [];
  for (let i = 0; i < n; i++) if (fin[i] < 0) timeout.push(i);
  timeout.sort((a, b) => y[b] - y[a] || a - b);
  order.push(...timeout);
  const finishMs = Array.from({ length: n }, (_, i) => (fin[i] < 0 ? null : Math.round((fin[i] * 1000) / TICKS_PER_SEC)));
  const out = { order, finishMs, photo, timeout, leadChanges, durationTicks: ticks, durationMs: ticksToMs(ticks), endStep, steps: endStep + PRE_STEPS };
  if (rec) {
    rec.pos = rec.pos.slice(0, rec.frames * n * 3);
    rec.ticks = Float64Array.from(rec.ticks); rec.rates = Int32Array.from(rec.rates);
    rec.finStep = Array.from(finStep); rec.fin = Array.from(fin);
    out.rec = rec;
  }
  return out;
}

// 규칙별 배속(marble.md 2장): 1등만·전체 순서는 선두가 결승 190 앞 ~ 1등 도착 뒤 0.9초를 0.32배,
// 1등만은 1등 도착 1.6초 뒤부터 2배. 꼴등 뽑기는 마지막 두 구슬이 결승 190 앞일 때 ~ 마지막 도착 뒤 0.9초를 0.32배.
function rateFor(rule, step, n, finished, firstFin, lastFin, y, fin, finishY) {
  if (step < 0) return RATE_ONE;
  if (rule === 'last') {
    const run = n - finished;
    if (run === 0) return step - lastFin < 216 ? RATE_SLOW : RATE_ONE;
    if (run <= 2) {
      let lead = -1;
      for (let i = 0; i < n; i++) if (fin[i] < 0 && (lead < 0 || y[i] > y[lead])) lead = i;
      if (lead >= 0 && finishY - y[lead] < NEAR) return RATE_SLOW;
    }
    return RATE_ONE;
  }
  if (finished === 0) {
    let lead = -1;
    for (let i = 0; i < n; i++) if (lead < 0 || y[i] > y[lead]) lead = i;
    return finishY - y[lead] < NEAR ? RATE_SLOW : RATE_ONE;
  }
  const since = step - firstFin;
  if (since < 216) return RATE_SLOW;
  if (rule === 'first' && since > 384) return RATE_FAST;
  return RATE_ONE;
}

// ── 그리기·재생 도우미(화면 공용, 엔진 결과만 읽음)

/** 재생 시각(ms, 재생 시작부터) → 기록 프레임 번호(소수, 보간용). 시간표의 눈금을 이분 탐색해요. */
export function frameAtMs(rec, ms) {
  const t = ms * (TICKS_PER_SEC / 1000);
  const T = rec.ticks; const last = rec.frames - 1;
  if (t <= 0) return 0;
  if (t >= T[last]) return last;
  let lo = 0; let hi = last;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
  return lo + (t - T[lo]) / Math.max(1, T[hi] - T[lo]);
}
/** 기록 프레임 번호 → 물리 간격 번호(출발 = 0, 카운트다운은 음수) */
export const stepOfFrame = (rec, f) => f * rec.stride - PRE_STEPS;
/** 물리 간격 번호 → 재생 시각(ms) */
export function msAtStep(rec, step) {
  const f = (step + PRE_STEPS) / rec.stride;
  const i = Math.max(0, Math.min(rec.frames - 1, Math.floor(f)));
  const j = Math.min(rec.frames - 1, i + 1);
  return ((rec.ticks[i] + (rec.ticks[j] - rec.ticks[i]) * (f - i)) * 1000) / TICKS_PER_SEC;
}

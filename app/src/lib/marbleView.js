// 구슬 경주 그리기(Canvas, Mac·폰 공용). 엔진 기록(lib/marble.js raceOf → sim.rec)을 화면 프레임마다 보간해 그려요.
// - 물리는 1/240초 고정 간격으로 이미 끝까지 계산돼 있고(REC 간격 기록), 여기서는 재생 시각 → 프레임(소수)으로 바꿔 직전·다음 기록 사이를 보간해요.
//   그래서 60Hz·120Hz 어느 화면에서도 같은 순간에 같은 장면이고, 물리 계산이 그리기를 늦추지 않아요.
// - 선명도: 캔버스는 기기 배율(최대 3배)로. 고정 층(핀·벽)은 보이는 구간만 매번 바로 그리고, 구슬 몸·작은 지도 판은 한 번 그려 굳혀 둬요.
// - 모드: camera(선두를 용수철로 따라감) · mini(전체 판 작은 지도) · still(정지 장면). 움직임 줄이기면 카메라가 바로 그 자리에 가고 번쩍임·잔상이 없어요.
import { BALL_R, W, spinnerAngle } from '../../core/games/marble/maps.mjs';
import { PRE_STEPS } from '../../core/games/marble/engine.mjs';
import { t } from '../../core/i18n/index.mjs';

const FONT = '-apple-system, BlinkMacSystemFont, system-ui, "Apple SD Gothic Neo", "Segoe UI", "Malgun Gothic", "Noto Sans KR", sans-serif'; // 화면 --font 와 같은 기기 기본 글꼴 목록
const TAU = Math.PI * 2;
const TAG_W = 96; // 구슬 이름표의 가장 긴 이름 폭

/* 맵별 색(ohabout 아바타 색 t0~t4 계열) */
export const THEMES = {
  blue: { light: { bg: '#f5f7fd', dot: '#dfe6f7', wall: '#9fb1e0', pin: '#5d79cc', acc: '#2f5bd3', soft: '#e6edfc', kick: '#2f5bd3', label: '#7d8fbf' },
    dark: { bg: '#1f2330', dot: '#2c3245', wall: '#4e5d8c', pin: '#8ea6ec', acc: '#7c9df3', soft: '#2a3554', kick: '#7c9df3', label: '#7f8bb0' } },
  green: { light: { bg: '#f3f8f5', dot: '#dcebe3', wall: '#9cc8b6', pin: '#4b9a80', acc: '#0f6b56', soft: '#e1f2ec', kick: '#1f9d63', label: '#6f9e8c' },
    dark: { bg: '#1c2623', dot: '#283731', wall: '#3f6b5c', pin: '#6fc2a5', acc: '#7fd1b6', soft: '#1f3b33', kick: '#4cc38a', label: '#73a593' } },
  amber: { light: { bg: '#fcf7ef', dot: '#f0e4cf', wall: '#d8bd92', pin: '#bf8a3e', acc: '#92500f', soft: '#faecd9', kick: '#d38a17', label: '#b0905f' },
    dark: { bg: '#29241c', dot: '#3a3226', wall: '#7a6343', pin: '#e0a961', acc: '#eab974', soft: '#40301a', kick: '#e0a440', label: '#a88f68' } },
  purple: { light: { bg: '#f8f5fc', dot: '#e9e1f5', wall: '#c4b2e2', pin: '#9677cf', acc: '#6a3aa8', soft: '#efe8f9', kick: '#7a4cc2', label: '#9a87bd' },
    dark: { bg: '#24202d', dot: '#332c40', wall: '#5d4d80', pin: '#b59be6', acc: '#c5a8ee', soft: '#362b4b', kick: '#a98be6', label: '#9888b5' } },
  coral: { light: { bg: '#fcf5f3', dot: '#f3e2dd', wall: '#ddb2a8', pin: '#c46d5c', acc: '#a33a2b', soft: '#fae7e3', kick: '#c9432b', label: '#bb8a80' },
    dark: { bg: '#2a201e', dot: '#3b2c29', wall: '#5f413b', pin: '#ec9a89', acc: '#f0a497', soft: '#452823', kick: '#e5694f', label: '#ad877f' } },
};
const INK = { light: '#1c1c1a', dark: '#ecebe6' };
const SURF = { light: 'rgba(255,255,255,.94)', dark: 'rgba(44,44,41,.94)' };
const SUB = { light: '#62615c', dark: '#aba9a2' };
const FLOOR = 19; // 판 끝(H)에서 바닥 아랫면까지
const SIDE = { light: '#ffffff', dark: '#1b1e25' }; // 판 밖은 앱 바탕(--surface)과 같게

/* 구슬 색 12가지(ohabout 상태·아바타 색에서 채도를 맞춤). 13번째부터 다시 돌고 글자로 구분해요. 어두운 화면에서는 숯색만 밝게 */
const BALL = ['#2f5bd3', '#1f9d63', '#d38a17', '#7a4cc2', '#d2513a', '#0e7f89', '#c24a86', '#45443f', '#6f9a1e', '#4b8fe0', '#b5762a', '#8a5a44'];
export function ballColor(i, dark = false) { const k = i % BALL.length; return dark && k === 7 ? '#cfcdc6' : BALL[k]; }
/** 구슬 글자색: 어두운 화면의 밝은 숯색 구슬만 어두운 글자 */
export const ballInk = (i, dark = false) => (dark && i % BALL.length === 7 ? '#1c1c1a' : '#ffffff');
function mix(hex, to, k) {
  const a = parseInt(hex.slice(1), 16); const b = parseInt(to.slice(1), 16);
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
const newCanvas = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  const cv = document.createElement('canvas'); cv.width = Math.max(1, w); cv.height = Math.max(1, h); return cv;
};
// 한 번 그린 작은 그림(구슬 몸·작은 지도 판)은 ImageBitmap 으로 굳혀 둬요.
const frozen = (cv) => (typeof cv.transferToImageBitmap === 'function' ? Object.assign(cv.transferToImageBitmap(), { cx: cv.cx }) : cv);
const release = (bm) => bm?.close?.(); // 굳힌 그림을 버릴 때 GPU 메모리도 놓아요
const clearAll = (m) => { for (const v of m.values()) release(v); m.clear(); };
const lastLE = (list, v) => { // 정렬된 배열에서 v 이하 마지막 값
  let lo = 0; let hi = list.length - 1; let out = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid] <= v) { out = list[mid]; lo = mid + 1; } else hi = mid - 1; }
  return out;
};


export class MarbleScene {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} race lib/marble.js raceOf 결과(map·rec·sim)
   * @param {object} o mode('camera'|'mini'|'still'), dark, me(내 구슬 번호, -1 없음), tags('all'|'top'|'none'), labels, letters, rule,
   *   reduced(움직임 줄이기), focusY(정지 장면의 가운데 세계 y), zoom([보는 높이 최소, 최대] 세계 단위. 없으면 너비 맞춤), crop(zoom 을 너비에 맞추지 않고 가운데를 잘라 보임), lead(선두를 화면 위에서 어디쯤 둘지 0~1), hud, follow(따라갈 구슬), pillTop, keepRight(오른쪽 끝에서 이름표를 두지 않을 폭), keepBottom(아래 단추가 덮는 높이), view(mini 의 보는 자리 상자)
   */
  constructor(canvas, race, o = {}) {
    this.cv = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
    this.race = race; this.map = race.map; this.rec = race.rec;
    this.o = { mode: 'camera', dark: false, me: -1, tags: 'all', labels: [], letters: [], rule: race.rule, reduced: false, zoom: null, lead: 0.42, hud: true, follow: null, pillTop: 12, keepRight: 0, keepBottom: 0, ...o };
    this.cam = { y: 0, v: 0, init: false }; this.vh = null;
    this.sprites = new Map(); this.widths = new Map(); this.names = new Map();
    this.pos = new Float32Array(race.n * 3);
    this.setDark(this.o.dark);
    this.resize();
  }
  setDark(dark) {
    this.o.dark = !!dark; this.th = THEMES[this.map.def.hue][dark ? 'dark' : 'light']; this.ink = INK[dark ? 'dark' : 'light'];
    release(this.miniCache); this.miniCache = null; clearAll(this.sprites);
  }
  set(patch) { const dark = patch.dark !== undefined && !!patch.dark !== this.o.dark; Object.assign(this.o, patch); if (dark) this.setDark(patch.dark); }
  snap() { this.cam.init = false; this.vh = null; }
  resize() {
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(this.cv.clientWidth)); const h = Math.max(1, Math.round(this.cv.clientHeight));
    if (w === this.w && h === this.h && dpr === this.dpr) return false;
    this.w = w; this.h = h; this.dpr = dpr;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    release(this.miniCache); this.miniCache = null;
    return true;
  }

  // ── 프레임 상태
  sample(frame) {
    const rec = this.rec; const n = this.race.n;
    const f = Math.max(0, Math.min(rec.frames - 1, frame));
    const i0 = Math.floor(f); const i1 = Math.min(rec.frames - 1, i0 + 1); const a = f - i0;
    const P = rec.pos; const out = this.pos;
    for (let i = 0; i < n; i++) {
      const b0 = (i0 * n + i) * 3; const b1 = (i1 * n + i) * 3;
      out[i * 3] = P[b0] + (P[b1] - P[b0]) * a;
      out[i * 3 + 1] = P[b0 + 1] + (P[b1 + 1] - P[b0 + 1]) * a;
      let da = P[b1 + 2] - P[b0 + 2];
      if (da > 0.5) da -= 1; else if (da < -0.5) da += 1;
      out[i * 3 + 2] = (P[b0 + 2] + da * a) * TAU;
    }
    this.frame = f;
    this.step = f * rec.stride - PRE_STEPS;
    return out;
  }
  finished(i) { const s = this.rec.finStep[i]; return s >= 0 && s <= this.step; }
  rank(i) { // 도착 순서(1부터), 아직이면 0
    if (!this.finished(i)) return 0;
    let r = 1;
    for (let j = 0; j < this.race.n; j++) if (j !== i && this.finished(j) && (this.rec.fin[j] < this.rec.fin[i] || (this.rec.fin[j] === this.rec.fin[i] && this.race.sim.order.indexOf(j) < this.race.sim.order.indexOf(i)))) r++;
    return r;
  }

  // ── 배율과 카메라
  layout(dt) {
    const m = this.map; const H = m.def.H;
    if (this.o.mode === 'mini') { this.s = Math.min(this.w / W, this.h / H); this.ox = (this.w - W * this.s) / 2; this.camY = 0; return; }
    const snap = !this.cam.init || this.o.mode === 'still' || this.o.reduced;
    if (this.o.zoom) {
      const [lo, hi] = this.o.zoom;
      let want = lo;
      // 2·3위가 가까우면 함께 담기게 조금 물러나요(도착이 시작되면 가까이)
      if (this.step > 0) {
        const run = this.runningOrder();
        if (run.length >= 2 && !this.anyFinished()) {
          const third = run[Math.min(2, run.length - 1)];
          want = Math.max(lo, Math.min(hi, (this.pos[run[0] * 3 + 1] - this.pos[third * 3 + 1]) / 0.62 + 150));
        }
      }
      this.vh = this.vh == null || snap ? want : this.vh + (want - this.vh) * (1 - Math.exp(-dt * 1.6));
      this.s = this.o.crop ? this.h / this.vh : Math.min(this.h / this.vh, this.w / (W + 8));
    } else this.s = this.w / W;
    this.ox = (this.w - W * this.s) / 2;
    const viewH = this.h / this.s;
    let focus;
    if (this.o.focusY != null) focus = this.o.focusY - viewH / 2;
    else if (this.step < 0) focus = m.def.gateY - viewH * 0.55;
    else {
      const f = this.focusBall();
      focus = Math.min(this.pos[f * 3 + 1], m.def.finishY + 60) - viewH * this.o.lead;
    }
    focus = Math.max(-20, Math.min(H - viewH + this.o.keepBottom / this.s, focus)); // keepBottom: 바닥에 모인 구슬이 아래 단추에 가리지 않게 비우는 높이(px)
    if (snap) { this.cam.y = focus; this.cam.v = 0; this.cam.init = true; } else {
      // 임계 감쇠 용수철(ω = 5.5): 흔들림 없이 부드럽게 따라가요. 한 프레임이 길면 나눠서 적분해요
      const k = 5.5; let left = Math.min(dt, 0.25);
      while (left > 0) {
        const h = Math.min(left, 1 / 120);
        const acc = k * k * (focus - this.cam.y) - 2 * k * this.cam.v;
        this.cam.v += acc * h; this.cam.y += this.cam.v * h; left -= h;
      }
    }
    this.camY = this.cam.y;
  }
  runningOrder() {
    const n = this.race.n; const out = [];
    for (let i = 0; i < n; i++) if (!this.finished(i)) out.push(i);
    return out.sort((a, b) => this.pos[b * 3 + 1] - this.pos[a * 3 + 1] || a - b);
  }
  anyFinished() { for (let i = 0; i < this.race.n; i++) if (this.finished(i)) return true; return false; }
  focusBall() {
    if (this.o.follow != null && this.o.follow >= 0 && this.o.follow < this.race.n) return this.o.follow;
    const run = this.runningOrder();
    if (!run.length) { // 모두 도착: 마지막으로 들어온 구슬
      const order = this.race.sim.order; return order[order.length - 1];
    }
    // 꼴등 뽑기: 남은 구슬이 3개 이하면 꼴찌 쪽
    if (this.o.rule === 'last' && run.length <= 3) return run[run.length - 1];
    return run[0];
  }
  X(x) { return this.ox + x * this.s; }
  Y(y) { return (y - this.camY) * this.s; }

  /** 그리기. frame: 기록 프레임(소수), dt: 지난 그리기부터 흐른 실제 초(카메라 용수철) */
  draw(frame, dt = 1 / 60) {
    const c = this.ctx;
    this.sample(frame);
    this.layout(dt);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.o.mode === 'mini') { this.drawMini(); return; }
    c.fillStyle = SIDE[this.o.dark ? 'dark' : 'light']; c.fillRect(0, 0, this.w, this.h);
    const y0 = this.camY - 30; const y1 = this.camY + this.h / this.s + 30;
    this.drawStatic(y0, y1);
    this.drawDynamic(y0, y1);
    this.drawTrails(y0, y1);
    this.drawBalls(y0, y1);
    if (this.o.tags !== 'none') this.drawTags(y0, y1);
    if (this.o.hud) this.drawHud();
  }

  // ── 고정 층: 보이는 구간만 매 프레임 바로 그려요. 처음에는 맵 조각(타일)을 오프스크린에 그려 두고 붙였는데,
  // 큰 그림을 프레임마다 붙이는 쪽이 120Hz 화면에서 더 느렸어요(30개·모래시계: 조각 붙이기 59fps, 바로 그리기 102fps, STAGE3.md).
  drawStatic(y0, y1) {
    const c = this.ctx;
    c.save(); c.beginPath(); c.rect(this.X(0), 0, W * this.s, Math.min(this.h, this.Y(this.map.def.H - FLOOR))); c.clip(); // 판은 바닥에서 끝나요
    c.translate(this.X(0), this.Y(y0));
    this.paintStatic(c, this.s, y0, y1, true, 1);
    c.restore();
  }
  /** 핀·벽·결승·구간 이름을 g 에 그려요(세계 y0~y1 을 0 부터, 배율 s, px: 기기 화소 / 화면 단위) */
  paintStatic(g, s, y0, y1, detail = true, px = this.dpr) {
    const th = this.th; const m = this.map.world; const X = (x) => x * s; const Y = (y) => (y - y0) * s;
    g.fillStyle = th.bg; g.fillRect(0, 0, W * s, (y1 - y0) * s);
    if (detail && s / px > 0.5) { // 점 무늬: 카메라 움직임이 눈에 읽혀 부드러움이 느껴져요
      g.fillStyle = th.dot;
      for (let y = Math.ceil(y0 / 20) * 20; y < y1; y += 20) for (let x = 20; x < 392; x += 20) { g.beginPath(); g.arc(X(x), Y(y), 0.9 * Math.min(1.4, s / px) * px, 0, TAU); g.fill(); }
      g.font = `600 ${Math.round(10 * s)}px ${FONT}`; g.fillStyle = th.label; g.textAlign = 'right'; g.textBaseline = 'alphabetic';
      // 구간 이름은 위아래 끝에서 잘리지 않게, 판 끝에 닿기 전에 흐려져요(보이는 칸은 y0 + 30 부터 y1 - 30 까지)
      for (const l of m.labels) {
        const near = Math.min(l.y - (y0 + 30) - 18, (y1 - 30) - l.y - 8) / 14;
        if (near <= 0) continue;
        g.globalAlpha = Math.min(1, near); g.fillText(l.text, X(384 - this.o.keepRight / s), Y(l.y)); // 폰은 오른쪽 위의 작은 전체 판을 비켜요
      }
      g.globalAlpha = 1;
    }
    const fy = this.map.def.finishY;
    if (fy > y0 - 12 && fy < y1 + 12) { // 결승선(체크 띠)
      const q = 6;
      for (let i = 0; i * q < 384; i++) for (let j = 0; j < 2; j++) {
        g.fillStyle = (i + j) % 2 ? (this.o.dark ? '#ecebe6' : '#ffffff') : (this.o.dark ? '#6b6964' : '#1c1c1a');
        g.globalAlpha = this.o.dark ? 0.55 : 0.78;
        g.fillRect(X(8 + i * q), Y(fy - q + j * q), q * s + 0.5, q * s + 0.5);
      }
      g.globalAlpha = 1;
      if (detail) { g.font = `700 ${Math.round(11 * s)}px ${FONT}`; g.fillStyle = this.ink; g.textAlign = 'left'; g.fillText(t('games.view.finish'), X(14), Y(fy - q - 6)); }
    }
    g.lineCap = 'round'; g.strokeStyle = th.wall;
    for (const sg of m.segs) {
      if (sg.kind === 'kicker' || Math.max(sg.y1, sg.y2) < y0 - 8 || Math.min(sg.y1, sg.y2) > y1 + 8) continue;
      g.lineWidth = Math.max(1, sg.t * 2 * s); g.beginPath(); g.moveTo(X(sg.x1), Y(sg.y1)); g.lineTo(X(sg.x2), Y(sg.y2)); g.stroke();
    }
    for (const p of m.circles) {
      if (p.kind !== 'pin' || p.y < y0 - 10 || p.y > y1 + 10) continue;
      const r = p.r * s;
      g.fillStyle = th.pin; g.beginPath(); g.arc(X(p.x), Y(p.y), Math.max(0.8, r), 0, TAU); g.fill();
      if (detail && r > 3) { g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.arc(X(p.x) - r * 0.3, Y(p.y) - r * 0.3, r * 0.35, 0, TAU); g.fill(); }
    }
  }

  // ── 움직이는 판(문·튕김판·범퍼·회전체)
  flash(list) {
    if (!list || this.o.reduced) return 0;
    const h = lastLE(list, this.step);
    if (h == null) return 0;
    const d = (this.step - h) / 240;
    return d >= 0 && d < 0.32 ? 1 - d / 0.32 : 0;
  }
  drawDynamic(y0, y1) {
    const c = this.ctx; const th = this.th; const s = this.s; const m = this.map.world;
    if (this.step < 0) { // 출발 문(점선)
      c.save(); c.setLineDash([6 * s, 5 * s]); c.strokeStyle = this.ink; c.globalAlpha = 0.5; c.lineWidth = 2 * s;
      for (const g of m.gates) { c.beginPath(); c.moveTo(this.X(g.x1), this.Y(g.y1)); c.lineTo(this.X(g.x2), this.Y(g.y2)); c.stroke(); }
      c.restore();
    }
    m.segs.forEach((g, idx) => {
      if (g.kind !== 'kicker' || Math.max(g.y1, g.y2) < y0 || Math.min(g.y1, g.y2) > y1) return;
      const f = this.flash(this.rec.hitsS.get(idx));
      c.lineCap = 'round'; c.lineWidth = g.t * 2 * s * (1 + f * 0.5); c.strokeStyle = th.kick;
      c.beginPath(); c.moveTo(this.X(g.x1), this.Y(g.y1)); c.lineTo(this.X(g.x2), this.Y(g.y2)); c.stroke();
      c.lineWidth = Math.max(1, s * 1.4); c.strokeStyle = 'rgba(255,255,255,.55)';
      c.beginPath(); c.moveTo(this.X(g.x1), this.Y(g.y1) - s); c.lineTo(this.X(g.x2), this.Y(g.y2) - s); c.stroke();
    });
    m.circles.forEach((p, idx) => {
      if (p.kind === 'pin' || p.y < y0 || p.y > y1) return;
      const x = this.X(p.x); const y = this.Y(p.y); const r = p.r * s;
      const f = this.flash(this.rec.hitsC.get(idx));
      if (f > 0) { c.strokeStyle = th.kick; c.globalAlpha = f * 0.45; c.lineWidth = 2 * s; c.beginPath(); c.arc(x, y, r * (1 + (1 - f) * 0.7), 0, TAU); c.stroke(); c.globalAlpha = 1; }
      const rad = r * (1 + f * 0.08);
      if (p.kind === 'bubble') this.bubble(x, y, rad, f);
      else if (p.kind === 'badge') {
        c.fillStyle = f > 0 ? mix(th.kick, '#ffffff', 0.2 * f) : th.kick; c.beginPath(); c.arc(x, y, rad, 0, TAU); c.fill();
        c.fillStyle = 'rgba(255,255,255,.9)'; c.beginPath(); c.arc(x, y, rad * 0.32, 0, TAU); c.fill();
      } else {
        c.fillStyle = th.soft; c.beginPath(); c.arc(x, y, rad, 0, TAU); c.fill();
        c.lineWidth = Math.max(1, 2.4 * s); c.strokeStyle = th.kick; c.stroke();
        c.beginPath(); c.arc(x, y, rad * 0.55, 0, TAU); c.lineWidth = Math.max(1, 1.4 * s); c.stroke();
        if (p.kind === 'boost' && s > 0.6) { c.fillStyle = th.kick; c.font = `700 ${Math.round(9 * s)}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('↑', x, y + 0.5); }
      }
    });
    this.map.spinners.forEach((sp, k) => {
      const w = m.spinners[k];
      if (w.cy + w.len < y0 || w.cy - w.len > y1) return;
      c.strokeStyle = th.acc; c.lineWidth = w.t * 2 * s; c.lineCap = 'round';
      for (let a = 0; a < sp.arms; a++) {
        const ang = spinnerAngle(sp, this.step, a); const dx = (Math.cos(ang) * w.len) / 2; const dy = (Math.sin(ang) * w.len) / 2;
        c.beginPath(); c.moveTo(this.X(w.cx - dx), this.Y(w.cy - dy)); c.lineTo(this.X(w.cx + dx), this.Y(w.cy + dy)); c.stroke();
      }
      c.fillStyle = this.o.dark ? '#2c2c29' : '#ffffff'; c.beginPath(); c.arc(this.X(w.cx), this.Y(w.cy), 4.2 * s, 0, TAU); c.fill();
      c.lineWidth = Math.max(1, 1.6 * s); c.strokeStyle = th.acc; c.stroke();
      if (s > 0.8) { // 도는 방향 호
        const a0 = spinnerAngle(sp, this.step, 0); const dir = Math.sign(w.omega);
        c.globalAlpha = 0.28; c.lineWidth = 1.2 * s; c.beginPath();
        c.arc(this.X(w.cx), this.Y(w.cy), (w.len / 2 + 7) * s, a0 + 0.3 * dir, a0 + 1.1 * dir, dir < 0); c.stroke(); c.globalAlpha = 1;
      }
    });
  }
  bubble(x, y, r, f) { // ohabout 말풍선: 둥근 몸 + 왼쪽 아래 꼬리 + 입력 중 점 세 개
    const c = this.ctx; const th = this.th;
    c.fillStyle = f > 0 ? mix(th.soft, '#ffffff', 0.3 * f) : th.soft;
    c.strokeStyle = th.kick; c.lineWidth = Math.max(1, 2.2 * this.s);
    c.beginPath(); c.arc(x, y, r, Math.PI * 0.62, Math.PI * 2.5); c.lineTo(x - r * 0.98, y + r * 1.05); c.closePath(); c.fill(); c.stroke();
    if (this.s > 0.6) { c.fillStyle = th.kick; for (let i = -1; i <= 1; i++) { c.beginPath(); c.arc(x + i * r * 0.36, y, r * 0.11, 0, TAU); c.fill(); } }
  }

  // ── 구슬
  drawTrails(y0, y1) {
    if (this.o.reduced) return;
    const c = this.ctx; const rec = this.rec; const n = this.race.n; const P = rec.pos;
    const per = 240 / 60 / rec.stride; // 1/60초 = 기록 2칸
    const K = 12; const f = this.frame;
    c.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const by = this.pos[i * 3 + 1];
      if (by < y0 - 60 || by > y1 + 60) continue;
      const col = ballColor(i, this.o.dark);
      let px = this.pos[i * 3]; let py = by;
      for (let k = 1; k < K; k++) {
        const fk = Math.floor(f - k * per);
        if (fk < 0) break;
        const qx = P[(fk * n + i) * 3]; const qy = P[(fk * n + i) * 3 + 1];
        const w = 1 - k / K;
        c.strokeStyle = col; c.globalAlpha = 0.22 * w * w;
        c.lineWidth = Math.max(0.8, BALL_R * 2 * this.s * (0.25 + 0.65 * w));
        c.beginPath(); c.moveTo(this.X(px), this.Y(py)); c.lineTo(this.X(qx), this.Y(qy)); c.stroke();
        px = qx; py = qy;
      }
    }
    c.globalAlpha = 1;
  }
  sprite(col, rad) { // 몸(빛은 왼쪽 위 고정)·그림자·반짝임을 한 번 그려 둬요
    const key = `${col}|${Math.round(rad * this.dpr * 4)}`;
    let sp = this.sprites.get(key);
    if (sp) return sp;
    const px = rad * this.dpr; const size = Math.ceil(px * 2.6 + 4); const cx = size / 2; const cy = size / 2;
    sp = newCanvas(size, size); const g = sp.getContext('2d');
    g.fillStyle = this.o.dark ? 'rgba(0,0,0,.35)' : 'rgba(28,28,26,.16)';
    g.beginPath(); g.ellipse(cx + px * 0.18, cy + px * 0.32, px * 0.98, px * 0.9, 0, 0, TAU); g.fill();
    const gr = g.createRadialGradient(cx - px * 0.38, cy - px * 0.42, px * 0.1, cx, cy, px);
    gr.addColorStop(0, mix(col, '#ffffff', 0.42)); gr.addColorStop(0.55, col); gr.addColorStop(1, mix(col, '#000000', 0.22));
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, px, 0, TAU); g.fill();
    sp.cx = cx; sp = frozen(sp); this.sprites.set(key, sp);
    if (this.sprites.size > 80) { const old = this.sprites.keys().next().value; release(this.sprites.get(old)); this.sprites.delete(old); }
    return sp;
  }
  drawBalls(y0, y1) {
    const c = this.ctx; const n = this.race.n; const rad = BALL_R * this.s; const dark = this.o.dark;
    const letters = this.o.letters;
    for (let i = 0; i < n; i++) {
      const wx = this.pos[i * 3]; const wy = this.pos[i * 3 + 1];
      if (wy < y0 || wy > y1) continue;
      const x = this.X(wx); const y = this.Y(wy); const col = ballColor(i, dark);
      const sp = this.sprite(col, rad);
      c.drawImage(sp, x - sp.cx / this.dpr, y - sp.cx / this.dpr, sp.width / this.dpr, sp.height / this.dpr);
      // 회전 표시: 글자(가까이) 또는 흰 띠(멀리)가 구슬과 함께 굴러요. 빛은 돌지 않아 "구른다"가 읽혀요
      c.save(); c.translate(x, y); c.rotate(this.pos[i * 3 + 2]);
      if (rad >= 6.5 && letters[i]) {
        c.fillStyle = ballInk(i, dark); c.font = `700 ${Math.round(rad * (letters[i].length > 1 ? 0.8 : 1.05))}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(letters[i], 0, rad * 0.06);
      } else {
        c.strokeStyle = ballInk(i, dark) === '#ffffff' ? 'rgba(255,255,255,.85)' : 'rgba(28,28,26,.7)'; c.lineWidth = Math.max(0.8, rad * 0.28);
        c.beginPath(); c.arc(0, 0, rad * 0.56, -0.9, 0.9); c.stroke();
      }
      c.restore();
      c.fillStyle = 'rgba(255,255,255,.55)'; c.beginPath(); c.ellipse(x - rad * 0.36, y - rad * 0.44, rad * 0.32, rad * 0.2, -0.6, 0, TAU); c.fill();
      if (i === this.o.me) { c.strokeStyle = this.ink; c.lineWidth = 1.6; c.beginPath(); c.arc(x, y, rad + 2.6, 0, TAU); c.stroke(); }
    }
  }
  /** 이름표에 쓸 이름: 길면 줄여요(긴 이름표 하나가 옆 구슬 여럿을 가려요). 재는 글꼴은 부르는 쪽이 정해 둔 것 */
  tagName(name) {
    let short = this.names.get(name);
    if (short == null) {
      const chars = [...name];
      const fits = (n) => this.ctx.measureText(n < chars.length ? `${chars.slice(0, n).join('').trimEnd()}…` : name).width <= TAG_W;
      let n = chars.length; while (n > 1 && !fits(n)) n--;
      short = n < chars.length ? `${chars.slice(0, n).join('').trimEnd()}…` : name;
      this.names.set(name, short);
    }
    return short;
  }
  drawTags(y0, y1) {
    const c = this.ctx; const dark = this.o.dark; const labels = this.o.labels; const n = this.race.n;
    const fs = this.w < 420 ? 11 : 11.5;
    c.font = `600 ${fs}px ${FONT}`; c.textBaseline = 'middle';
    // 순위 높은 쪽부터 자리를 잡아 겹치면 낮은 쪽을 빼요
    const arrived = []; for (let i = 0; i < n; i++) if (this.finished(i)) arrived.push(i);
    arrived.sort((a, b) => this.rank(a) - this.rank(b));
    const order = arrived.concat(this.runningOrder());
    const want = this.o.tags === 'all' ? order : order.filter((b, k) => k < 3 || b === this.o.me);
    const placed = [];
    for (const b of want) {
      const wy = this.pos[b * 3 + 1];
      if (wy < y0 || wy > y1) continue;
      const rank = this.finished(b) ? this.rank(b) : 0;
      const ball = this.tagName(labels[b] ?? t('games.marble.ballN', { n: b + 1 }));
      const text = rank ? t('games.marble.resultPlace', { n: rank, name: ball }) : ball;
      let tw = this.widths.get(text);
      if (tw == null) { tw = c.measureText(text).width; this.widths.set(text, tw); }
      const ph = fs + 8; const pw = tw + 14;
      const bx = this.X(this.pos[b * 3]); const keep = this.o.keepRight;
      const [lo, hi] = pw < 372 * this.s ? [this.X(14) + pw / 2, this.X(386) - pw / 2] : [pw / 2 + 2, this.w - pw / 2 - 2]; // 판 옆 벽을 덮지 않게 안쪽에
      let x = Math.max(lo, Math.min(hi, bx)); let y = this.Y(wy) - BALL_R * this.s - ph / 2 - 5;
      if (keep && x + pw / 2 > this.w - keep) { x = Math.max(pw / 2 + 2, Math.min(bx - BALL_R * this.s - pw / 2 - 6, this.w - keep - pw / 2)); y = this.Y(wy); } // 오른쪽 지도에 닿으면 구슬 왼쪽에
      const box = [x - pw / 2, y - ph / 2, pw, ph];
      if (placed.some((p) => !(box[0] + box[2] < p[0] || p[0] + p[2] < box[0] || box[1] + box[3] < p[1] || p[1] + p[3] < box[1]))) continue;
      placed.push(box);
      const gold = rank === 1;
      c.fillStyle = gold ? '#d38a17' : rank ? (dark ? '#1f3a2e' : '#e4f4ec') : SURF[dark ? 'dark' : 'light'];
      c.shadowColor = 'rgba(0,0,0,.12)'; c.shadowBlur = 6; c.shadowOffsetY = 1;
      rr(c, box[0], box[1], box[2], box[3], ph / 2); c.fill();
      c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
      if (b === this.o.me && !rank) { c.strokeStyle = this.ink; c.lineWidth = 1.2; c.stroke(); }
      c.fillStyle = gold ? '#241600' : rank ? (dark ? '#7dd8ac' : '#0d6b4f') : INK[dark ? 'dark' : 'light'];
      c.textAlign = 'center'; c.fillText(text, x, y + 0.5);
    }
  }
  drawHud() {
    const c = this.ctx; const dark = this.o.dark;
    if (this.step < 0) { // 출발 카운트다운(판 위 숫자 고리)
      const left = -this.step / 240; const num = Math.ceil(left); const frac = left - (num - 1);
      const cx = this.w / 2; const cy = this.h * 0.62; const R = Math.min(this.w, this.h) * 0.11 + 18;
      c.fillStyle = SURF[dark ? 'dark' : 'light']; c.shadowColor = 'rgba(0,0,0,.14)'; c.shadowBlur = 24; c.shadowOffsetY = 4;
      c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill(); c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
      c.strokeStyle = dark ? '#3a3935' : '#e8e6e1'; c.lineWidth = 4; c.beginPath(); c.arc(cx, cy, R - 6, 0, TAU); c.stroke();
      if (!this.o.reduced) { c.strokeStyle = this.th.kick; c.lineCap = 'round'; c.beginPath(); c.arc(cx, cy, R - 6, -Math.PI / 2, -Math.PI / 2 + TAU * frac); c.stroke(); }
      const sc = this.o.reduced ? 1 : 1 + (1 - frac) * 0.12;
      c.fillStyle = this.ink; c.font = `700 ${Math.round(R * 0.95 * sc)}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(Math.max(1, num)), cx, cy + 2);
      if (R > 30) {
        const fs2 = Math.max(11, Math.round(R * 0.2)); c.font = `600 ${fs2}px ${FONT}`;
        const untilStart = t('games.view.untilStart');
        const lw = c.measureText(untilStart).width + 20;
        c.fillStyle = SURF[dark ? 'dark' : 'light']; rr(c, cx - lw / 2, cy + R + 8, lw, fs2 + 10, (fs2 + 10) / 2); c.fill();
        c.fillStyle = SUB[dark ? 'dark' : 'light']; c.fillText(untilStart, cx, cy + R + 13 + fs2 / 2);
      }
      return;
    }
    // 느리게·빠르게 알약(재생 시간표의 배속)
    const fi = Math.max(0, Math.min(this.rec.frames - 1, Math.round(this.frame)));
    const rate = this.rec.rates[fi] / 1024;
    if ((rate < 0.8 || rate > 1.3) && this.runningOrder().length) {
      const txt = rate < 0.8 ? t('games.view.slow') : t('games.view.fast');
      c.font = `600 11px ${FONT}`; const tw = c.measureText(txt).width + 20;
      const x = this.w - tw - 12; const y = this.o.pillTop;
      c.fillStyle = rate < 0.8 ? (dark ? '#3d2f18' : '#fdf1dc') : (dark ? '#383733' : '#efeee9');
      rr(c, x, y, tw, 22, 11); c.fill();
      c.fillStyle = rate < 0.8 ? (dark ? '#edbb6a' : '#8f5a06') : SUB[dark ? 'dark' : 'light']; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(txt, x + tw / 2, y + 11.5);
    }
  }

  // ── 작은 지도(전체 판 + 구슬 점 + 보는 자리 상자)
  drawMini() {
    const c = this.ctx; const s = this.s; const H = this.map.def.H;
    if (!this.miniCache) {
      const sc = s * this.dpr;
      this.miniCache = newCanvas(Math.ceil(W * sc), Math.ceil(H * sc));
      const g = this.miniCache.getContext('2d');
      this.paintStatic(g, sc, 0, H, false);
      // 회전체·범퍼 자리(정지)
      g.fillStyle = this.th.kick;
      for (const p of this.map.world.circles) if (p.kind !== 'pin') { g.beginPath(); g.arc(p.x * sc, p.y * sc, Math.max(1, p.r * sc), 0, TAU); g.fill(); }
      g.strokeStyle = this.th.acc; g.lineWidth = Math.max(1, 2 * sc);
      for (const w of this.map.world.spinners) { g.beginPath(); g.moveTo((w.cx - w.len / 2) * sc, w.cy * sc); g.lineTo((w.cx + w.len / 2) * sc, w.cy * sc); g.stroke(); }
      this.miniCache = frozen(this.miniCache);
    }
    c.fillStyle = SIDE[this.o.dark ? 'dark' : 'light']; c.fillRect(0, 0, this.w, this.h);
    c.drawImage(this.miniCache, this.ox, 0, W * s, H * s);
    const v = this.o.view;
    if (v) {
      const top = v.camY * s; const hgt = (v.h / v.s) * s;
      c.strokeStyle = this.o.dark ? '#7c9df3' : '#2f5bd3'; c.lineWidth = 1.5;
      c.fillStyle = this.o.dark ? 'rgba(124,157,243,.14)' : 'rgba(47,91,211,.08)';
      rr(c, this.ox + 1, Math.max(1, top), W * s - 2, Math.min(hgt, this.h - 2), 3); c.fill(); c.stroke();
    }
    const n = this.race.n; const r = Math.max(1.8, BALL_R * s * 1.3);
    for (let i = n - 1; i >= 0; i--) {
      c.fillStyle = ballColor(i, this.o.dark); c.beginPath(); c.arc(this.X(this.pos[i * 3]), this.Y(this.pos[i * 3 + 1]), i === this.o.me ? r + 1.2 : r, 0, TAU); c.fill();
      if (i === this.o.me) { c.strokeStyle = this.ink; c.lineWidth = 1.2; c.stroke(); }
    }
  }
}

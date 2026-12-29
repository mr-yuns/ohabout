// 부품 규격(디자인 시스템) 재발 방지: 단추·입력·칩 계열 선택자의 글자 크기·둥글기·높이·안쪽 여백은
// 규격 토큰(var(--…)) 또는 규격의 단계 값만 씁니다. 규격 표는 저장소 밖 점검 기록(SPEC.md)에 있고, 값은 styles.css :root 토큰과 같습니다.
//   글자: --fs-* 토큰만 · 둥글기: --r-* 토큰 또는 0·4·6·10·16·20·50%·999px · 높이: --h-* 토큰 또는 16·18·20·24·28·32·36·40
//   안쪽 여백: --sp-* 토큰 또는 0·4·8·12·16·24·32(4 눈금)
// 새 화면 CSS 가 "이 자리만 10px" 처럼 덮어써 같은 부품의 모양이 늘어나는 것을 막습니다. 꼭 다른 값이 필요하면 아래 EXEMPT 에 이유와 함께 적습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../src/', import.meta.url);
const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.css') && !f.startsWith('theme/'));
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

// 단추·입력·칩 계열: 선택자 맨 끝 겹선택자의 class 이름(마지막 '-' 조각이 아래 낱말로 끝남: .btn .icon-btn .c-gchip .side-find …)이나 요소 이름으로 고릅니다.
// 부품 안 조각(.solo-chip-st 점, .select-caret, .picker-text)과 가상 요소(::before·::after 장식·누름 자리 넓히기)는 부품 모양이 아니라 뺍니다.
export const FAMILY = /(btn|button|chip|pill|badge|tag|kbd|input|select|search|find|choice|seg|toggle|switch|picker|send|swatch|field)$/;
// 탭·줄 끝 ⋯·바로 가기·복사·동작 칩처럼 누르는 부품(MF-13): 마지막 조각이 이 낱말 그대로일 때만(.svc-tab .board-more .code-copy .svc-act …, '.compact' 같은 낱말 꼬리는 아님)
export const FAMILY_WORD = /^(tab|more|go|copy|act|edit|refresh)$/;
const FAMILY_TAGS = /^(button|input|textarea|select|kbd)$/;
const PROPS = /^(font|font-size|border-radius|border-(top|bottom)-(left|right)-radius|border-(start|end)-(start|end)-radius|height|min-height|padding(-(top|right|bottom|left|block|inline)(-(start|end))?)?)$/;

const STEP = {
  radius: new Set([0, 4, 6, 10, 16, 20, 999]),
  height: new Set([0, 16, 18, 20, 24, 28, 32, 36, 40]),
  space: new Set([0, 4, 8, 12, 16, 24, 32]),
};
const kindOf = (prop) => prop === 'font-size' ? 'font' : prop.includes('radius') ? 'radius' : prop.includes('height') ? 'height' : 'space';
const TOKEN = { font: /^var\(--fs-/, radius: /^var\(--r-/, height: /^var\(--(h-|tap)/, space: /^var\(--sp-/ };

// 값 하나(공백으로 나눈 조각)가 규격에 맞는지
const okPart = (kind, part) => {
  if (/^var\(--/.test(part)) return TOKEN[kind].test(part) || (kind !== 'font' && /^var\(--(r-|h-|sp-|head-|tab-)/.test(part));
  if (/^(0|auto|none|inherit|initial|unset|100%|50%|fit-content|min-content|max-content)$/.test(part)) return true;
  const m = /^(-?\d*\.?\d+)px$/.exec(part);
  if (m) return kind !== 'font' && STEP[kind].has(Math.abs(Number(m[1])));
  return false;
};
// calc()·min()·max() 안의 px 숫자도 단계 값이어야 함(토큰과 섞어 쓰는 것은 허용)
const okValue = (kind, value) => {
  const v = value.replace(/!important/, '').trim();
  if (/^(calc|min|max|clamp)\(/.test(v)) return [...v.matchAll(/(\d*\.?\d+)px/g)].every((m) => kind !== 'font' && STEP[kind].has(Number(m[1])));
  return v.split(/\s+(?![^(]*\))/).every((p) => okPart(kind, p));
};

const lastCompound = (sel) => {
  let d = 0, last = 0; for (let i = 0; i < sel.length; i++) { const ch = sel[i]; if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--; else if (!d && (ch === ' ' || ch === '>' || ch === '+' || ch === '~')) last = i + 1; }
  return sel.slice(last).replace(/::?[\w-]+(\([^)]*\))?/g, (m) => /^:(is|where|not|has)\(/.test(m) ? m : '');
};
export const isFamily = (sel) => {
  if (/::?(before|after|-webkit-[\w-]+|placeholder|selection)\b/.test(sel.split(/[\s>+~]+/).pop())) return false;
  const comp = lastCompound(sel.trim()).replace(/:(not|has)\([^)]*\)/g, '');
  const tag = /^([a-z][\w-]*)/i.exec(comp)?.[1];
  if (tag && FAMILY_TAGS.test(tag)) return true;
  return [...comp.matchAll(/\.([\w-]+)/g)].some((m) => { const last = m[1].split('-').pop(); return FAMILY.test(last) || FAMILY_WORD.test(last); });
};
// 여러 줄 글 상자(textarea·.input.area)의 높이는 줄 수로 정하는 내용 높이라 높이 단계를 보지 않음(SPEC 1.3 '글 상자: 내용')
const multiLine = (sel) => /(^|[\s>+~(])textarea\b|\.(input\.area|area|[\w-]*textarea|composer-input|flow-condition-input)\b/.test(lastCompound(sel));
const splitTop = (s) => { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--; if (ch === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };

// CSS 를 읽어 [파일, 선택자, 속성, 값, 줄] 목록으로
export function declarations(file, text) {
  const out = []; const t = strip(text); const re = /([^{}]+)\{([^{}]*)\}/g; let m;
  while ((m = re.exec(t))) {
    const pre = m[1].trim(); if (pre.startsWith('@')) continue;
    const line = t.slice(0, m.index + m[0].indexOf('{')).split('\n').length;
    const sels = splitTop(pre.replace(/^[^{]*@[^{]*\{/, ''));
    for (const d of m[2].split(';')) {
      const dm = /^\s*([-\w]+)\s*:\s*([\s\S]+?)\s*$/.exec(d); if (!dm) continue;
      const prop = dm[1].toLowerCase(); if (!PROPS.test(prop)) continue;
      for (const sel of sels) {
        if (!isFamily(sel) || (/height/.test(prop) && multiLine(sel))) continue;
        let value = dm[2].trim();
        if (prop === 'font') { const fm = /(?:^|\s)((?:var\([^)]*\)|[\d.]+(?:px|rem|em)|inherit))(?:\/|\s)/.exec(value + ' '); if (!fm) continue; value = fm[1]; } // font 줄임말은 크기 조각만
        out.push({ file, sel, prop: prop === 'font' ? 'font-size' : prop, value, line });
      }
    }
  }
  return out;
}

// 예외: [파일, 선택자(정확히), 속성, 이유]
const EXEMPT = [
  ['shell.css', '.palette-input', 'height', '명령 찾기 창 머리 줄(입력 칸이 아니라 창 머리 높이 52, 안의 입력은 테두리 없음)'],
  ['styles.css', '.palette-input', 'height', '위와 같은 창 머리 줄의 기본 정의'],
  ['components/wordGames.css', '.word-body.phone .word-input', 'font-size', '폰 화면도 읽는 부품: 16px 아래면 iOS 가 화면을 확대함'],
  ['components/wordGames.css', '.word-body.phone .word-choice', 'min-height', '폰 화면도 읽는 부품: 누르는 칸 44'],
  ['ui/glass.css', '.code-field', 'font-size', 'Mac·폰이 함께 읽는 인증번호 칸: 16px 아래면 iOS 가 화면을 확대함'],
  ['shell.css', '.compact-pane-switch', 'padding', '회색 바탕의 자리(--tk-*)에 흰 바탕이 네 둘레 3으로 들어가게 한 셈'],
  // 이름 꼬리(-more·-act·-edit)만 같고 단추 모양 부품이 아닌 것: 묶음 칸·안내 글줄·목록 줄
  ['home.css', '.ai-start-more', 'padding', '새 작업 화면의 아래 묶음 칸(단추가 아님)'],
  ['components/serviceBots.css', '.svc-file-edit', 'padding', '서비스 봇 파일 고치기 칸(입력과 단추를 담는 묶음)'],
  ['styles.css', '.palette-more', 'padding', '찾기 창의 안내 글줄(더 있음·찾지 못함), 단추가 아님'],
  ['home.css', '.solo-more', 'padding-left', '작업 목록의 "n개 더" 글 줄: 왼쪽 여백은 위 줄의 제목 시작선(아이콘 자리)에 맞춤'],
  ['styles.css', '.emoji-picker', 'height', '이모지 선택 판(단추가 아니라 판 전체의 높이)'],
  ['styles.css', '.agent-more', 'min-height', '설정 › 에이전트 목록 맨 아래 "더 보기" 줄: 목록 줄 높이(두 줄 메뉴 항목 44)와 같음'],
  ['styles.css', '.code-more', 'padding', '코드 블록 아래 "모두 보기" 글 줄: 코드 상자 안쪽 여백(12)에 글 시작을 맞춤'],
  ['styles.css', '.dock > .status-line > .status-act', 'height', '입력칸 위 상태 줄의 글 단추: 상태 줄 높이 변수(--status-h 20)를 따름'],
  ['styles.css', '.dock > .status-line > .status-act', 'padding', '위와 같은 상태 줄 글 단추: 줄 글과 붙여 둔 좌우 6'],
];
const exempt = (d) => EXEMPT.some(([f, s, p]) => f === d.file && s === d.sel && p === d.prop);

export function offSpec(texts) {
  const bad = [];
  for (const [f, t] of Object.entries(texts)) for (const d of declarations(f, t)) {
    if (exempt(d)) continue;
    if (!okValue(kindOf(d.prop), d.value)) bad.push(`${d.file}:${d.line} ${d.sel} { ${d.prop}: ${d.value} }`);
  }
  return bad;
}

const texts = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
if (process.env.DESIGN_TOKENS_LIST) console.log(offSpec(texts).join('\n')); // 목록만 보기: DESIGN_TOKENS_LIST=1 node --test test/designTokens.test.mjs

test('단추·입력·칩 계열의 글자·둥글기·높이·안쪽 여백은 규격 토큰·단계 값만 씀', () => {
  assert.deepEqual(offSpec(texts), []);
});

test('규격 밖 값을 새로 넣으면 잡음(시험 자체 확인)', () => {
  const bad = offSpec({ 'x.css': '.btn.sm { padding: 0 10px; height: 30px; border-radius: 7px; font-size: 12px; } .side .c-gchip { height: 22px } .tag { font: 11.5px/22px var(--mono) }'
    + ' .card { padding: 10px; } .row .chip::after { min-height: 44px } .solo-chip-st { height: 7px } textarea { min-height: 88px }' }); // 뒤 줄 넷은 계열 밖·장식·글 상자라 안 셈
  assert.equal(bad.length, 6);
  assert.deepEqual(offSpec({ 'x.css': '.btn.sm { padding: 0 var(--sp-2); height: var(--h-sm); border-radius: var(--r-ctl); font-size: var(--fs-meta); } .chip { padding: 0 8px; height: 20px }' }), []);
  // 탭·⋯·복사·동작 칩(MF-13)도 잡고, '.compact'·'.svc-tab-n' 처럼 낱말 꼬리만 같은 것은 안 셈
  const word = offSpec({ 'x.css': '.svc-tab { height: 38px } .row:hover .board-more { width: 26px; height: 26px } .code-copy { padding: 0 7px } .svc-act { border-radius: 7px } .set-pic-edit { height: 26px }'
    + ' .gh-flow.compact { padding: 10px } .svc-tab-n { height: 13px } .au-devact { padding: 0 14px }' });
  assert.equal(word.length, 5);
});

test('예외 목록은 실제로 있는 선언만 가리킴(지운 선언이 남지 않게)', () => {
  const all = Object.entries(texts).flatMap(([f, t]) => declarations(f, t));
  const stale = EXEMPT.filter(([f, s, p]) => !all.some((d) => d.file === f && d.sel === s && d.prop === p));
  assert.deepEqual(stale, []);
});

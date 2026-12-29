// 폰 부품 규격(SPEC 2장) 재발 방지: 단추·입력·칩 계열 선택자의 글자 크기·둥글기·높이·안쪽 여백은 토큰(var(--…)) 또는 규격 단계 값만 씁니다.
// 2026-12-13 부품 전수 측정(probe)에서 화면마다 덮어쓴 값(padding 10px·14px, 높이 34·42, 둥글기 22 등) 때문에 같은 부품이 여러 모양이었어요.
// 새 값이 필요하면 먼저 규격(SPEC 2장)과 토큰을 고치고, 부품이 아닌 것(손잡이·표시선·숨긴 칸)만 아래 EXCEPT 에 까닭과 함께 둡니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));
const files = [dir('../src/mobile.css'), ...readdirSync(dir('../src/ui')).filter((f) => f.endsWith('.css')).map((f) => dir(`../src/ui/${f}`))];
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');

// 단계(SPEC 0·2장, px). rem 은 16 을 곱해 비교합니다(폰 토큰과 같은 기준).
const SPACE = [0, 4, 8, 12, 16, 24, 32];
const RADIUS = [0, 4, 6, 8, 10, 12, 16, 20, 999];
const HEIGHT = [0, 18, 20, 21, 24, 28, 32, 36, 40, 44, 48, 50, 52];
// 부품 이름(클래스를 - 로 나눈 조각 가운데 하나). 마지막 조각이 부품 안의 부분(아이콘·글·줄 등)이면 부품이 아님.
const WORD = /^(btn|button|chip|pill|badge|tag|kbd|input|field|select|search|choice|seg|switch|toggle|picker|send|tab|in|attach|clear|cancel)$/;
const PART = /^(icon|dot|label|text|name|title|sub|wrap|list|group|head|row|line|mark|glyph|img|tile|face|n|hint|note|foot|lead|screen|section|pane|body|top|bar|rows|area)$/;
const TAG = /^(input|textarea|select|button)\b/;

// 부품이 아닌 것(까닭과 함께). [선택자(정규식), 속성, 까닭]
const EXCEPT = [
  [/^(input)?\.switch$/, 'height', '스위치: iOS 스위치와 같은 51×31'],
  [/^\.switch::after$/, 'height', '스위치 손잡이(원): 스위치 높이 31 에서 위아래 2 를 뺀 크기'],
  [/^\.choice$/, 'height', '화면에 보이지 않는 라디오(1px, 줄 전체가 누름 자리)'],
  [/^\.also-toggle input$/, 'height', '눈에 보이지 않는 체크 칸(1px, 토글 전체가 누름 자리)'],
  [/^\.sheet:not\(\.full\) \.sheet-cancel$/, 'height', '눈에 보이지 않고 화면 읽기 기능에만 있는 시트 닫기 단추(1px)'],
  [/^\.sheet\.full \.ps-head \+ \.sheet-cancel$/, 'height', '사진 큰 목록의 닫기 단추도 화면 읽기 기능에만(1px, 확정 시안 D-13)'],
  [/^\.color-well$/, 'height', '강조색 견본에 겹친 투명한 색 고르기 칸(견본 크기 그대로)'],
  [/^\.m-saved \.row-body > button$/, 'min-height', '저장된 계정 목록 줄(아바타 + 두 줄 글, SPEC 2.6 목록 줄)'],
  [/\.seg\.seg-n button\.on::after$/, 'height', '고른 탭 아래 2px 표시선'],
  [/\.seg\.seg-n button\.on::after$/, 'border-radius', '고른 탭 아래 2px 표시선의 끝 둥글기'],
  [/^\.emoji-picker$/, 'height', '이모지 선택 판 전체의 높이(종류 줄은 그대로, 목록만 굴러가게)'],
  [/^\.room-shelf \.chat-chip$/, 'padding-inline', '모아보기의 종류 칩 넷: 영어에서도 한 줄에 다 보이게 확정 시안이 정한 10(다른 칩은 12)'],
];
// 여러 줄 글 상자의 최소 높이는 내용·자리마다 다름(SPEC 3장 '내용 높이로 늘어나는 글 상자')
const multiLine = (sel) => /(^|[\s>])textarea\b|\.memo-input\b|\.ak-handoff\b/.test(sel);

const splitTop = (s) => { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
const lastCompound = (sel) => { let d = 0, at = 0; for (let i = 0; i < sel.length; i++) { const ch = sel[i]; if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--; else if (!d && /[\s>+~]/.test(ch)) at = i + 1; } return sel.slice(at); };
export const isControl = (sel) => {
  const lc = lastCompound(sel).replace(/::?[\w-]+(\([^)]*\))?/g, '');
  if (TAG.test(lc)) return true;
  return [...lc.matchAll(/\.([\w-]+)/g)].some(([, c]) => { const parts = c.split('-'); return parts.some((p) => WORD.test(p)) && !PART.test(parts[parts.length - 1]); });
};
const px = (v, u) => Number(v) * (u === 'rem' ? 16 : 1);
// 값 하나가 규격 안인지: 토큰(var())을 쓴 식이면 통과, 아니면 길이마다 단계 안이어야 함
export const valueOk = (prop, value) => {
  const v = value.replace(/!important/, '').trim();
  if (/var\(--/.test(v)) return true;
  if (/^(0|auto|inherit|initial|unset|none|fit-content|max-content|min-content)$/.test(v)) return true;
  if (prop === 'font-size') return false; // 글자 크기는 토큰만(SPEC 0장 글자 단계)
  const steps = prop === 'border-radius' ? RADIUS : prop.endsWith('height') ? HEIGHT : SPACE;
  for (const tok of v.split(/\s+/)) {
    if (/^-?[\d.]+%$/.test(tok) || tok === '0' || tok === 'auto') continue;
    const m = /^(-?[\d.]+)(px|rem)$/.exec(tok);
    if (!m) return false; // em·calc(토큰 없음)·그 밖의 단위는 규격 밖
    const n = Math.abs(px(m[1], m[2]));
    if (prop === 'border-radius' && n >= 50) continue; // 알약·원
    if (!steps.some((s) => Math.abs(s - n) < 0.01)) return false;
  }
  return true;
};
const PROPS = /^(font-size|border-radius|height|min-height|padding|padding-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))$/;

export function offSpec(sources) {
  const bad = [];
  for (const [f, src] of sources) {
    for (const m of strip(src).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sels = splitTop(m[1].trim()).filter((s) => !s.startsWith('@') && isControl(s));
      if (!sels.length) continue;
      for (const d of m[2].split(';')) {
        const dm = /^\s*([-\w]+)\s*:\s*([\s\S]+)$/.exec(d);
        if (!dm || !PROPS.test(dm[1])) continue;
        const [, prop, value] = dm;
        if (valueOk(prop, value)) continue;
        for (const sel of sels) {
          if (prop === 'min-height' && multiLine(sel)) continue;
          if (EXCEPT.some(([re, p]) => re.test(sel) && p === prop)) continue;
          bad.push(`${f.split('/src/')[1]}: ${sel} { ${prop}: ${value.trim()} }`);
        }
      }
    }
  }
  return bad;
}

test('단추·입력·칩 계열의 글자 크기·둥글기·높이·안쪽 여백은 토큰 또는 SPEC 단계 값만 써요', () => {
  assert.deepEqual(offSpec(files.map((f) => [f, readFileSync(f, 'utf8')])), []);
});

test('규격 밖 값을 새로 넣으면 걸려요(시험이 실제로 잡는지)', () => {
  const caught = (css) => offSpec([['/src/x.css', css]]);
  assert.equal(caught('.save-btn { padding: 10px; }').length, 1);
  assert.equal(caught('.room-chip { height: 22px; }').length, 1);
  assert.equal(caught('.ms-field input { font-size: 15px; }').length, 1);
  assert.equal(caught('.m-in { border-radius: 14px; }').length, 1);
  assert.equal(caught('.card .btn.small { padding: 0 6px; }').length, 1);
  // 규격 안 값·토큰·부품이 아닌 것은 통과
  assert.deepEqual(caught('.save-btn { padding: 0 12px; min-height: var(--tap); border-radius: var(--r-md); font-size: var(--fs-sub); }'), []);
  assert.deepEqual(caught('.chip-row { padding: 10px; } .tab-icon { height: 26px; } .room-name { padding: 2px; }'), []);
  assert.deepEqual(caught('.composer-field { min-height: calc(var(--composer-control) - 2px); }'), []);
});

test('폰 :root 에 입력칸 글자(--fs-input 1rem)와 큰 단추 높이(--h-big 50) 토큰이 있어요', () => {
  const root = strip(readFileSync(dir('../src/mobile.css'), 'utf8'));
  assert.match(root, /--fs-input:\s*1rem;/);
  assert.match(root, /--h-big:\s*50px;/);
});

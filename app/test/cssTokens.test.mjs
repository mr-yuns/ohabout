import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../src/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.css'));
const css = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]));

// 글자 크기·둥글기·단추 높이는 :root 토큰으로만 씁니다. 아래만 예외입니다(아바타 속 글자, 이모지, 모바일 제목, 막대·표시선).
const FONT_OK = /^(10\.5px|8\.5px|9px|11px|13px|17px|19px|\.93em)$/;

test('font-size 는 토큰으로만 쓰고, 예외는 아바타·이모지·모바일 제목뿐', () => {
  const bad = [];
  for (const [f, t] of Object.entries(css)) {
    for (const m of t.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const v of m[2].matchAll(/font-size:\s*([^;}]+)/g)) {
        const val = v[1].trim();
        if (val.startsWith('var(--fs-') || val === 'inherit') continue;
        const sel = m[1].trim();
        const exempt = /\.avatar|\.emoji-btn|\.mono|\.home-head h1/.test(sel) && FONT_OK.test(val);
        if (!exempt) bad.push(`${f}: ${sel.slice(-60)} { font-size: ${val} }`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('border-radius 는 토큰으로만 쓰고, 3px 이하 막대·표시선만 예외', () => {
  const bad = [];
  for (const [f, t] of Object.entries(css)) {
    for (const m of t.matchAll(/border-radius:\s*([^;}]+)/g)) {
      const toks = m[1].trim().split(/\s+/);
      for (const k of toks) {
        if (/^var\(--(r-(sm|md|lg|xl|xxl|pill|in)|cmp-radius)\)$/.test(k) || k === '0' || k === '50%' || k === 'inherit') continue;
        const px = /^(\d+)px$/.exec(k);
        if (px && Number(px[1]) <= 3) continue;
        bad.push(`${f}: border-radius: ${m[1].trim()}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test(':root 에 글자 6단계·둥글기 6단계·단추 높이 3단계가 정의됨', () => {
  const root = css['styles.css'];
  const want = {
    '--fs-xs': '11px', '--fs-sm': '12px', '--fs-md': '13px', '--fs-lg': '14px', '--fs-xl': '16px', '--fs-xxl': '22px',
    '--r-sm': '6px', '--r-md': '8px', '--r-lg': '12px', '--r-xl': '14px', '--r-xxl': '16px', '--r-pill': '999px',
    '--h-sm': '28px', '--h-md': '32px', '--h-lg': '40px',
  };
  for (const [k, v] of Object.entries(want)) assert.match(root, new RegExp(`${k}:\\s*${v}\\b`));
});

test('모든 var(--fs-*/--r-*/--h-*) 는 정의된 토큰만 부름', () => {
  const all = Object.values(css).join('\n');
  const defined = new Set([...all.matchAll(/(--(?:fs|r|h)-[a-z]+):/g)].map((m) => m[1]));
  const used = new Set([...all.matchAll(/var\((--(?:fs|r|h)-[a-z]+)\)/g)].map((m) => m[1]));
  for (const u of used) assert.ok(defined.has(u), `${u} 미정의`);
});

test('단추(.btn)는 작은 28·보통 32·큰 40 높이 토큰을 씀', () => {
  const t = css['styles.css'];
  assert.match(t, /\.btn\.sm \{ height: var\(--h-sm\)/);
  assert.match(t, /\.btn\.lg \{ height: var\(--h-lg\)/);
  assert.match(t, /height: var\(--h-md\); padding: 0 12px; border-radius: var\(--r-md\); flex: none;/);
  assert.doesNotMatch(t, /\.modal-foot \.btn \{ height: 36px/);
});

test('CSS 괄호 짝이 맞음: 남은 } 하나가 그 뒤의 규칙을 모두 무시하게 만듦', () => {
  for (const [f, s] of Object.entries(css)) {
    let depth = 0;
    for (const [i, ch] of [...s.replace(/"[^"\n]*"|'[^'\n]*'/g, '""')].entries()) {
      if (ch === '{') depth += 1;
      else if (ch === '}') { depth -= 1; assert.ok(depth >= 0, `${f}: 짝 없는 } (${i}번째 글자 근처)`); }
    }
    assert.equal(depth, 0, `${f}: 닫히지 않은 {`);
  }
});

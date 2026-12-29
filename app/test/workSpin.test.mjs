// 'AI가 일하는 중' O 고리(2026-12-21 소유자 결정): Mac·폰 공용 부품 ui/WorkSpin.jsx 와 loading.css F.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCENT_PRESETS, contrast, customAccentVars } from '../core/accent.mjs';
import fs, { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-work-spin-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'work-spin.mjs');
await build({ entryPoints: [fileURLToPath(new URL('../src/ui/WorkSpin.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { WorkSpin, WORK_DOTS } = await import(pathToFileURL(out).href);

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('WorkSpin: .spin 크기 셋 그대로, 점 여섯(60° 간격), 늦춤은 50ms 의 배수, 화면 읽기는 label 이 있을 때만', () => {
  const html = renderToStaticMarkup(React.createElement(WorkSpin));
  assert.match(html, /^<i class="spin sm work" aria-hidden="true">(<b style="--a:\d+deg;--k:[\d.]+;--dl:-?[\d.]+s"><\/b>){6}<\/i>$/);
  assert.deepEqual(WORK_DOTS.map(([a]) => a), [0, 60, 120, 180, 240, 300]);
  for (const [, k, dl] of WORK_DOTS) {
    assert.ok(k >= 0.4 && k <= 0.65, '흩어지는 거리는 고리 반지름의 0.4~0.65배(12px 에서 칸 밖으로 2px 남짓)');
    assert.ok(Math.abs(dl * 1000 / 50 - Math.round(dl * 1000 / 50)) < 1e-9, '늦춤은 50ms(3칸)의 배수');
  }
  assert.match(renderToStaticMarkup(React.createElement(WorkSpin, { size: 'md', label: '하는 중' })), /^<i class="spin md work" role="img" aria-label="하는 중">/);
});

test('loading.css F: 강조색 점, 움직임 줄이기는 멈춘 점 셋, 숨은 창·화면 밖에서는 점도 멈춤', () => {
  const css = read('../src/loading.css');
  assert.match(css, /\.spin\.work \{[^}]*color: var\(--accent\);[^}]*animation: none;/);
  assert.match(css, /\.spin\.work > b \{ color: inherit !important; font: inherit; overflow: visible !important; max-width: none !important;[^}]*\}/, '둘러싼 곳의 b 규칙(색·overflow hidden)이 점을 바꾸거나 잘라 내지 않게');
  // 상자를 줄인 서비스 봇 자리는 고리 크기(--spin-s)도 같이 줄여요
  const svc = read('../src/components/serviceBots.css');
  for (const [sel, px] of [['svc-row-end', 12], ['svc-st', 10], ['svc-line-icon', 14], ['svc-waitline', 13], ['svc-runcard-h', 14]]) assert.match(svc, new RegExp(`\\.${sel} \\.spin\\.work \\{ --spin-s: ${px}px; \\}`), sel);
  assert.match(css, /\.spin\.work > b::before \{[^}]*animation: work-o 2s steps\(6\) infinite; animation-delay: var\(--dl\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.spin \{ animation: none !important; \}\n  \.spin\.work > b \{ display: none; \}/);
  assert.match(css, /html\[data-reduced-motion\] \.spin\.work > b \{ display: none; \}/);
  assert.match(css, /html\[data-page-hidden\] \.spin\.work > b::before, \.spin\.work\[data-offscreen\] > b::before \{ animation-play-state: paused !important; \}/);
  // 움직이는 값은 transform·opacity 뿐(합성만)
  const kf = css.match(/@keyframes work-o \{[\s\S]*?\n\}/)[0];
  assert.doesNotMatch(kf.replace(/transform:|opacity:/g, ''), /[a-z-]+:\s/);
});

test('AI가 일하는 중 자리는 모두 O 고리, 사람이 누른 처리 중·로그인 연결 확인·업데이트·! 명령은 강조색 호 그대로', () => {
  const dir = new URL('../src/components/', import.meta.url);
  const all = readdirSync(dir).filter((f) => f.endsWith('.jsx')).map((f) => [f, read(`../src/components/${f}`)]);
  const accent = all.filter(([, s]) => /spin (sm|md) accent/.test(s)).map(([f]) => f).sort();
  // AiChat: 내가 친 ! 명령 줄(폰은 무채색 스피너), WordGames·SecretGames: 사람이 누른 단추의 처리 중, SvcWiz: 바깥 화면에서 로그인·허락을 끝내기를 기다리는 줄, recoveryParts: 다른 기기의 승인을 기다림
  assert.deepEqual(accent, ['AiChat.jsx', 'Auth.jsx', 'Rail.jsx', 'SecretGames.jsx', 'SvcWiz.jsx', 'WordGames.jsx', 'recoveryParts.jsx']);
  // 게임: 단추 처리 중은 Spin(강조색 호), AI 심판이 판정하는 줄만 Work(O 고리)
  const word = read('../src/components/WordGames.jsx'), secret = read('../src/components/SecretGames.jsx');
  assert.equal((word.match(/<Work \/>/g) || []).length, 3, '끝말·초성/퀴즈·스무고개 판정 줄 셋(출제 중 줄은 머리 알약이 돌아서 글만)');
  assert.equal((secret.match(/<Work \/>/g) || []).length, 1, '비밀 게임 판정 줄 하나');
  // 서비스 봇 실행 중(카드 머리·대화 기다림 줄·목록·머리·홈 줄)도 폰 진행 카드와 같은 O 고리
  assert.equal(all.filter(([, s]) => /<i className="spin" aria-hidden="true" \/>/.test(s)).map(([f]) => f).filter((f) => /^(Message|ServiceBot)/.test(f)).length, 0);
  for (const f of ['Message', 'ServiceBotChat', 'ServiceBots', 'ServiceBotHome']) assert.match(read(`../src/components/${f}.jsx`), /<WorkSpin size="md" \/>/, f);
  for (const f of ['AgentStatus', 'AiTaskCard', 'SessionInfo', 'FlowBar', 'FlowPanel', 'Game', 'HomeBoard', 'InfoPanel', 'Room', 'SessionDesk', 'Sidebar', 'StatusLine', 'WorkspacePanel']) {
    assert.match(read(`../src/components/${f}.jsx`), /<WorkSpin( label=(\{[^}]*\}|"[^"]*"))? \/>/, f);
  }
  // 대화 안 도구 줄에는 고리가 없어요(2026-12-22 소유자 결정): 도는 고리는 입력칸 위 상태 줄과 보조 에이전트 칸 맨 아래 '지금 하는 일' 줄 하나에만(머리에는 흐른 시간만)
  assert.doesNotMatch(read('../src/components/AiParts.jsx'), /WorkSpin/);
  assert.equal((read('../src/components/AgentPane.jsx').match(/<WorkSpin/g) || []).length, 1);
  assert.doesNotMatch(readFileSync(new URL('../../mobile/src/ui/AiSteps.jsx', import.meta.url), 'utf8'), /Spin/);
  // 폰 채널 정보의 구성원 줄은 도는 고리 대신 플랫폼 그림 하나(시안 21)
  const phone = ['Game'].map((f) => readFileSync(new URL(`../../mobile/src/ui/${f}.jsx`, import.meta.url), 'utf8'));
  for (const s of phone) { assert.doesNotMatch(s, /spin sm accent/); assert.match(s, /<WorkSpin \/>/); }
  assert.match(readFileSync(new URL('../../mobile/src/ui/parts.jsx', import.meta.url), 'utf8'), /if \(accent\) return <WorkSpin size=\{small \? 'md' : 'lg'\} label=\{label\} role="status" \/>;/);
});

test('O 고리의 대비: 가장 옅을 때도 바탕과 3:1 이상(강조색 아홉과 직접 고른 색, 밝게·어둡게, 고른 줄 위까지), 멈춘 점 셋도 같은 색', () => {
  const css = read('../src/loading.css'), theme = read('../src/theme/tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const decls = (head) => { const i = theme.indexOf(`${head} {`); return i < 0 ? {} : Object.fromEntries([...theme.slice(theme.indexOf('{', i) + 1, theme.indexOf('}', i)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])); };
  const rgb = (v) => { const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(v); return m ? [[+m[1], +m[2], +m[3]], +(m[4] ?? 1)] : [[1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)), 1]; };
  const over = (top, ground, a) => `#${rgb(top)[0].map((c, i) => Math.round(c * a + rgb(ground)[0][i] * (1 - a)).toString(16).padStart(2, '0')).join('')}`;
  const faint = Math.min(...[...css.match(/@keyframes work-o \{[\s\S]*?\n\}/)[0].matchAll(/opacity: ([\d.]+)/g)].map((m) => +m[1]));
  const ink = (mode) => (mode === 'dark' && /:where\(:root\[data-theme="dark"\]\) \.spin\.work \{ color: var\(--accent-ink\); \}/.test(css) ? '--accent-ink' : '--accent');
  const low = [];
  for (const mode of ['light', 'dark']) {
    const dark = mode === 'dark' ? '[data-theme="dark"]' : '';
    const base = { ...decls(':root'), ...(dark ? decls(`:root${dark}`) : {}) };
    const plain = ['--bg', '--panel', '--surface', '--side-bg', '--tray', '--chip'].map((k) => base[k]);
    const [, picked] = rgb(base['--side-on']);
    const grounds = [...plain, ...[base['--tray'], base['--side-bg']].map((g) => over(base['--side-on'], g, picked))];
    // 색 입히기 "앱 전체"(data-tint="full"): 창 바탕과 고른 줄에 강조색이 섞임(tokens.css 와 같은 비율)
    const share = (name) => { const m = new RegExp(`:root${dark.replace(/[[\]]/g, '\\$&')}\\[data-tint="full"\\] \\{[^}]*${name}: color-mix\\(in srgb, var\\(--accent\\) (\\d+)%`).exec(theme); assert.ok(m, name); return m[1] / 100; };
    const tinted = (fill) => { const tray = over(fill, base['--tray'], share('--tray')); return [tray, over(fill, tray, share('--side-on'))]; };
    const colors = ACCENT_PRESETS.map(({ value }) => { const t = { ...base, ...(value === 'blue' ? {} : decls(`:root${dark}[data-accent="${value}"]`)) }; return [value, t[ink(mode)], t['--accent']]; });
    for (const hex of ['#ffe600', '#00e5ff', '#ff9ecb', '#111111', '#fafafa', '#2563d9']) {
      const v = customAccentVars(hex), m = dark ? 'd' : 'l';
      colors.push([`custom ${hex}`, v[ink(mode) === '--accent-ink' ? `--cx-ink-${m}` : `--cx-accent-${m}`], v[`--cx-accent-${m}`]]);
    }
    for (const [name, color, fill] of colors) for (const g of [...grounds, ...tinted(fill)]) { const r = contrast(over(color, g, faint), g); if (r < 3) low.push(`${mode} ${name} ${color}/${g} ${r.toFixed(2)}`); }
  }
  assert.deepEqual(low, []);
  // 움직임 줄이기: 점을 숨기고 같은 색(currentColor)으로 멈춘 점 셋. 투명도를 낮추지 않아요
  for (const rule of [...css.matchAll(/\.spin:not\(\.icon-spin\) \{([^}]*)\}/g)].map((m) => m[1])) { assert.match(rule, /currentColor 62%/); assert.doesNotMatch(rule, /opacity|[^-]color:/); }
});

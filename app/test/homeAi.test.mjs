// 홈: 새 세션의 처음 플랫폼과 세션 목록의 탭 기억
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIST_W_KEY, forgetListWidth, newSessionAi, readHomeTab, readLastAi, writeHomeTab, writeLastAi } from '../src/lib/homeAi.js';
import { readFileSync } from 'node:fs';

test('새 세션의 처음 플랫폼: 기본 AI → 마지막으로 고른 것 → 쓸 수 있는 것', () => {
  assert.equal(newSessionAi({ last: 'codex', defaultAi: 'claude' }), 'claude');
  assert.equal(newSessionAi({ last: 'codex', defaultAi: 'claude', usable: k => k !== 'claude' }), 'codex');
  assert.equal(newSessionAi({ last: 'codex', defaultAi: 'claude', usable: (k) => k !== 'codex' }), 'claude');
  assert.equal(newSessionAi({ last: '', defaultAi: 'none', usable: (k) => k === 'codex' }), 'codex');
  const box = new Map();
  const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  assert.equal(readLastAi(storage), '');
  writeLastAi('codex', storage);
  writeLastAi('none', storage);
  assert.equal(readLastAi(storage), 'codex');
});

test('세션 목록의 탭 기억: 전체·Claude·Codex, 처음과 모르는 값은 전체', () => {
  const box = new Map();
  const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  assert.equal(readHomeTab(storage), 'claude');
  writeHomeTab('codex', storage);
  assert.equal(readHomeTab(storage), 'codex');
  writeHomeTab('', storage);
  assert.equal(readHomeTab(storage), 'claude');
  box.set('home:tab', 'gpt');
  assert.equal(readHomeTab(storage), 'claude');
  assert.equal(readHomeTab({ getItem: () => { throw new Error('x'); } }), 'claude');
});

test('에이전트 목록 너비: 대화 목록과 같은 값 하나(--side-w)를 쓰고 같은 손잡이로 바꿈, 예전에 따로 기억한 너비는 지움', () => {
  const box = new Map([[LIST_W_KEY, '420'], ['home:tab', 'codex']]);
  forgetListWidth({ removeItem: (k) => box.delete(k) });
  assert.deepEqual([...box.keys()], ['home:tab']);
  forgetListWidth({ removeItem: () => { throw new Error('막힘'); } }); // 저장소가 막혀도 그냥 지나감
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
  assert.match(css, /--side-w: 264px;/);
  assert.match(css, /\.sidebar \{ position: relative; z-index: 1; width: var\(--side-w\);/);
  assert.match(home, /\.solo-list \{ position: relative; width: var\(--side-w\);/);
  const jsx = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(jsx, /--list-w|LIST_WIDTH|readListWidth/); // 이 목록만의 너비는 없음
  assert.match(jsx, /useEffect\(\(\) => \{ forgetListWidth\(\); \}, \[\]\);/);
  // App 이 내려 준 같은 너비·손잡이를 씀(좁은 화면에서 겹쳐 뜰 때는 손잡이 없음)
  assert.match(jsx, /export default function Home\(\{ listWidth = SIDEBAR_W, listResize = null,/);
  assert.match(jsx, /resize=\{narrow \? null : listResize\}/);
  assert.match(jsx, /\{resize\}\n    <\/aside>/);
});

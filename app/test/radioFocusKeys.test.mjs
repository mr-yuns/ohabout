// 고르면 바로 저장되는 라디오 묶음(서비스 봇 권한 방식·누가 부를 수 있나): 방향키는 포커스만 옮기고 Space·Enter 로 골라요(fix-review).
// 권한을 넓히는 고르기(나 대신 판단·모든 권한·둔 곳의 구성원)는 확인 창을 거쳐요. 다른 라디오 묶음(Seg·MiniSeg 등)은 그대로 방향키로 골라요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { widensPermission } from '../src/lib/serviceBots.js';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { readKoSource } from './koSource.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-radio-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'ui.mjs');
await build({ entryPoints: [new URL('../src/ui.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const { radioKeys, radioFocusKeys } = await import(pathToFileURL(out).href);
const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

function group(n) {
  const log = [];
  const radios = Array.from({ length: n }, (_, i) => ({ disabled: false, getAttribute: () => null, focus: () => log.push(`focus ${i}`), click: () => log.push(`click ${i}`) }));
  const key = (handler, k, at = 0) => {
    let prevented = false;
    handler({ key: k, currentTarget: { querySelectorAll: () => radios }, target: { closest: () => radios[at] }, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  return { log, key };
}

test('radioFocusKeys: 방향키·Home·End 는 포커스만 옮기고 고르지 않아요', () => {
  const g = group(4);
  assert.equal(g.key(radioFocusKeys, 'ArrowRight', 0), true);
  assert.equal(g.key(radioFocusKeys, 'End', 0), true);
  assert.equal(g.key(radioFocusKeys, 'ArrowLeft', 0), true);
  assert.deepEqual(g.log, ['focus 1', 'focus 3', 'focus 3']);
  // Space·Enter 는 단추의 기본 동작(click)에 맡겨요
  assert.equal(g.key(radioFocusKeys, ' ', 1), false);
  assert.equal(g.key(radioFocusKeys, 'Enter', 1), false);
});

test('radioKeys(기본): 다른 묶음은 그대로 방향키로 골라요', () => {
  const g = group(3);
  g.key(radioKeys, 'ArrowDown', 0);
  assert.deepEqual(g.log, ['focus 1', 'click 1']);
});

test('서비스 봇 설정: 부를 수 있는 사람은 radioFocusKeys, 넓히는 고르기는 확인 창', () => {
  const src = read('src/components/ServiceBotSettings.jsx');
  assert.match(src, /role="radiogroup" aria-label="부를 수 있는 사람" onKeyDown=\{radioFocusKeys\}/);
  assert.doesNotMatch(src, /onKeyDown=\{radioKeys\}/);
  assert.match(src, /onClick=\{\(\) => pickWho\(w\.id\)\}/);
  assert.match(src, /if \(id === 'room'\) void run\('who', async \(\) => \{ const list = await readPeople\(bot\); if \(!gone\.current\) setWiden\(\{ kind: 'who', value: id, n: reachOf\(bot, list\) \}\); \}\);/);
  // 승인 방식은 설정과 대화 입력칸이 같은 부품이에요(소유자 결정 66). 넓히는 고르기의 확인은 그 부품 하나에 있어요
  assert.match(src, /<PermissionChip bot=\{bot\} save=\{saveChip\} \/>/);
  const chips = read('src/components/ServiceBotChips.jsx');
  assert.match(chips, /if \(widensPermission\(now, id\)\) setWiden\(id\);/);
  assert.deepEqual([['ask', 'auto'], ['ask', 'bypass'], ['auto', 'bypass'], ['bypass', 'ask'], ['auto', 'auto']].map(([a, b]) => widensPermission(a, b)), [true, true, true, false, false]);
  // 다른 묶음은 바꾸지 않음
  for (const f of ['src/components/MiniSeg.jsx', 'src/components/Presets.jsx', 'src/dialogs/Settings.jsx', 'src/components/ServiceBotTriggers.jsx']) assert.match(read(f), /onKeyDown=\{radioKeys\}/, f);
  // 색 고르기는 같은 방향키이되 [직접 선택]을 지나갈 때 색 고르기 창을 열지 않아요(S2M-11)
  assert.match(read('src/components/ThemePicker.jsx'), /const keys = \(e\) => \{ byKey\.current = true; radioKeys\(e\); byKey\.current = false; \};/);
});

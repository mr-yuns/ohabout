// 고르면 바로 저장되는 라디오 묶음(서비스 봇 권한 방식·누가 부를 수 있나): 방향키는 포커스만 옮기고 Space·Enter 로 골라요(fix-review).
// 권한을 넓히는 고르기(나 대신 판단·모든 권한·둔 곳의 구성원)는 확인 창을 거쳐요. 다른 라디오 묶음(Seg·MiniSeg 등)은 그대로 방향키로 골라요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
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

test('서비스 봇 설정: 누가 부를 수 있나는 radioFocusKeys, 넓히는 고르기는 확인 창(승인 방식은 대화 칩에서, 2026-12-16)', () => {
  const src = read('src/components/ServiceBotSettings.jsx');
  assert.match(src, /role="radiogroup" aria-label="누가 부를 수 있나" onKeyDown=\{radioFocusKeys\}/);
  assert.doesNotMatch(src, /aria-label="승인 방식"|pickPermission|PERMISSIONS/, '승인 방식은 설정 화면에 다시 두지 않음');
  assert.doesNotMatch(src, /onKeyDown=\{radioKeys\}/);
  assert.match(src, /onClick=\{\(\) => pickWho\(w\.id\)\}/);
  assert.match(src, /if \(id === 'room'\) setWiden\(\{ kind: 'who', value: id \}\);/);
  // 승인 방식을 넓히는 고르기(나 대신 판단·모든 권한)의 확인은 대화 칩에 있어요
  const chips = read('src/components/ServiceBotChips.jsx');
  assert.match(chips, /PERM_RANK\[id\] > PERM_RANK\[now\] && \(id === 'auto' \|\| id === 'bypass'\)\) setWiden\(id\)/);
  // 다른 묶음은 바꾸지 않음
  for (const f of ['src/components/MiniSeg.jsx', 'src/components/ThemePicker.jsx', 'src/components/Presets.jsx', 'src/dialogs/Settings.jsx', 'src/components/ServiceBotTriggers.jsx']) assert.match(read(f), /onKeyDown=\{radioKeys\}/, f);
});

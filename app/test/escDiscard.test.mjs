// 목록 안에서 한 줄을 고치는 칸(봇 기억·내 작업 방식)을 Esc 로 닫기: 바뀐 글이 있으면 먼저 묻고, 없으면 바로 닫아요(MR-12). 폰은 뒤로 가기가 같은 일을 해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-esc-discard-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'ui.mjs');
await build({ entryPoints: [path.join(here, '../src/ui.jsx')], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
const { useEscDiscard } = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { act } = await import('react');
const src = (p) => fs.readFileSync(path.join(here, '..', p), 'utf8');

test('Esc: 바뀐 글이 있으면 물은 뒤 닫고, 없으면 바로 닫고, 한글을 조합하는 중에는 아무 일도 없음', async (t) => {
  const { mountMini } = await import('./support/miniDom.mjs');
  const m = await mountMini(t, act);
  let closed = 0;
  let onKey = null;
  let ask = null;
  let dirty = false;
  function Probe() { [onKey, ask] = useEscDiscard(dirty, () => { closed += 1; }); return null; }
  const draw = () => m.render(React.createElement(Probe));
  const press = async (extra = {}) => {
    const e = { key: 'Escape', nativeEvent: {}, stopped: false, preventDefault() {}, stopPropagation() { e.stopped = true; }, ...extra };
    await act(async () => onKey(e));
    return e.stopped;
  };
  await draw();
  assert.equal(await press({ key: 'a' }), false);
  assert.equal(await press({ nativeEvent: { isComposing: true } }), false);
  assert.equal(closed, 0);
  assert.equal(await press(), true, '설정 창까지 닫히지 않게 여기서 멈춤');
  assert.deepEqual([closed, ask], [1, null], '바뀐 것이 없으면 바로');

  dirty = true;
  await draw();
  await press();
  assert.equal(closed, 1, '먼저 물음');
  assert.ok(ask);
  await act(async () => ask.props.onReject());
  assert.deepEqual([closed, ask], [1, null], '계속 쓰기');
  await press();
  await act(async () => ask.props.onApprove());
  assert.deepEqual([closed, ask], [2, null]);
});

test('봇 기억·내 작업 방식의 고치는 칸이 이 물음을 씀', () => {
  for (const p of ['src/components/BotMemory.jsx', 'src/components/MyStyleSettings.jsx']) {
    const s = src(p);
    assert.match(s, /const \[onEditKey, discardAsk\] = useEscDiscard\(/, p);
    assert.match(s, /onKeyDown=\{onEditKey\}/, p);
    assert.match(s, /\{discardAsk\}/, p);
  }
});

// 창 크기 훅(src/lib/useWindowSize.js, S2A-69): 켜지는 동안 창 폭이 바뀌면 옛 폭이 남아 칸이 창 밖으로 나갔어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { useLayoutEffect } from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ useWindowSize: 'src/lib/useWindowSize.js#useWindowSize' });

async function open(t, before = () => {}) {
  const page = await mac(t, mods), heard = new Set(), drawn = [];
  Object.assign(page.view, { innerWidth: 1360, innerHeight: 860, addEventListener: (type, fn) => { if (type === 'resize') heard.add(fn); }, removeEventListener: (type, fn) => { if (type === 'resize') heard.delete(fn); } });
  const Size = () => { const { width, height } = mods.useWindowSize(); drawn.push(`${width}x${height}`); useLayoutEffect(() => { before(page.view); }, []); return React.createElement('p', null, `${width}x${height}`); };
  await page.open(Size, {});
  return { page, heard, drawn, resize: (innerWidth, innerHeight) => page.run(() => { Object.assign(page.view, { innerWidth, innerHeight }); [...heard].forEach((fn) => fn()); }) };
}

test('처음 그린 뒤 창 크기 알림을 듣기 전에 폭이 바뀌어도 지금 폭을 써요', async (t) => {
  const { drawn, heard } = await open(t, (view) => Object.assign(view, { innerWidth: 1280, innerHeight: 800 }));
  assert.deepEqual([drawn[0], drawn.at(-1)], ['1360x860', '1280x800']);
  assert.equal(heard.size, 1);
});

test('폭이 그대로면 다시 그리지 않고, 바뀌면 따라가요', async (t) => {
  const { drawn, resize } = await open(t);
  assert.deepEqual(drawn, ['1360x860']);
  await resize(1360, 860);
  assert.equal(drawn.length, 1);
  await resize(1080, 640);
  assert.equal(drawn.at(-1), '1080x640');
});

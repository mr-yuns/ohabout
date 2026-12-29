// 이 폰에 있는 사진을 크게 볼 때 주소(object URL)를 하나만 만들고, 닫으면 돌려주는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { AiEntry } = await load('ui/AiParts.jsx');

test('크게 보기는 폰에 있는 사진의 주소를 하나만 만들고 닫을 때 모두 놓아요', async (t) => {
  const p = await phone(t);
  const made = []; const gone = [];
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = () => { made.push(`blob:x/${made.length}`); return made.at(-1); };
  URL.revokeObjectURL = (u) => gone.push(u);
  t.after(() => Object.assign(URL, { createObjectURL, revokeObjectURL }));
  await p.open(AiEntry, { e: { id: 'm1', type: 'me', text: '', files: [{ name: 'a.png', image: true, blob: new Blob(['x']) }] }, ai: 'claude', me: null, where: 'solo:claude:k1' });
  const small = made.length;
  await p.press('a.png');
  assert.equal(made.length - small, 1);
  await p.open(() => null, {});
  assert.deepEqual(gone.toSorted(), made.toSorted());
});

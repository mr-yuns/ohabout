// 화면 테마의 강조색 16진 칸: 적던 채로 화면을 나가도(뒤로·끌기·알림) 칸을 떠난 것과 같이 저장해요(Mac 과 같음, app/test/accentPickerCommit.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { DisplayPage } = await load('ui/Me.jsx');
const theme = { mode: 'system', accent: 'custom', custom: '#8a5a2b', tint: 'point' };

async function look(t, over = {}) {
  const saved = [];
  const page = await phone(t);
  const draw = (th) => page.open(DisplayPage, { theme: th, onBack() {}, onTheme: (next) => { saved.push([next.accent, next.custom]); } });
  await draw({ ...theme, ...over });
  return { page, saved, draw, hex: () => page.all('.accent-hex')[0] };
}

for (const [text, want] of [['e0b', [['custom', '#ee00bb']]], ['3366ff', [['custom', '#3366ff']]], ['e0', []], ['zzz', []], ['8a5a2b', []]]) {
  test(`강조색 ${text}: 적던 채로 나가면 ${want.length ? '한 번 저장' : '저장하지 않음'}`, async (t) => {
    const w = await look(t);
    await w.page.type(w.hex(), text);
    await w.page.draw(null);
    assert.deepEqual(w.saved, want);
  });
}

test('세 자리로 적고 칸을 떠나 저장한 것은 나갈 때 다시 저장하지 않고, 뒤에 고른 기본 색을 덮지 않음', async (t) => {
  await t.test('칸을 떠난 뒤(새 값이 오기 전에 나감)', async (t) => {
    const w = await look(t);
    await w.page.type(w.hex(), 'e0b');
    await w.page.on(w.hex(), 'onBlur');
    await w.page.draw(null);
    assert.deepEqual(w.saved, [['custom', '#ee00bb']]);
  });
  await t.test('기본 색을 고름', async (t) => {
    const w = await look(t);
    await w.page.type(w.hex(), 'e0b');
    await w.page.on(w.page.all('.accent-swatch.accent-green')[0], 'onClick');
    await w.draw({ ...theme, accent: 'green' });
    await w.page.draw(null);
    assert.deepEqual(w.saved.map(([accent]) => accent), ['green']);
  });
});

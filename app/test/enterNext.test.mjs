// Return 으로 다음 칸(lib/enterNext.js): 마지막 칸이 아니면 다음 칸으로, 마지막 칸에서만 제출. 한글 조합 중에는 건드리지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enterToNext, isLineField, lineFields } from '../src/lib/enterNext.js';

function fakeForm(specs) {
  const form = { elements: [] };
  for (const s of specs) {
    const el = { nodeType: 1, tagName: s.tag || 'INPUT', type: s.type || 'text', disabled: !!s.disabled, readOnly: false, form,
      hidden: !!s.hidden, focused: false, getClientRects() { return this.hidden ? [] : [1]; }, focus() { this.focused = true; } };
    form.elements.push(el);
  }
  return form;
}
const key = (target, extra = {}) => {
  const e = { key: 'Enter', target, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
  return e;
};

test('마지막 칸이 아니면 다음 칸으로 가고 제출을 막음, 마지막 칸은 그대로 제출', () => {
  const form = fakeForm([{ type: 'email' }, {}, { hidden: true }, { type: 'checkbox' }, { type: 'password' }, { type: 'password' }]);
  const [email, name, , , pw, again] = form.elements;
  const e1 = key(email);
  assert.equal(enterToNext(e1), true);
  assert.ok(e1.prevented && name.focused);
  const e2 = key(name);
  enterToNext(e2);
  assert.ok(pw.focused, '숨은 칸·체크 상자는 건너뜀');
  const last = key(again);
  assert.equal(enterToNext(last), false);
  assert.equal(last.prevented, false, '마지막 칸은 제출');
});

test('한글 조합 중 Return·다른 키·수정 키·여러 줄 칸은 건드리지 않음', () => {
  const form = fakeForm([{}, {}]);
  const [a] = form.elements;
  for (const extra of [{ isComposing: true }, { nativeEvent: { isComposing: true } }, { keyCode: 229 }, { key: 'Tab' }, { shiftKey: true }, { metaKey: true }]) {
    const e = key(a, extra);
    assert.equal(enterToNext(e), false, JSON.stringify(extra));
    assert.equal(e.prevented, false);
  }
  assert.equal(isLineField({ nodeType: 1, tagName: 'TEXTAREA' }), false);
  assert.equal(isLineField({ nodeType: 1, tagName: 'INPUT', type: 'text', disabled: true }), false);
  assert.deepEqual(lineFields(null), []);
});

test('폰·Mac 로그인 전 화면의 폼이 모두 Return 으로 다음 칸을 씀', async () => {
  const { readFileSync } = await import('node:fs');
  const phone = readFileSync(new URL('../../mobile/src/ui/Auth.jsx', import.meta.url), 'utf8');
  const mac = readFileSync(new URL('../src/components/Auth.jsx', import.meta.url), 'utf8');
  const forms = (src) => src.match(/<form\b[^>]*>/g) || [];
  for (const [where, src] of [['phone', phone], ['mac', mac]]) {
    const list = forms(src);
    assert.ok(list.length >= 4, where);
    for (const f of list) assert.match(f, /onKeyDown=\{enterToNext\}/, `${where}: ${f}`);
  }
});

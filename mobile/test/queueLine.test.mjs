// 입력칸 위의 대기 줄(ui/QueueLine.jsx): 펼친 것은 그때의 대기에만
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createServer } from 'vite';
import { El, fakePage, findAll, propsOf } from './support/dom.mjs';

test('대기가 비면 접힘: 다음에 다시 둘 이상 기다려도 펼친 채 나오지 않음', async (t) => {
  const doc = fakePage(t);
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: QueueLine } = await server.ssrLoadModule('/src/ui/QueueLine.jsx');
    const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
    const { createRoot } = await import('react-dom/client');
    const box = new El('div', doc);
    const root = createRoot(box);
    const items = (n) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `요청 ${i}` }));
    const draw = (n) => act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(QueueLine, { queued: n, items: items(n) }))));
    const more = () => findAll(box, (x) => String(x.attrs?.class).includes('ai-queued-more'))[0];
    await draw(3);
    await act(async () => propsOf(more()).onClick());
    assert.equal(more().attrs['aria-expanded'], 'true');
    await draw(2);
    assert.equal(more().attrs['aria-expanded'], 'true', '하나가 나가도 펼친 채');
    await draw(0);
    await draw(2);
    assert.equal(more().attrs['aria-expanded'], 'false');
    // 멈춘 뒤 보류된 요청: 차례를 기다린다고 하지 않고, 무엇인지와 [보내기]·[취소]를 누르지 않아도 보임
    const sent = [], cut = [];
    const show = (props) => act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(QueueLine, { onSend: async (id) => { sent.push(id); }, onCancel: async (id) => { cut.push(id); }, ...props }))));
    const text = () => box.textContent, buttons = () => findAll(box, (x) => x.tagName === 'BUTTON');
    const h = { id: 'h1', text: '테스트도 돌려 줘', held: true };
    await show({ queued: 1, held: 1, items: [h] });
    assert.match(text(), /멈춘 뒤라 바로 보내지 않았어요\.테스트도 돌려 줘보내기취소/);
    assert.doesNotMatch(text(), /차례를 기다려요/);
    await act(async () => propsOf(buttons()[0]).onClick({}));
    await act(async () => propsOf(buttons()[1]).onClick({}));
    assert.deepEqual([sent, cut], [['h1'], ['h1']]);
    // 섞이면 따로: 기다리는 수에 보류된 것을 세지 않고, 그 줄의 [취소]는 기다리는 것을
    await show({ queued: 2, held: 1, items: [h, { id: 'q1', text: '다음 일' }], onSend: null });
    assert.match(text(), /보낸 요청 1개가 차례를 기다려요/);
    await act(async () => propsOf(buttons().at(-1)).onClick({}));
    assert.equal(cut.at(-1), 'q1');
    await show({ queued: 2, held: 1, items: [h, { id: '', text: '' }] });
    assert.deepEqual([buttons().length, /보낸 요청 1개/.test(text())], [2, true], '취소할 수 없는 일 옆에 [취소]를 두지 않음');
    // 붙인 파일: 글이 있어도 몇 개인지 보임
    await show({ queued: 2, held: 2, items: [{ ...h, files: 2 }, { id: 'h2', text: '', files: 1, held: true }] });
    assert.match(text(), /테스트도 돌려 줘파일 2개보내기취소파일 1개보내기취소/);
    assert.equal(buttons()[0].attrs['aria-label'], '테스트도 돌려 줘 · 파일 2개 보내기');
    await act(async () => root.unmount());
  } finally { await server.close(); }
});

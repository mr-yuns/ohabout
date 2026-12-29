// 작업 공간의 답으로 채널에 [결정 부탁하기]·[질문에 답하기](Mac 공유 상자): 폰 시트(확정 시안 23)와 같은 차례·말·할 일이에요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { setLocale } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-sharedec-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.localStorage ??= storage;
globalThis.window ??= { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage };
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const React = (await import('react')).default;
const { mountMini } = await import('./support/miniDom.mjs');
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const act = (fn) => React.act(async () => { await fn(); await new Promise((r) => setTimeout(r, 5)); });
const out = path.join(dir, 'share.mjs');
await build({ entryPoints: [new URL('../src/components/ShareBox.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.md': 'text' } });
const { default: ShareBox } = await import(pathToFileURL(out).href);

const question = (x = {}) => ({ id: 7, roomId: 1, kind: 'question', body: '취소를 받을까요?', bodyRev: 2, authorName: '이동료', targetUserId: 1, meta: { needsDecision: true }, ...x });
async function open(t, extra, api = async () => ({ message: question() })) {
  setLocale('ko');
  const { container, render } = await mountMini(t, React.act);
  Object.assign(globalThis.window, { room: { api }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage });
  const seen = { sent: [], viewed: [] };
  await render(React.createElement(ShareBox, { initial: '받아요.', roomId: 1, meId: 1, members: [{ userId: 2, name: '이동료' }], onSubmit: async (text, opts) => { seen.sent.push([text, opts]); return { messages: [{ id: 9 }] }; }, onComplete() {}, onCancel() {}, onViewSent: (m) => seen.viewed.push(m.id), ...extra }));
  await act(() => {});
  const button = (label) => container.querySelectorAll('button').find((b) => b.textContent.trim() === label);
  const toggle = () => container.querySelectorAll('button').find((b) => b.getAttribute('role') === 'switch');
  return { container, seen, button, toggle, text: () => container.textContent, press: (b) => act(() => props(b).onClick({ currentTarget: b, preventDefault() {}, stopPropagation() {} })), disabled: (b) => !!props(b).disabled };
}
const reply = { mode: 'reply', canDecideReply: true, replyQuestion: { questionId: 7, questionRev: 2 } };

test('질문에 답하기: 누가 물었는지와 질문이 먼저 보이고, [채널에 보내기] 하나로 보내며 결정 목록에도 남겨요', async (t) => {
  const box = await open(t, reply);
  assert.match(box.text(), /이동료 님에게 답하기.*취소를 받을까요\?/);
  assert.equal(props(box.toggle())['aria-checked'], true);
  await box.press(box.button('가능'));
  await box.press(box.button('채널에 보내기'));
  assert.equal(box.seen.sent[0][1].confirmDecision, true);
});

test('결정으로 남길 때는 채널의 질문 카드처럼 동의·조건부 동의·반대 가운데 하나를 골라야 보내져요(S2A-18)', async (t) => {
  const box = await open(t, reply, async () => ({ message: question({ meta: { needsDecision: true, decisionKind: 'review' } }) }));
  const picks = () => ['동의', '조건부 동의', '반대'].map((x) => box.button(x));
  assert.ok(picks().every(Boolean), box.text());
  assert.deepEqual(picks().map((b) => props(b)['aria-pressed']), [false, false, false], '미리 골라 두지 않음');
  assert.equal(box.disabled(box.button('채널에 보내기')), true);
  await act(() => props(box.container.querySelector('textarea')).onKeyDown({ key: 'Enter', metaKey: true, nativeEvent: {}, preventDefault() {}, stopPropagation() {} }));
  assert.equal(box.seen.sent.length, 0, '⌘↵ 로도 보내지지 않음');
  await box.press(box.button('반대'));
  assert.deepEqual(picks().map((b) => props(b)['aria-pressed']), [false, false, true]);
  await box.press(box.button('채널에 보내기'));
  assert.deepEqual([box.seen.sent[0][1].confirmDecision, box.seen.sent[0][1].outcome], [true, 'reject']);
  const words = await open(t, reply);
  await words.press(words.toggle());
  assert.equal(words.button('가능'), undefined, '결정으로 남기지 않으면 고를 것도 없음');
  await words.press(words.button('채널에 보내기'));
  assert.deepEqual([words.seen.sent[0][1].confirmDecision, words.seen.sent[0][1].outcome], [undefined, undefined]);
});

test('에이전트가 답변 초안을 따로 쓰지 않았으면 비워 두고, 눌러서 답을 가져와요(S2A-18)', async (t) => {
  const box = await open(t, { ...reply, initial: '', answer: '분석과 답' });
  assert.equal(props(box.container.querySelector('textarea')).value, '');
  assert.equal(box.disabled(box.button('채널에 보내기')), true);
  await box.press(box.button('에이전트 답 가져오기'));
  assert.equal(props(box.container.querySelector('textarea')).value, '분석과 답');
  assert.equal(box.button('에이전트 답 가져오기'), undefined);
});

test('[결정 목록에도 남기기]를 끄면 답만 보내요', async (t) => {
  const box = await open(t, reply);
  await box.press(box.toggle());
  await box.press(box.button('채널에 보내기'));
  assert.equal(box.seen.sent[0][1].confirmDecision, undefined);
});

test('질문을 읽지 못하면 결정으로는 남길 수 없고 답은 보낼 수 있어요. 다시 읽으면 켜져요', async (t) => {
  let fail = true;
  const box = await open(t, reply, async () => { if (fail) throw new Error('끊김'); return { message: question() }; });
  assert.match(box.text(), /질문을 불러오지 못했어요.*질문을 읽지 못해서 결정으로는 남길 수 없어요/);
  assert.equal(box.disabled(box.toggle()), true);
  assert.equal(box.disabled(box.button('채널에 보내기')), false);
  fail = false;
  await box.press(box.container.querySelectorAll('button').find((b) => /다시/.test(b.getAttribute('aria-label') || b.textContent)));
  assert.match(box.text(), /취소를 받을까요\?/);
  assert.equal(props(box.toggle())['aria-checked'], true);
});

test('아직 열쇠를 기다리는 질문은 바뀐 것이 아니라 불러오지 못한 것이에요. 다시 읽어 열리면 결정으로 남길 수 있어요', async (t) => {
  let now = { id: 7, roomId: 1, kind: 'question', body: '', bodyRev: 2, locked: 'waiting', meta: {} };
  const box = await open(t, reply, async () => ({ message: now }));
  assert.match(box.text(), /질문을 불러오지 못했어요/);
  assert.doesNotMatch(box.text(), /바뀌었거나/);
  now = question();
  await box.press(box.container.querySelectorAll('button').find((b) => /다시/.test(b.getAttribute('aria-label') || b.textContent)));
  assert.match(box.text(), /취소를 받을까요\?/);
  assert.equal(props(box.toggle())['aria-checked'], true);
  // 열쇠를 기다리는 사이 고쳐졌거나 끝난 질문은 그대로 '바뀜'
  for (const x of [{ bodyRev: 3 }, { meta: { closed: true } }, { locked: 'failed' }]) {
    const gone = await open(t, reply, async () => ({ message: { id: 7, roomId: 1, kind: 'question', body: '', bodyRev: 2, locked: 'waiting', meta: {}, ...x } }));
    assert.match(gone.text(), /질문이 바뀌었거나 이미 끝났어요/, JSON.stringify(x));
  }
});

test('그사이 질문이 바뀌었거나 끝났으면 까닭과 [채널에서 보기]만, 보내기는 막아요', async (t) => {
  const box = await open(t, reply, async () => ({ message: question({ bodyRev: 3 }) }));
  assert.match(box.text(), /질문이 바뀌었거나 이미 끝났어요/);
  assert.equal(box.disabled(box.button('채널에 보내기')), true);
  assert.equal(box.toggle(), undefined);
  await box.press(box.button('채널에서 보기'));
  assert.deepEqual(box.seen.viewed, [7]);
});

test('결정 부탁하기: 받을 사람을 먼저 선택하고, 선택해야 보낼 수 있어요', async (t) => {
  const box = await open(t, { mode: 'decision' });
  assert.match(box.text(), /결정 부탁하기누구에게.*받을 사람 선택.*정해야 할 것/);
  assert.equal(box.disabled(box.button('채널에 보내기')), true);
  assert.doesNotMatch(box.text(), /담당자/);
});

test('보냈는지 모르면 [다시 확인]만 두고 적은 글은 그대로 둬요', async (t) => {
  const box = await open(t, { ...reply, onSubmit: async () => { throw Object.assign(new Error('fetch failed'), { code: 'offline' }); } });
  await box.press(box.button('가능'));
  await box.press(box.button('채널에 보내기'));
  assert.match(box.text(), /보내졌는지 확인하지 못했어요/);
  await act(() => new Promise((r) => setTimeout(r, 600))); // 누른 단추의 도는 표시가 끝날 때까지
  assert.equal(box.button('채널에 보내기'), undefined);
  assert.ok(box.button('다시 확인'));
  assert.equal(props(box.container.querySelector('textarea')).value, '받아요.');
});

test('무엇에 답하는지: 질문은 대화와 같은 서식과 줄바꿈으로 보이고, 나를 부른 이름도 칠함(정함 200)', async (t) => {
  const box = await open(t, { ...reply, members: [{ userId: 2, name: '이동료' }, { userId: 3, name: '박운영' }] }, async () => ({ message: question({ body: '**취소**를 받을까요?\n환불은 `3일` 안이에요\n\n- @나주인 확인\n- @박운영 참고', targetName: '나주인' }) }));
  const text = box.container.querySelector('.share-question');
  assert.doesNotMatch(text.textContent, /\*\*|`/);
  assert.deepEqual(['b', 'code', 'li'].map((x) => text.querySelectorAll(x).map((el) => el.textContent)), [['취소'], ['3일'], ['@나주인 확인', '@박운영 참고']]);
  assert.equal(text.querySelectorAll('br').length, 1, '줄바꿈');
  assert.deepEqual(text.querySelectorAll('.mention').map((x) => [x.textContent, x.className.split(' ').includes('me')]), [['@나주인', true], ['@박운영', false]]);
});

test('접은 질문은 높이도 막음: 네 줄 접기(line-clamp)는 코드 상자와 표의 줄을 세지 않아 다 펼쳐졌음', () => {
  const [, rule] = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').match(/^\.share-question:not\(\.all\) \.share-question-text \{([^}]*)\}/m);
  for (const x of [/-webkit-line-clamp: 4;/, /max-height: calc\(4 \* var\(--lh-body\) \* var\(--fs-\w+\) \+ var\(--sp-\d\)\);/, /overflow: hidden;/]) assert.match(rule, x);
});

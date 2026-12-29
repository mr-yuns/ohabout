// 봇을 부를 때 [보내기] 한 번으로 내 요청과 그 대화에서 내가 쓴 글을 함께 허용해요(S2B-03, D-53). 폰의 묻는 시트를 그리고 눌러 봐요. Mac 은 app/test/postsTogether.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';
import { fakePage, findAll, propsOf } from './support/dom.mjs';
import { consentStore } from '../../app/test/support/consentStore.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: AiConsentPrompt } = await server.ssrLoadModule('/src/ui/AiConsentPrompt.jsx');
const rooms = [{ id: 8, title: '점심방', spaceId: 1, joined: true }, { id: 10, title: '배포', spaceId: 1, joined: true }];
const spaces = [{ id: 1, name: '가나다 팀' }];
const g = (scope, target = { roomId: 8 }) => ({ provider: 'claude', scope, version: 1, ...target });

async function open(t, net) {
  const doc = fakePage(t);
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  const host = doc.createElement('div'); doc.body.appendChild(host);
  const root = createRoot(host);
  const room = { epoch: 1, user: { id: 3 }, api: net.api };
  const said = []; const toast = (x) => said.push(x);
  await act(async () => root.render(React.createElement(AiConsentPrompt, { room, userId: 3, rooms, spaces, toast })));
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  const seen = () => findAll(doc.body, (n) => n.nodeType === 1);
  return {
    said, text: () => doc.body.textContent, rows: () => seen().filter((n) => n.tagName === 'DD').map((n) => n.textContent),
    ask: async (options, grants = [g('bot')]) => { const out = {}; await act(async () => { room.requestAiConsent(grants, options).then((v) => { out.answer = v; }); }); await settle(); return out; },
    press: async (label) => {
      const el = seen().find((n) => n.tagName === 'BUTTON' && n.textContent.trim() === label);
      assert.ok(el, `단추 없음: ${label} (${doc.body.textContent.slice(0, 300)})`);
      await act(async () => { await propsOf(el).onClick({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} }); });
      await settle();
    },
    file: () => seen().find((n) => n.tagName === 'LABEL' && /첨부한 파일/.test(n.textContent)),
    flip: async () => { const box = seen().find((n) => n.tagName === 'INPUT' && n.getAttribute('role') === 'switch'); await act(async () => { propsOf(box).onChange({ target: { checked: !propsOf(box).checked } }); }); },
    whole: async () => { const box = seen().filter((n) => n.tagName === 'INPUT' && propsOf(n).type === 'radio').at(-1); await act(async () => { propsOf(box).onChange({ target: { checked: true } }); }); },
    labels: () => seen().filter((n) => n.tagName === 'BUTTON').map((n) => n.textContent.trim()),
    close: () => act(async () => root.unmount()),
  };
}

test('처음 부를 때 [보내기] 한 번으로 요청과 내가 쓴 글을 함께 허용해요(Mac 과 같은 글)', async (t) => {
  const net = consentStore();
  const page = await open(t, net);
  const out = await page.ask();
  assert.match(page.text(), /Claude Code · Anthropic에 봇 요청과 내가 쓴 글을 보낼까요\?/);
  assert.match(page.rows()[0], /이 채널에서 내가 쓴 글\(지난 글 포함\)과 내 봇의 답/);
  assert.match(page.rows()[1], /나와 동료가 봇을 부르거나 에이전트에게 물을 때/);
  await page.press('보내기');
  assert.equal(out.answer, true);
  assert.deepEqual(net.puts, [{ changes: [{ ...g('bot'), allowed: true }, { ...g('context'), allowed: true }] }]);
  assert.equal((await page.ask()).answer, true, '다음부터 묻지 않음');
  assert.equal(net.puts.length, 1);
  await page.close();
});

test('예전 판에서 부르기만 허용했으면 내 글만 한 번 물어요. 내 요청만 보내면 다시 묻지 않아요', async (t) => {
  const net = consentStore({ grants: [g('bot')] });
  const page = await open(t, net);
  const out = await page.ask();
  assert.match(page.text(), /내가 쓴 글도 함께 보낼까요\?/);
  assert.ok(page.labels().includes('함께 보내기') && !page.labels().includes('보내지 않기'));
  await page.press('내 요청만 보내기');
  assert.equal(out.answer, true);
  assert.deepEqual(net.puts, [{ ...g('context'), allowed: false }]);
  assert.equal((await page.ask()).answer, true);
  assert.equal(net.puts.length, 1);
  await page.close();
});

// 정함 147: 봇 허용 창 다음에 파일 허용 창이 잇달아 뜨지 않게 한 창에서. 붙인 파일이 이 목록에 드는 규칙은 app/test/postsTogether.test.mjs
test('파일을 붙여 부르면 요청·내 글·첨부한 파일을 한 창에서 물어요. 부르기를 허용했으면 남은 것만', async (t) => {
  const files = { provider: 'claude', scope: 'files', roomId: null, version: 1 };
  const net = consentStore();
  const page = await open(t, net);
  const no = await page.ask({}, [g('bot'), files]);
  assert.match(page.rows()[0], /^내 요청, 이 채널에서 내가 쓴 글/);
  assert.match(page.file().textContent, /첨부한 파일/);
  await page.press('보내지 않기');
  assert.equal(no.answer, false);
  assert.deepEqual(net.puts, []);
  const out = await page.ask({}, [g('bot'), files]);
  await page.press('보내기');
  assert.equal(out.answer, true, '한 번만 눌러 보냄');
  assert.deepEqual(net.puts, [{ changes: [{ ...g('bot'), allowed: true }, { ...g('context'), allowed: true }] }, { ...files, allowed: true }]);
  net.state.grants = [g('bot')];
  const again = await page.ask({}, [g('bot'), files]);
  assert.match(page.text(), /내가 쓴 글도 함께 보낼까요\?/);
  assert.ok(page.file());
  await page.press('내 글 빼고 보내기');
  assert.equal(again.answer, true);
  assert.deepEqual(net.puts.slice(2), [{ ...g('context'), allowed: false }, { ...files, allowed: true }]);
  net.state.grants = [g('bot'), g('context')];
  const last = await page.ask({}, [g('bot'), files]);
  assert.match(page.text(), /첨부한 파일을 보낼까요\?/);
  assert.doesNotMatch(page.text(), /내가 쓴 글/);
  assert.ok(!page.file() && page.labels().includes('파일 빼고 보내기'));
  await page.press('보내기');
  assert.equal(last.answer, true);
  assert.deepEqual(net.puts.slice(4), [{ ...files, allowed: true }]);
  await page.close();
});

test('파일을 이미 허용했으면 이름만 적고, 내 글을 끈 채널이 있으면 앞으로 참여할 채널에는 봇 요청만이라고 말해요(Mac 과 같음)', async (t) => {
  const files = { provider: 'claude', scope: 'files', roomId: null, version: 1 };
  const how = { post: 'send', files: [{ name: '배포 순서.md', size: 9 }] };
  for (const revoked of [[], [g('context', { roomId: 10 })]]) {
    const net = consentStore({ grants: [files], revoked, rooms: { 1: [8, 10] } });
    const page = await open(t, net);
    const out = await page.ask(how, [g('bot'), files]);
    assert.match(page.rows()[0], /^내 요청, 이 채널에서 내가 쓴 글.*관련 글$/);
    assert.equal(page.rows()[2], '배포 순서.md', '처음 묻는 시트와 같은 자리의 줄');
    assert.equal(page.file(), undefined, '스위치는 두지 않음');
    await page.whole();
    assert.match(page.text(), revoked.length ? /적용해요\. 앞으로 참여할 채널에는 봇 요청만 적용해요\. 다이렉트/ : /적용해요\. 현재와 앞으로 참여할 채널을 포함해요\. 다이렉트/);
    await page.press('보내기');
    assert.equal(out.answer, true);
    assert.deepEqual(net.puts, [{ changes: ['bot', 'context'].map((scope) => ({ ...g(scope, { spaceId: 1 }), allowed: true })) }]);
    await page.close();
  }
});

// 정함 154: 무엇을 거절해도 글은 채널에 올라가고, 거절한 것만 빠져요(Mac 과 같음)
test('글을 보낼 때: 파일만 끄면 봇은 부르고, 봇을 거절하면 봇만 빠지고, 시트를 닫으면 보내지 않아요', async (t) => {
  const files = { provider: 'claude', scope: 'files', roomId: null, version: 1 };
  const net = consentStore({ rooms: { 1: [8] } });
  const page = await open(t, net);
  const how = { post: 'send', files: [{ name: '배포 순서.md', size: 9 }, { name: '화면.png', image: true }] };
  const no = await page.ask(how, [g('bot'), files]);
  assert.match(page.file().textContent, /배포 순서\.md$/, '봇이 읽지 못하는 파일은 적지 않음');
  await page.press('봇 빼고 보내기');
  assert.deepEqual(no.answer, { without: [g('bot')] });
  assert.deepEqual(net.puts, []);
  const cut = await page.ask(how, [g('bot'), files]);
  await page.flip();
  await page.press('보내기');
  assert.deepEqual(cut.answer, { without: [files] }, '끈 파일은 그 글에 표시로 남아요(botCalls 의 without)');
  assert.deepEqual(net.puts, [{ changes: [{ ...g('bot'), allowed: true }, { ...g('context'), allowed: true }] }]);
  const only = await page.ask(how, [g('bot'), files]);
  await page.press('파일 빼고 보내기');
  assert.deepEqual(only.answer, { without: [files] });
  assert.equal(net.puts.length, 1, '파일 허용은 저장하지 않음');
  net.state.grants = [];
  const save = await page.ask({ post: 'save' });
  await page.press('봇 빼고 저장');
  assert.deepEqual(save.answer, { without: [g('bot')] });
  await page.close();
});

test('설정에서 일부러 끈 대화이면 요청만 묻고, 보기만 할 때는 내 글로 막지 않아요', async (t) => {
  const net = consentStore({ revoked: [g('context')] });
  const page = await open(t, net);
  const out = await page.ask();
  assert.match(page.text(), /봇 요청과 요약 자료를 보낼까요\?/);
  await page.press('보내기');
  assert.equal(out.answer, true);
  assert.deepEqual(net.puts, [{ ...g('bot'), allowed: true }]);
  net.state.revoked = [];
  assert.equal((await page.ask({ quiet: true })).answer, true);
  assert.equal(net.puts.length, 1);
  assert.deepEqual(page.said, []);
  await page.close();
});

test('개인 작업·이미지·파일·다듬기·묻기, 설정의 내 글도 봇과 같은 항목 모양이에요(S5P-45)', async (t) => {
  const own = { roomId: null };
  const shapes = [
    [g('private', own), '작업 요청을 보낼까요?', ['내 요청과 작업 기록, 도구로 읽은 파일과 실행 결과', '내 Mac에서 하는 작업']],
    [g('images', own), '첨부한 이미지를 보낼까요?', ['요청에 첨부한 이미지 전체', '첨부한 이미지 분석']],
    [g('files', own), '첨부한 파일을 보낼까요?', ['요청에 첨부한 파일 전체', '첨부한 파일 분석']],
    [g('rewrite', own), '다듬을 글을 보낼까요?', ['입력한 초안과 고른 문체', '문장 다듬기']],
    [g('ask', own), '질문을 보낼까요?', ['내 질문, 이전 질문과 답변, 동의한 사람의 관련 글, 채널과 사람 목록, 설정', '에이전트에게 묻기']],
    [g('context'), '내가 쓴 글을 보낼까요?', ['이 채널에서 내가 쓴 글(지난 글 포함)과 내 봇의 답', '# 점심방에서 나와 동료가 봇을 부르거나 에이전트에게 물을 때, 놓친 내용을 요약할 때']],
  ];
  const page = await open(t, consentStore());
  for (const [grant, title, rows] of shapes) {
    const out = await page.ask({}, [grant]);
    assert.ok(page.text().includes(`Claude Code · Anthropic에 ${title}`), `${grant.scope}: ${page.text().slice(0, 200)}`);
    assert.deepEqual(page.rows(), rows, grant.scope);
    assert.match(page.text(), /이 계정의 다음 요청에도 적용돼요/, grant.scope);
    await page.press('보내지 않기');
    assert.equal(out.answer, false, grant.scope);
  }
  await page.close();
});

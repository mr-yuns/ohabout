// 에이전트 답에서 전달 항목 목록(```deliver)을 떼어 내기(core/delivery.mjs)와 그것이 쓰이는 자리: 기록·폰·내보내기·그리기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { withoutDelivery, withoutDeliveryRow } from '../core/delivery.mjs';
import { splitDelivery } from '../electron/relay.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';
import { chatMarkdown, exportEntries } from '../electron/exportChat.mjs';
import { replyDigest } from '../electron/soloRunner.mjs';
import { DELIVER_BLOCK_RULE } from '../electron/prompts.mjs';
import { auto, BRIEF, FakeServer, isBrief, settle, startApp, until } from './support/flowHarness.mjs';
import { loadMac } from './support/macScreen.mjs';

const LIST = '{"items":[{"n":1,"to":"all","text":"화면 시험을 더했어요","must":true}]}';
const BLOCK = `\`\`\`deliver\n${LIST}\n\`\`\``;

test('앱이 부탁한 모양이면 앞·가운데·끝, 물결 울타리, 한 줄, 줄을 나눈 목록, 닫지 않은 것까지 빼고 앞뒤 글은 빈 줄 하나로 이음', () => {
  assert.equal(withoutDelivery(`고쳤어요.\n\n${BLOCK}`), '고쳤어요.');
  assert.equal(withoutDelivery(`앞\n\n${BLOCK}\n\n뒤`), '앞\n\n뒤');
  assert.equal(withoutDelivery(`${BLOCK}\n뒤`), '뒤');
  assert.equal(withoutDelivery(`가\n${BLOCK}\n나\n${BLOCK}\n다`), '가\n\n나\n\n다');
  assert.equal(withoutDelivery(BLOCK), '');
  assert.equal(withoutDelivery(`앞\r\n\r\n\`\`\`deliver\r\n${LIST}\r\n\`\`\`\r\n`), '앞');
  assert.equal(withoutDelivery(`앞\n~~~deliver\n${LIST}\n~~~`), '앞');
  assert.equal(withoutDelivery(`앞\n\`\`\`deliver ${LIST}\`\`\`\n뒤`), '앞\n\n뒤');
  assert.equal(withoutDelivery(`앞\n\`\`\`deliver\n${LIST}\`\`\``), '앞');
  assert.equal(withoutDelivery(`앞\n\`\`\`deliver\n${JSON.stringify(JSON.parse(LIST), null, 2)}\n\`\`\``), '앞');
  assert.equal(withoutDelivery(`앞\n\`\`\`deliver\n{"items":[{"n":1,"text":"깨짐",}]}\n\`\`\`\n뒤`), '앞\n\n뒤', '모양은 맞는데 JSON 이 깨진 것');
  assert.equal(withoutDelivery(`앞\n\`\`\`deliver\n${LIST}\n\n이어지는 글`), '앞\n\n이어지는 글', '닫지 않았으면 목록까지만');
  const asked = DELIVER_BLOCK_RULE.slice(DELIVER_BLOCK_RULE.indexOf('```deliver'), DELIVER_BLOCK_RULE.lastIndexOf('```') + 3);
  assert.equal(withoutDelivery(`앞\n\n${asked}`), '앞', '앱이 보기로 준 모양');
});

test('닫는 표시를 빠뜨린 목록 뒤에 다른 코드 블록이나 목록이 이어져도 사이의 글을 지우지 않음', () => {
  const open = `\`\`\`deliver\n${LIST}`;
  const code = '```js\ncode()\n```';
  assert.equal(withoutDelivery(`앞\n${open}\n\n중요한 글\n${code}\n마지막 글`), `앞\n\n중요한 글\n${code}\n마지막 글`);
  assert.equal(withoutDelivery(`앞\n${open}\n\n중간 글\n${BLOCK}\n끝`), '앞\n\n중간 글\n\n끝');
  assert.equal(withoutDelivery(`${open}\n가\n${open}\n나\n${code}`), `가\n\n나\n${code}`);
});

test('다른 코드 블록, 그 안에 적힌 보기, items 배열이 아닌 것, 낱말만 든 글은 한 글자도 바꾸지 않음', () => {
  for (const text of [
    '물건을 deliver 해요', '```js\nconst deliver = 1;\n```', '```deliver\nnpm run deliver\n```', '```deliver\n{"items":3}\n```', '```deliver\n{"list":[]}\n```',
    `\`\`\`json\n${LIST}\n\`\`\``, `\`\`\`deliver-notes\n${LIST}\n\`\`\``, `\`\`\`\`md\n보기:\n${BLOCK}\n\`\`\`\`\n끝  \n`, `~~~\n${BLOCK}\n~~~`, `\`\`\`text\n\`\`\`deliver\n${LIST}\n\`\`\``, '', '  앞뒤 빈칸  \n',
  ]) assert.equal(withoutDelivery(text), text, text);
});

test('흘러나오는 중: 목록이 어디까지 왔든 보이지 않고, 앞글은 그대로', () => {
  const whole = `고쳤어요.\n\n${BLOCK}`;
  const from = whole.indexOf('```deliver') + '```deliver'.length;
  for (let i = from; i <= whole.length; i += 1) assert.equal(withoutDelivery(whole.slice(0, i)).trim(), '고쳤어요.', whole.slice(0, i));
});

test('답 줄: 글·답 여럿·글 조각에서 함께 빼 서로 맞고, 내 말과 뺄 것이 없는 줄은 그대로', () => {
  const texts = [`첫 답\n\n${BLOCK}`, BLOCK, '둘째 답', `셋째 답\n${BLOCK}`];
  const row = { type: 'ai', text: texts.join('\n\n'), answerTexts: texts, parts: [{ id: 'a', kind: 'text', text: texts[0] }, { id: 'b', kind: 'tool', text: BLOCK }] };
  const out = withoutDeliveryRow(row);
  assert.deepEqual(out.answerTexts, ['첫 답', '둘째 답', '셋째 답']);
  assert.equal(out.text, out.answerTexts.join('\n\n'));
  assert.deepEqual(out.parts.map((p) => p.text), ['첫 답', BLOCK]);
  assert.equal(out.deliver, LIST, '[채널에 공유]에 함께 넘길 목록은 따로 남김');
  assert.equal(withoutDeliveryRow(out), out, '두 번 해도 같음');
  // 마지막 답이 목록뿐: 앞 묶음에 보인 답을 가릴 수 있게 빈 답으로 남김(steerOrder.js)
  const only = withoutDeliveryRow({ type: 'ai', text: `답\n\n${BLOCK}`, answerTexts: ['답', BLOCK] });
  assert.deepEqual([only.text, only.answerTexts], ['답', ['답', '']]);
  assert.equal(withoutDeliveryRow(only), only);
  assert.match(chatMarkdown([only], { ai: 'claude' }), /\n답\n$/);
  assert.deepEqual([withoutDeliveryRow({ type: 'ai', text: '```deliver\n{"items":[{"n":1,"text":"깨짐",}]}\n```' }).deliver], [undefined], '읽을 수 없는 목록은 남기지 않음');
  for (const same of [{ type: 'me', text: BLOCK }, { type: 'ai', text: '답', parts: [] }, null]) assert.equal(withoutDeliveryRow(same), same);
});

test('폰·내보내기·새 답 표시: 앞 판이 남긴 기록과 플랫폼 기록에서 읽은 답에도 없고, 사람이 쓴 글은 그대로', () => {
  const old = { id: 'r', type: 'ai', text: `답\n\n${BLOCK}`, parts: [{ id: 'p', kind: 'text', text: `앞 답\n${BLOCK}` }] };
  const phone = slimEntry(old);
  assert.equal(phone.text, '답');
  assert.doesNotMatch(JSON.stringify(phone), /deliver|items/);
  assert.equal(slimEntry({ id: 'm', type: 'me', text: BLOCK }).text, BLOCK);
  const md = chatMarkdown([{ type: 'me', text: `이 모양이 뭐예요?\n${BLOCK}` }, old], { ai: 'claude' });
  assert.equal(md.split('```deliver').length, 2, '내 글의 것 하나만');
  // 기록 줄(뺀 것)과 플랫폼 기록(원문)이 같은 차례로 읽혀 두 번 실리지 않음
  const ref = { ref: 'turn-1' };
  const saved = [{ id: 'q', type: 'me', text: '해 줘', turnRef: 'turn-1' }, { id: 'a', type: 'ai', text: '답', rewind: { ...ref, me: 'q' }, userEntryId: 'q' }];
  const native = [{ id: 'n1', type: 'me', text: '해 줘', turnRef: 'turn-1' }, { id: 'n2', type: 'ai', text: `답\n\n${BLOCK}`, turnRef: 'turn-1' }];
  assert.deepEqual(exportEntries(native, saved).map((e) => e.text), ['해 줘', '답']);
  assert.equal(replyDigest('답'), replyDigest(`답\n\n${BLOCK}`));
  assert.equal(splitDelivery(`답\n\n${BLOCK}`).items.length, 1, '앱이 읽는 길은 그대로');
});

test('그리기: 에이전트의 답(html)에서만 빼고, 받은 채널 글은 글자 그대로', async () => {
  const { Markdown, setLocale } = await loadMac({ Markdown: 'src/lib/markdown.jsx#Markdown' });
  setLocale('ko');
  const draw = (props) => renderToStaticMarkup(React.createElement(Markdown, { text: `고쳤어요.\n\n${BLOCK}`, names: [], ...props }));
  for (const more of [{}, { chunked: true }, { streaming: true }, { chunked: true, streaming: true }]) {
    const html = draw({ html: true, ...more });
    assert.ok(html.includes('고쳤어요.') && !/items|deliver/.test(html), JSON.stringify(more));
  }
  assert.match(draw({}), /items/);
});

test('작업 공간의 기록: 할 일을 하다 읽힌 지시 앞의 답, 그 뒤의 보통 답, 스스로 이은 답 모두 목록 없이 남고, 넘길 항목은 앱이 그대로 읽음', async () => {
  auto.on = true;
  const server = new FakeServer({ stages: [{ id: 's1', label: '구현', roles: [] }, { id: 's2', label: '완료', roles: [] }], members: [{ userId: 1, name: '김하나', role: '개발' }], guide: '로그인을 고친다.' });
  const work = `[상태] 완료\n[결과] 고쳤어요.\n[넘길 내용] 없음\n[질문] 없음\n[메모] -\n\n${BLOCK}`;
  const kim = startApp(server, { id: 1, name: '김하나' }, { ai: (call) => (call.mode === 'chat' ? { text: work, texts: [`먼저 살펴봤어요.\n\n${BLOCK}`, work], parts: [{ id: 'x', kind: 'text', text: `먼저 살펴봤어요.\n\n${BLOCK}` }, { id: 'y', kind: 'tool', tool: 'Bash', status: 'done' }] }
    : isBrief(call) ? BRIEF : '[판단] 있음 — 로그인\n[할 일]\n- 로그인 고치기\n[질문]\n없음\n[메모]\n-') });
  await kim.orch.sync();
  await until(() => kim.state().plans.length === 1, '제안');
  await kim.orch.resolvePlan(1, kim.state().plans[0].id, 'approve');
  await until(() => kim.calls.some((c) => c.mode === 'chat') && !kim.state().running, '작업이 끝남');
  await settle(kim);
  kim.orch.appendTurn(1, { type: 'ai', text: `더 할 일은 없어요.\n\n${BLOCK}`, streamId: 'c1' });
  kim.orch.appendTurn(1, { type: 'ai', auto: true, text: `뒤에서 하던 일이 끝났어요.\n\n${BLOCK}`, streamId: 'c2' });
  const rows = kim.orch.logs.readLog(1).filter((e) => e.type === 'ai');
  assert.ok(rows.length >= 3 && rows.some((e) => /먼저 살펴봤어요/.test(JSON.stringify(e))));
  assert.doesNotMatch(JSON.stringify(rows), /```deliver/);
});

test('표지가 가득한 긴 줄에서도 멈추지 않음', () => {
  for (const head of ['```deliver\n', 'deliver\n```js\n', '```deliver {']) {
    const at = process.cpuUsage();
    withoutDelivery(`${head}${'`'.repeat(100_000)}x`);
    assert.ok(process.cpuUsage(at).user < 1500e3, JSON.stringify(head));
  }
  for (const gap of [' ', '\n']) { // 닫지 않은 목록 뒤의 긴 빈칸
    const at = process.cpuUsage();
    assert.match(withoutDelivery(`\`\`\`deliver\n${LIST}${gap.repeat(100_000)}x`), /^\s*x$/);
    assert.ok(process.cpuUsage(at).user < 1500e3, JSON.stringify(gap));
  }
});

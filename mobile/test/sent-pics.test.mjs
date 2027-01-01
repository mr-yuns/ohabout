// 에이전트에 보낸 사진: 내 말풍선 아래 작은 사진(ui/AiParts.jsx SentPics), 이 폰에 있는 것은 그대로·없으면 Mac 에 청함(bridge/remote.js ai.sent)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { settleMine } from '../src/ui/aiState.js';
import { forgetAiImages, fullImage, smallImage, smallImageNow } from '../src/ui/aiImages.js';

test('사진은 말풍선 밖 작은 사진 자리, 다른 파일은 말풍선 안 이름. 사진만 보냈으면 빈 말풍선 없음, 옛 Mac(pic 없음)은 이름', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AiEntry } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const draw = (e) => renderToStaticMarkup(React.createElement(AiEntry, { e: { id: 'm1', type: 'me', text: '', ...e }, ai: 'claude', me: null, where: 'solo:claude:k1' }));
    const both = draw({ text: '이 화면 봐 줘', files: [{ name: '화면.png', image: true, pic: true }, { name: '메모.txt', image: false }] });
    assert.match(both, /<div class="ai-bubble selectable"><span class="ai-files"><span class="ai-file">.*?메모\.txt<\/span><\/span><\/span><\/span><span class="ai-bubble-text">이 화면 봐 줘<\/span><\/div><\/div><div class="ai-sent one"><span class="ai-image wait"/);
    assert.doesNotMatch(both, /화면\.png/, '사진의 이름 칩은 없음');
    const only = draw({ files: [{ name: 'a.png', image: true, blob: new Blob(['x']) }, { name: 'b.png', image: true, pic: true }] });
    assert.doesNotMatch(only, /ai-bubble/);
    assert.equal(only.match(/ai-image wait/g).length, 2);
    assert.match(only, /<div class="ai-sent">/);
    const old = draw({ text: '봐 줘', files: [{ name: '화면.png', image: true }] });
    assert.match(old, /class="ai-file">.*?화면\.png/);
    assert.doesNotMatch(old, /ai-sent/);
  } finally { await server.close(); }
});

test('Mac 의 기록 줄이 와도 이 폰에서 보낸 사진은 가진 것을 그대로 씀', () => {
  const blob = new Blob(['x']);
  const mine = [{ id: 'l1', type: 'me', text: '봐 줘', local: true, files: [{ name: 'a.png', image: true, blob }, { name: 'b.txt', image: false }] }];
  const row = { id: 'm1', type: 'me', text: '봐 줘', files: [{ name: 'a.png', image: true, pic: true }, { name: 'b.txt', image: false }] };
  assert.deepEqual(settleMine(mine, row), [{ ...row, files: [{ ...row.files[0], blob }, row.files[1]] }]);
  assert.deepEqual(settleMine(mine, { ...row, files: [row.files[0]] })[0].files, [row.files[0]], '파일 수가 다르면 Mac 의 것');
  const numbered = { ...row, askId: 'ask1' };
  assert.deepEqual(settleMine(mine.map((e) => ({ ...e, tag: 'ask1' })), numbered, true), [{ ...numbered, files: [{ ...row.files[0], blob }, row.files[1]], tag: 'ask1' }], '번호로 짝지은 줄도 사진과 번호를 함께 이어 둠');
  // Mac 이 파일 이름을 고쳐 적어도 번호로 짝지은 줄은 가진 사진을 씀(검토 F7). 사진과 파일의 차례가 다르면 Mac 의 것
  const renamed = { ...numbered, files: [{ name: 'a-2.png', image: true, pic: true }, row.files[1]] };
  const tagged = mine.map((e) => ({ ...e, tag: 'ask1' }));
  assert.equal(settleMine(tagged, renamed, true)[0].files[0].blob, blob);
  assert.equal(settleMine(tagged, { ...renamed, files: [...renamed.files].reverse() }, true)[0].files.some((f) => f.blob), false);
  assert.deepEqual(settleMine([{ id: 'l2', type: 'me', text: '글만', local: true }], { id: 'm2', type: 'me', text: '글만' }), [{ id: 'm2', type: 'me', text: '글만' }]);
});

test('로그아웃하거나 계정이 바뀌면 받아 둔 그림을 비움(검토 F8)', async () => {
  let asked = 0;
  const get = async () => `data:${asked += 1}`;
  const remote = { ai: { image: get, full: get, sent: get, sentFull: get } };
  const mine = JSON.stringify({ key: 'claude:k1', entryId: 'm1', i: 0 });
  for (const r of ['ref1', mine]) { await smallImage(remote, r); await smallImage(remote, r); await fullImage(remote, r); await fullImage(remote, r); }
  assert.equal(asked, 4, '같은 그림은 한 번만 받음');
  assert.ok(smallImageNow(remote, mine));
  forgetAiImages();
  assert.deepEqual([smallImageNow(remote, 'ref1'), smallImageNow(remote, mine)], ['', '']);
  await fullImage(remote, mine);
  assert.equal(asked, 5);
  assert.match(readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8'), /if \(u\) \{[\s\S]*?\n\s*return;\n\s*\}[\s\S]*?forgetAiDrafts\(room\);\n\s*forgetReviewNotes\(\);\n\s*forgetAiImages\(\);\n\s*\};/);
});

test('Mac 이 둘이면 같은 참조라도 그 Mac 의 그림만 씀. Mac 이 잠깐 끊긴 동안은 받아 둔 것을 그대로(검토 3의 낮음 8)', async () => {
  forgetAiImages();
  const asked = [];
  const remote = { mac: { sid: 'mac-a' }, ai: {} };
  for (const k of ['image', 'full', 'sent', 'sentFull']) remote.ai[k] = async () => { asked.push(`${remote.mac.sid}:${k}`); return `data:${remote.mac.sid}:${k}`; };
  const mine = JSON.stringify({ roomId: 1, entryId: 'm1', i: 0 });
  const all = async () => [await smallImage(remote, 'ref1'), await fullImage(remote, 'ref1'), await smallImage(remote, mine), await fullImage(remote, mine)];
  const of = (sid) => ['image', 'full', 'sent', 'sentFull'].map((k) => `data:${sid}:${k}`);
  assert.deepEqual(await all(), of('mac-a'));
  remote.mac = { sid: 'mac-b' };
  assert.deepEqual([smallImageNow(remote, 'ref1'), smallImageNow(remote, mine)], ['', ''], '앞 Mac 의 그림을 먼저 보이지 않음');
  assert.deepEqual(await all(), of('mac-b'));
  remote.mac = null;
  assert.equal(smallImageNow(remote, 'ref1'), 'data:mac-b:image');
  assert.deepEqual(await all(), of('mac-b'), '끊긴 동안에도 마지막 Mac 의 것');
  remote.mac = { sid: 'mac-a' };
  assert.deepEqual(await all(), of('mac-a'));
  assert.equal(asked.length, 8, '돌아온 Mac 의 그림은 다시 받지 않음');
  const parts = readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /return got\.at === at \? got : \{ src: smallImageNow\(remote, r\), failed: false \};/, '그려 둔 칸도 Mac 이 바뀌면 앞 그림을 놓음');
});

test('보낸 동영상은 사진처럼 말풍선 밖 첫 장면 칸(재생 표시·크기), 이름 칩 없음. 옛 Mac(film 없음)은 이름', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AiEntry } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const draw = (e) => renderToStaticMarkup(React.createElement(AiEntry, { e: { id: 'm1', type: 'me', text: '', ...e }, ai: 'claude', me: null, where: 'solo:claude:k1' }));
    const only = draw({ files: [{ name: '영상.mp4', image: false, film: true, size: 2048 }] });
    assert.doesNotMatch(only, /ai-bubble/, '동영상만 보냈으면 빈 말풍선 없음');
    assert.match(only, /<div class="ai-sent one"><button type="button" class="video-card" aria-label="[^"]*영상\.mp4[^"]*"><span class="video-play"/);
    assert.match(only, /<em aria-hidden="true">2KB<\/em>/, '첫 장면을 받기 전에는 크기');
    const mixed = draw({ text: '봐 줘', files: [{ name: 'a.png', image: true, pic: true }, { name: 'b.mov', image: false, blob: new Blob(['x'], { type: 'video/quicktime' }) }, { name: 'c.txt', image: false }] });
    assert.match(mixed, /<div class="ai-sent"><div class="shots n2"><div><span class="ai-image wait"[^>]*><\/span><\/div><div><button type="button" class="video-card tile"/, '사진과 동영상이 보낸 차례대로 한 묶음에(채널·Mac 과 같게)');
    assert.match(mixed, /class="ai-file">.*?c\.txt/);
    assert.doesNotMatch(mixed, /class="ai-file">[^<]*<[^>]*>[^<]*b\.mov/);
    const old = draw({ text: '봐 줘', files: [{ name: '영상.mp4', image: false }] });
    assert.match(old, /class="ai-file">.*?영상\.mp4/);
    assert.doesNotMatch(old, /video-card/);
  } finally { await server.close(); }
});

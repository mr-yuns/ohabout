// 대화 입력칸: 안내 글 통일, + 메뉴의 항목(사진 찍기·사진·파일·질문하기·사람 부르기), 멘션 번호, 질문하기로 고른 사람.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { mentionsOf, roomDraft } from '../src/ui/roomDraft.js';
import { ko } from './support/dict.mjs';

const source = (p) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8');

// 최종 검토 G10: 입력칸 말은 Mac 과 같은 "메시지 입력"(예전 "메시지 입력하기")
test('모든 대화 입력칸(채널·1:1·스레드·질문에 답하기)의 안내 글은 "메시지 입력" 하나입니다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { COMPOSER_PLACEHOLDER } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    assert.equal(COMPOSER_PLACEHOLDER, undefined, '안내 글은 사전의 키 하나(composer.ph.message)');
    assert.equal(ko('composer.ph.message'), '메시지 입력');
    assert.match(source('Composer.jsx'), /placeholder=\{t\('composer\.ph\.message'\)\}/);
  } finally {
    await server.close();
  }
  const room = source('RoomScreen.jsx');
  assert.doesNotMatch(room, /placeholder=/, '방 화면이 방 이름으로 안내 글을 만들지 않음');
  assert.doesNotMatch(room, /에 메시지 쓰기|님에게 메시지|답글 쓰기|질문에 직접 답하기'/);
});

test('+ 메뉴: 복사한 이미지 붙여넣기 항목은 없고, 질문은 방 입력칸에서만·사람 부르기는 채널에서만 보입니다', async () => {
  assert.doesNotMatch(source('Composer.jsx'), /복사한 이미지 붙여넣기/);
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { composerTools } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    // 대화방 게임: [+] 시트에 "게임" 줄(채널 본문·1:1 입력칸에서, 스레드는 빼요). 사용자 확정 2026-11-29.
    assert.deepEqual(composerTools({ others: 3 }), ['camera', 'files', 'ask', 'game', 'mention']);
    assert.deepEqual(composerTools({ dm: true, others: 1 }), ['camera', 'files', 'ask', 'game']);
    assert.deepEqual(composerTools({ thread: true, others: 3 }), ['camera', 'files', 'mention']);
    assert.deepEqual(composerTools({ others: 0 }), ['camera', 'files', 'game']);
  } finally {
    await server.close();
  }
});

test('보낼 글에서 부른 사람을 번호로 찾습니다(긴 이름 먼저, 나와 쓸 수 없는 사람은 빼고, @전체는 채널에서만)', () => {
  const members = [
    { userId: 1, name: '앨리스' },
    { userId: 2, name: '박지민' },
    { userId: 3, name: '박지민 매니저' },
    { userId: 4, name: '최유나', disabled: true },
  ];
  assert.deepEqual(mentionsOf('@박지민 매니저 확인 부탁해요', members, 1), { mentions: [3] });
  assert.deepEqual(mentionsOf('@박지민 @앨리스 @최유나', members, 1), { mentions: [2] });
  assert.deepEqual(mentionsOf('@전체 회의 시작해요', members, 1), { mentionAll: true });
  assert.deepEqual(mentionsOf('@전체 회의 시작해요', members, 1, { dm: true }), {});
  assert.deepEqual(mentionsOf('메일 a@박지민.com 은 아님', [{ userId: 9, name: '없는 사람' }], 1), {});
});

test('질문하기로 고른 사람은 보낼 때 함께 넘기고, 보내면 비웁니다', async () => {
  const room = { epoch: 7 };
  const draft = roomDraft(room, 1, 5);
  draft.edit({ text: '언제 가능할까요?', askTo: { userId: 2, name: '박지민' } });
  const sent = [];
  await draft.send(async (o) => { sent.push(o); });
  assert.deepEqual(sent[0].askTo, { userId: 2, name: '박지민' });
  assert.equal(sent[0].text, '언제 가능할까요?');
  assert.equal(draft.snapshot().askTo, null);
});

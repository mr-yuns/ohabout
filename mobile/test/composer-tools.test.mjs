// 대화 입력칸: 안내 글 통일, + 메뉴의 항목(사진 찍기·사진·파일·질문하기·사람 부르기), 멘션 번호, 질문하기로 고른 사람.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { mentionChoices, mentionsOf, messageRequest, roomDraft } from '../src/ui/roomDraft.js';
import { ko } from './support/dict.mjs';

const source = (p) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8');

// 최종 검토 G10: 입력칸 말은 Mac 과 같은 "메시지 입력"(예전 "메시지 입력하기"), 스레드는 Mac 스레드 입력칸과 같은 "답글 입력"
test('대화 입력칸(채널·1:1·질문에 답하기)의 안내 글은 "메시지 입력", 스레드는 Mac 처럼 "답글 입력"', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { COMPOSER_PLACEHOLDER } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    assert.equal(COMPOSER_PLACEHOLDER, undefined, '안내 글은 사전의 키 하나(composer.ph.message)');
    assert.equal(ko('composer.ph.message'), '메시지 입력');
    assert.equal(ko('composer.ph.reply'), '답글 입력');
    // 연결이 끊겨도 입력칸에는 알리지 않아요(앱 맨 위 안내 띠가 알림, 2026-12-15 소유자 결정, Mac 과 같음)
    assert.match(source('Composer.jsx'), /placeholder=\{thread \? t\('composer\.ph\.reply'\) : t\('composer\.ph\.message'\)\}/);
    assert.doesNotMatch(source('Composer.jsx'), /composer-offline|composer\.ph\.offline|misc\.send\.offline/);
  } finally {
    await server.close();
  }
  const room = source('RoomScreen.jsx');
  assert.doesNotMatch(room, /placeholder=/, '방 화면이 방 이름으로 안내 글을 만들지 않음');
  assert.doesNotMatch(room, /에 메시지 쓰기|님에게 메시지|답글 쓰기|질문에 직접 답하기'/);
  assert.match(room, /threadId \? t\('composer\.ph\.reply'\) : t\('composer\.ph\.message'\)/, '불러오는 동안의 자리 입력칸도 같은 말');
});

test('입력칸 도구: 복사한 이미지 붙여넣기 항목은 없고, 투표·게임·질문은 방 입력칸에서만(@ 는 글자로 쳐요)', async () => {
  assert.doesNotMatch(source('Composer.jsx'), /복사한 이미지 붙여넣기/);
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { composerTools } = await server.ssrLoadModule('/src/ui/Composer.jsx');
    // 카메라·사진·파일은 사진 판(PhotoSheet.jsx)에 늘 있고, 투표·게임·질문은 채널 본문·1:1 입력칸에서만(스레드는 빼요). 차례는 확정 시안(D-13)
    assert.deepEqual(composerTools({ others: 3 }), ['poll', 'game', 'ask']);
    assert.deepEqual(composerTools({ others: 1 }), ['poll', 'game', 'ask']);
    assert.deepEqual(composerTools({ thread: true, others: 3 }), []);
    assert.deepEqual(composerTools({ others: 0 }), ['poll', 'game']);
  } finally {
    await server.close();
  }
  // 모양(2026-12-15 입력칸 통일, Mac 과 같은 자리): 글 칸 위, 아래 줄 [+] · 도구 ……… 내 봇 칩 · 보내기. 이모지·질문·다듬기는 [+] 시트 안(설명 줄 없이)
  const src = source('Composer.jsx');
  const row = src.slice(src.indexOf('className="composer-tools"'), src.indexOf('<PhotoSheet open={toolMenu}'));
  const order = ["t('composer.add')", '{also}', 'className="grow"', '{bot}', 'composer-send'].map((k) => row.indexOf(k));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), `아래 줄 차례: ${order}`);
  for (const gone of ["t('composer.emoji')", "t('composer.mention')", 'tool-sep', "t('composer.polish')", "t('composer.askPerson')"]) assert.ok(!row.includes(gone), gone);
  const plus = src.slice(src.indexOf('<PhotoSheet open={toolMenu}'), src.indexOf('<Sheet open={!!polish}'));
  for (const k of ["t('composer.menuPoll')", "t('composer.menuGame')", "t('composer.askPerson')", '<PolishAction remote={room.remote} onClick={openPolish} />', "t('composer.emoji')"]) assert.ok(plus.includes(k), k);
  assert.doesNotMatch(plus, / sub=/, '+ 시트 줄은 아이콘 + 이름만');
  assert.ok(src.indexOf('className="composer-input"') < src.indexOf('className="composer-tools"'), '글 칸이 도구 줄 위');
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
  // Mac 과 같은 규칙(app/src/lib/mentions.js callsEveryone): 영어 이름 "@Everyone" 도 모두, 이름이 everyone 인 구성원은 그 사람만
  assert.deepEqual(mentionsOf('@Everyone please check', members, 1), { mentionAll: true });
  assert.deepEqual(mentionsOf('@everyonex', members, 1), {});
  assert.deepEqual(mentionsOf('@everyone please check', [...members, { userId: 9, name: 'everyone' }], 1), { mentions: [9] });
  assert.equal(mentionsOf('@Everyone please check', [...members, { userId: 9, name: 'Eve' }], 1).mentionAll, true);
  // 사용 중지된 사람·봇 별칭의 이름과 코드 안은 모두 부르기가 아니에요
  const kim = [...members, { userId: 9, name: 'Everyone Kim', disabled: true }, { userId: 10, name: '마루', ai: 'claude', aiMentionStatus: 'online', botAlias: 'Everyone Helper' }];
  assert.deepEqual(mentionsOf('@Everyone Kim 확인', kim, 1), {});
  assert.deepEqual(mentionsOf('`@everyone` 은 이렇게 써요', kim, 1), {});
  const ask = messageRequest({ text: '@Everyone Helper 봐 줘', rawText: '@Everyone Helper 봐 줘', askTo: { userId: 2 } }, { members: kim, meId: 1 });
  assert.equal(ask.meta.mentionAll, undefined);
  assert.equal(messageRequest({ text: '@Everyone 봐 줘', rawText: '@Everyone 봐 줘', askTo: { userId: 2 } }, { members: kim, meId: 1 }).meta.mentionAll, true);
  // @ 목록: 대소문자가 달라도 이름을 찾아요
  assert.deepEqual(mentionChoices([{ userId: 9, name: 'Eve' }], 1, 'eve').map((m) => m.name), ['Eve']);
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

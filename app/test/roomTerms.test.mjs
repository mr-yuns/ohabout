// 방 종류(채널·다이렉트 메시지)로 갈리는 화면 글(core/roomTerms.mjs): 종류를 아는 기준, 조사, 모를 때의 종류 없는 말, 방 서버 사본
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOTH, BOTH_SHORT, CHANNEL, DIRECT, backTo, infoTitle, isDirect, josa, openLabel, roomKind, roomKindName, roomPlace, roomWord, sharedChip, shareLabel, switchTo, thisRoom, unnamed } from '../core/roomTerms.mjs';

test('사본: 방 서버가 쓰는 server/src/roomTerms.mjs 가 core/roomTerms.mjs 와 같음', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(read('../../server/src/roomTerms.mjs'), read('../core/roomTerms.mjs'), '다르면 app/core/roomTerms.mjs 를 server/src/roomTerms.mjs 로 복사해 주세요.');
});

test('방 종류를 아는 기준: boolean, 방 줄의 kind, 방 목록 응답의 dm 칸. 모르면 null', () => {
  assert.equal(roomKind(true), 'dm');
  assert.equal(roomKind(false), 'channel');
  assert.equal(roomKind({ kind: 'dm' }), 'dm');
  assert.equal(roomKind({ kind: 'feature' }), 'channel');
  assert.equal(roomKind({ kind: 'chat', dm: { userId: 3 } }), 'channel'); // kind 가 먼저
  assert.equal(roomKind({ id: 1, title: '이동료', dm: { userId: 3, name: '이동료' } }), 'dm'); // 방 목록 응답(kind 없는 옛 모양)
  assert.equal(roomKind({ id: 1, title: '배포', dm: null }), 'channel'); // dm 칸을 실어 보낸 줄
  assert.equal(roomKind('dm'), 'dm');
  assert.equal(roomKind('chat'), 'channel');
  for (const x of [null, undefined, '', {}, { id: 1, title: '배포' }, 0, 1]) assert.equal(roomKind(x), null, String(JSON.stringify(x)));
  assert.equal(isDirect({ dm: {} }), true);
  assert.equal(isDirect(null), false);
});

test('조사: 받침·ㄹ 받침(으로/로)·받침 없음, 받침과 상관없는 조사, 한글이 아닌 끝 글자', () => {
  assert.equal(josa('채널', '을/를'), '을');
  assert.equal(josa('채널', '으로/로'), '로'); // ㄹ 받침
  assert.equal(josa('채널', '이에요/예요'), '이에요');
  assert.equal(josa('다이렉트 메시지', '을/를'), '를');
  assert.equal(josa('다이렉트 메시지', '으로/로'), '로');
  assert.equal(josa('이곳', '으로/로'), '으로');
  assert.equal(josa('이곳', '은/는'), '은');
  assert.equal(josa('채널', '의'), '의');
  // 영문·숫자 끝 글자는 읽는 소리로(latinFinal, Mac 화면 app/src/lib/format.js 의 josa 와 한 구현): 큐에이로·큐에이를, 클로드를, 깃허브를, 맥을
  assert.equal(josa('QA', '으로/로'), '로');
  assert.equal(josa('QA', '을/를'), '를');
  assert.deepEqual(['Claude', 'GitHub', 'Mac', 'URL', '7'].map((w) => josa(w, '을/를')), ['를', '를', '을', '을', '을']);
  // 그래도 판단이 서지 않으면(기호로 끝남) 둘을 함께 적어요
  assert.equal(josa('v1.2…', '으로/로'), '(으)로');
  assert.equal(josa('v1.2…', '을/를'), '을(를)');
  assert.equal(josa('채널', ''), '');
});

test('글: 채널·다이렉트 메시지·모름(종류 없는 말)', () => {
  const ch = { kind: 'chat' };
  const dm = { kind: 'dm' };
  const rows = [
    // [부름, 채널, 다이렉트 메시지, 모름]
    [(x) => roomKindName(x), CHANNEL, DIRECT, BOTH_SHORT],
    [(x) => roomWord(x, '을/를'), '채널을', '다이렉트 메시지를', '채널·다이렉트 메시지를'],
    [(x) => roomWord(x, '으로/로'), '채널로', '다이렉트 메시지로', '채널·다이렉트 메시지로'],
    [(x) => roomWord(x, '이/가'), '채널이', '다이렉트 메시지가', '채널·다이렉트 메시지가'],
    [(x) => thisRoom(x), '이 채널', '이 다이렉트 메시지', '이곳'],
    [(x) => thisRoom(x, '의'), '이 채널의', '이 다이렉트 메시지의', '이곳의'],
    [(x) => thisRoom(x, '에서는'), '이 채널에서는', '이 다이렉트 메시지에서는', '이곳에서는'],
    [(x) => thisRoom(x, '은/는'), '이 채널은', '이 다이렉트 메시지는', '이곳은'],
    [(x) => roomPlace(x, '배포 준비', '에서'), '‘배포 준비’ 채널에서', '배포 준비 님과의 다이렉트 메시지에서', '‘배포 준비’에서'],
    [(x) => roomPlace(x, '이동료', '을/를'), '‘이동료’ 채널을', '이동료 님과의 다이렉트 메시지를', '‘이동료’를'],
    [(x) => roomPlace(x, '', '에서'), '채널에서', '다이렉트 메시지에서', '이곳에서'],
    [shareLabel, '채널에 공유', '다이렉트 메시지에 공유', '공유'],
    [sharedChip, '채널에 공유함', '다이렉트 메시지에 공유함', '공유함'],
    [infoTitle, '채널 정보', '다이렉트 메시지 정보', '정보'],
    [backTo, '채널로 돌아가기', '다이렉트 메시지로 돌아가기', '돌아가기'],
    [switchTo, '이 채널로 바꿔 보기', '이 다이렉트 메시지로 바꿔 보기', '이쪽으로 바꿔 보기'],
    [openLabel, '채널 열기', '다이렉트 메시지 열기', '열기'],
    [unnamed, '이름 없는 채널', '다이렉트 메시지', '이름 없음'],
  ];
  for (const [fn, a, b, c] of rows) {
    assert.equal(fn(ch), a);
    assert.equal(fn(false), a);
    assert.equal(fn(dm), b);
    assert.equal(fn(true), b);
    assert.equal(fn(null), c);
    assert.equal(fn(undefined), c);
  }
  assert.equal(BOTH, '채널과 다이렉트 메시지');
  // 모를 때 돌려주는 글에 한 종류만 가리키는 말이 섞이지 않아요(채널로 짐작하지 않음)
  for (const [,,, c] of rows) { const rest = c.replace(BOTH_SHORT, ''); assert.ok(!rest.includes(CHANNEL) && !rest.includes(DIRECT), c); }
});

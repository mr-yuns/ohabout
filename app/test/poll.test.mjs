// 투표(#11): 잠그기·풀기(질문·선택지는 잠긴 덩어리에만), 모양 확인, 결과 계산, 화면 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { cleanPoll, pollDeadline, pollIsClosed, pollProblem, pollText, POLL_OPTIONS_MAX } from '../core/poll.mjs';
import { nextChoices, pollTally } from '../src/lib/poll.js';

function vaultWith(roomId, userId = 1) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

test('잠그기: 질문·선택지는 잠긴 덩어리에만, 서버에는 선택지 수와 여러 개 고르기 여부만', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', poll: { question: ' 가나다상사 인수 찬반 ', options: ['찬성', ' 반대 ', ''], multi: true } });
  const wire = JSON.stringify(sent);
  assert.ok(!wire.includes('가나다상사') && !wire.includes('찬성') && !wire.includes('question'), wire);
  assert.deepEqual(sent.meta, { poll: { options: 2, multi: true } });
  const row = { id: 30, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, meta: { poll: { options: 2, multi: true, closedAt: '2026-11-25T01:00:00.000Z' } }, poll: { votes: [] } };
  const opened = content.openMessage(row);
  assert.deepEqual(opened.meta.poll, { question: '가나다상사 인수 찬반', options: ['찬성', '반대'], multi: true, closedAt: '2026-11-25T01:00:00.000Z' });
  assert.equal(opened.body, '📊 투표: 가나다상사 인수 찬반\n1. 찬성\n2. 반대');
  assert.deepEqual(opened.poll, { votes: [] });
  // 서버가 말한 선택지 수와 잠긴 선택지가 다르면 투표로 보이지 않음(본문 글자만)
  const again = async () => (await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', poll: { question: 'q', options: ['a', 'b'] } })).body;
  const odd = content.openMessage({ ...row, id: 31, body: await again(), meta: { poll: { options: 3 } } });
  assert.equal(odd.meta.poll, undefined);
  assert.equal(odd.body, '📊 투표: q\n1. a\n2. b');
  // 서버가 투표라고 하지 않은 글은 잠긴 덩어리에 poll 이 있어도 투표가 아님
  assert.equal(content.openMessage({ ...row, id: 32, body: await again(), meta: {} }).meta.poll, undefined);
  // 열 수 없는 글(같은 글 식별자를 다른 글에 베껴 넣음)에도 서버의 poll 칸은 남기지 않음
  const copied = content.openMessage({ ...row, id: 33 });
  assert.ok(copied.locked && copied.meta.poll === undefined);
  // 보통 글은 그대로
  const plain = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '안녕' });
  assert.equal(plain.meta, undefined);
});

test('잠그기: 투표는 방 본문에 올리는 일반 글만(채널에서 부른 AI 글도 됨), 모양이 틀리면 보내지 않음', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const code = (b) => content.seal('POST', '/api/rooms/7/messages', b).then(() => 'ok', (e) => e.code);
  const poll = { question: 'q', options: ['a', 'b'] };
  assert.equal(await code({ kind: 'chat', body: '', poll }), 'ok');
  assert.equal(await code({ kind: 'question', body: 'x', targetUserId: 2, poll }), 'bad_poll');
  assert.equal(await code({ kind: 'chat', body: '', poll, threadId: 3 }), 'bad_poll');
  assert.equal(await code({ kind: 'chat', body: '', poll, meta: { replyTo: 3 } }), 'bad_poll');
  assert.equal(await code({ kind: 'chat', body: '', poll, asAi: true }), 'ok'); // 부름받은 AI 가 요청대로 올리는 투표
  assert.equal(await code({ kind: 'chat', body: '', poll, asAi: true, meta: { replyTo: 3 } }), 'bad_poll');
  assert.equal(await code({ kind: 'chat', body: '', poll: { question: 'q', options: ['a'] } }), 'bad_poll');
  // 평문 meta 로 poll 을 몰래 넣어도 서버로 나가지 않음
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '보통 글', meta: { poll: { question: '비밀', options: ['x', 'y'] } } });
  assert.equal(sent.meta?.poll, undefined);
  assert.ok(!JSON.stringify(sent).includes('비밀'));
});

test('모양 확인과 옛 앱용 본문', () => {
  // 말씨 기준(docs/glossary.md): '적다' → '입력'
  assert.equal(pollProblem({ question: '', options: ['a', 'b'] }), '투표 질문을 입력해 주세요.');
  // 말씨 기준(docs/glossary.md): '적다' → '입력'
  assert.equal(pollProblem({ question: 'q', options: ['a', ' '] }), '선택지를 2개 이상 입력해 주세요.');
  assert.equal(pollProblem({ question: 'q', options: ['a', 'a'] }), '같은 선택지가 있어요.');
  assert.match(pollProblem({ question: 'q', options: Array.from({ length: POLL_OPTIONS_MAX + 1 }, (_, i) => `${i}`) }), /10개까지/);
  assert.match(pollProblem({ question: 'q'.repeat(201), options: ['a', 'b'] }), /200자/);
  assert.match(pollProblem({ question: 'q', options: ['a'.repeat(81), 'b'] }), /80자/);
  assert.equal(pollProblem({ question: 'q', options: ['a', 'b'] }), null);
  assert.equal(pollText({ question: '점심', options: ['국밥', '피자'] }), '📊 투표: 점심\n1. 국밥\n2. 피자');
});

test('결과 계산: 참여 인원·비율·내 선택·최다 득표', () => {
  const poll = { question: 'q', options: ['국밥', '피자', '샐러드'] };
  const votes = [{ choice: 0, users: [{ id: 1, name: '나' }, { id: 2, name: '가' }] }, { choice: 2, users: [{ id: 2, name: '가' }] }];
  const t = pollTally(poll, votes, 1);
  assert.equal(t.total, 2);
  assert.deepEqual(t.mine, [0]);
  assert.deepEqual(t.rows.map((r) => [r.count, r.pct, r.mine, r.top]), [[2, 100, true, true], [0, 0, false, false], [1, 50, false, false]]);
  const empty = pollTally(poll, undefined, 1);
  assert.deepEqual([empty.total, empty.rows.some((r) => r.top)], [0, false]);
});

test('누를 때 보낼 선택: 하나만 고르기는 바꾸거나 거두고, 여러 개 고르기는 더하거나 뺌', () => {
  assert.deepEqual(nextChoices({ multi: false }, [], 1), [1]);
  assert.deepEqual(nextChoices({ multi: false }, [1], 2), [2]);
  assert.deepEqual(nextChoices({ multi: false }, [1], 1), []);
  assert.deepEqual(nextChoices({ multi: true }, [2], 0), [0, 2]);
  assert.deepEqual(nextChoices({ multi: true }, [0, 2], 2), [0]);
});

test('화면 연결: 입력칸의 투표 단추, 글은 투표 카드로 그리고 고칠 수 없음', () => {
  const composer = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8');
  // 투표 만들기는 도구 줄의 + 넣기 메뉴 항목(스레드 입력칸에는 없음). + 단추는 연결이 끊기면 꺼집니다.
  assert.match(composer, /\{!threadMode && <>\n\s*<MenuItem icon=\{<Icon\.Poll size=\{16\} \/>\} disabled=\{!connected\} title=\{needConn\} onClick=\{\(\) => \{ setPlusAnchor\(null\); setPollOpen\(true\); \}\}>투표 만들기<\/MenuItem>/);
  assert.match(composer, /<ToolIcon label="넣기"[^>]*\n\s*disabled=\{!connected && !inMenu\}/); // 끊겨도 접힌 단추가 있으면 열려요
  const message = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(message, /\{poll && <PollCard /);
  assert.match(message, /\{bodyShown && !poll[^<]*<Body /);
  assert.match(message, /includes\(m\.kind\) && !poll( && !ladder)?;/);
});


test('마감 시각: 없는 날짜·시간대 누락·지난 시각을 거르고, 읽을 때는 마감된 투표도 유지합니다', () => {
  const base = {question:'질문',options:['예','아니요']};
  const at = '2030-11-25T08:30:00.000Z';
  const now = Date.parse(at) - 1;
  assert.equal(pollDeadline('2030-11-25T08:30:00Z'), at);
  for (const closesAt of ['2030-02-30T08:30:00Z','2030-11-25T08:30', 'no', null, '', 123]) {
    assert.match(pollProblem({...base,closesAt}), /마감 날짜/);
  }
  assert.equal(pollProblem({...base,closesAt:at},{fresh:true,now}), null);
  assert.match(pollProblem({...base,closesAt:at},{fresh:true,now:now+1}), /지금보다 뒤/);
  assert.equal(pollProblem({...base,closesAt:at},{now:now+2}), null);
  assert.equal(pollIsClosed({closesAt:at}, now), false);
  assert.equal(pollIsClosed({closesAt:at}, now+1), true);
  assert.equal(pollIsClosed({}, now+100), false);
  assert.equal(pollIsClosed({closedAt:at}, now), true);
  assert.equal(cleanPoll({...base,closesAt:at}).closesAt, at);
  assert.match(pollText({...base,closesAt:at}), /마감:/);
  assert.equal(readFileSync(new URL('../../server/src/poll.mjs',import.meta.url),'utf8'), readFileSync(new URL('../core/poll.mjs',import.meta.url),'utf8'));
});

test('마감 시각은 암호문과 공개 메타 양쪽에 묶고, 서버가 시각을 바꾸면 투표 카드로 열지 않습니다', async () => {
  const content = new Content({vault:vaultWith(7),api:async()=>({members:[]})});
  const closesAt = new Date(Date.now()+3600000).toISOString();
  const sent = await content.seal('POST','/api/rooms/7/messages',{kind:'chat',body:'',poll:{question:'비밀 질문',options:['비밀 하나','비밀 둘'],closesAt}});
  assert.deepEqual(sent.meta.poll,{options:2,closesAt});
  assert.ok(!JSON.stringify(sent).includes('비밀'));
  const row = {id:40,roomId:7,kind:'chat',authorId:1,keyVersion:1,body:sent.body,meta:sent.meta};
  assert.equal(content.openMessage(row).meta.poll.closesAt,closesAt);
  assert.equal(content.openMessage({...row,meta:{poll:{options:2,closesAt:new Date(Date.parse(closesAt)+60000).toISOString()}}}).meta.poll,undefined);
  assert.equal(content.openMessage({...row,meta:{poll:{options:2}}}).meta.poll,undefined);
});

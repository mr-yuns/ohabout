// 채널 안내 줄(kind 'system')의 글: Mac·폰이 함께 쓰는 core/systemText.mjs 를 실제로 불러 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LEGACY_SYSTEM_TEXT, systemRef, systemText } from '../core/systemText.mjs';
import { stageMovedText } from '../src/lib/stages.js';
import { stageMovedText as coreStageMoved } from '../core/systemText.mjs';

const sys = (body, meta = {}) => ({ kind: 'system', body, meta });

test('event 를 아는 줄은 지금 문구로 다시 만들어요(저장된 옛 본문과 상관없이)', () => {
  assert.deepEqual(systemText(sys('채널에 들어왔어요.', { event: 'member_join' })), { text: '채널에 들어왔어요.', who: true });
  assert.deepEqual(systemText(sys('방에서 나갔어요.', { event: 'member_leave' })), { text: '채널에서 나갔어요.', who: true });
  assert.equal(systemText(sys('AI 지침을 올렸어요.', { event: 'ai_guide', first: true })).text, '이 채널의 봇 지침을 올렸어요.');
  assert.equal(systemText(sys('봇 지침을 바꿨어요.', { event: 'ai_guide' })).text, '이 채널의 봇 지침을 바꿨어요.');
  assert.equal(systemText(sys('AI 지침을 지웠어요.', { event: 'ai_guide', cleared: true })).text, '이 채널의 봇 지침을 삭제했어요.');
  assert.equal(systemText(sys('이 채널의 링크를 넣었어요.', { event: 'link', cleared: false })).text, '이 채널의 링크를 넣었어요.');
  assert.equal(systemText(sys('이 방의 링크를 바꿨어요.', { event: 'link', cleared: false })).text, '이 채널의 링크를 바꿨어요.');
  assert.equal(systemText(sys('이 채널의 링크를 지웠어요.', { event: 'link', cleared: true })).text, '이 채널의 링크를 삭제했어요.');
  assert.equal(systemText(sys('', { event: 'flow', on: true })).text, '할 일과 차례 알림을 켰어요.');
  assert.equal(systemText(sys('', { event: 'bot_chain', on: false })).text, '봇끼리 서로 부르기를 껐어요.');
  assert.equal(systemText(sys('새 구성원에게 이전 대화 보이기를 켰어요. 이제 초대받는 사람은 이전 대화도 봐요.', { event: 'history_visible', on: true })).text, '새 구성원에게 이전 메시지 보이기를 켰어요.');
  assert.equal(systemText(sys('질문 조사 때 채널의 최근 대화 참고를 껐어요.', { event: 'question_context', on: false })).text, '질문 조사 때 최근 메시지 참고를 껐어요.');
  // 서버 관리자가 막은 줄은 이름을 붙이지 않아요
  assert.deepEqual(systemText(sys('서버 관리자가 막아 최근 대화 참고가 꺼졌어요.', { event: 'question_context', on: false, by: 'admin' })), { text: '앱 관리자가 막아 최근 메시지 참고가 꺼졌어요.', who: false });
  // 단계 이동: Mac(함수를 줌)·폰(기본값) 모두 core 의 같은 stageMovedText 로 다시 만든 글
  assert.equal(systemText(sys('진행 단계를 ‘디자인’으로 넘겼어요.', { event: 'stage', to: { label: '구현' } }), { stageMoved: stageMovedText }).text, stageMovedText('구현'));
  assert.equal(systemText(sys('진행 단계를 ‘디자인’으로 넘겼어요.', { event: 'stage', to: { label: '구현' } })).text, '진행 단계를 ‘구현’으로 넘겼어요.');
  assert.equal(systemText(sys('진행 단계를 ‘디자인’으로 넘겼어요.', { event: 'stage' })).text, '진행 단계를 ‘디자인’으로 넘겼어요.'); // 단계 이름을 모르면 저장된 본문
  for (const label of ['구현', '디자인', '검증', '개발', '설계', '배포', '테스트', 'QA', '배포 준비', '퍼블리싱', '']) /* ㄹ 받침(개발·설계 → 로), 받침 없음(배포·테스트 → 로), 받침(구현·검증 → 으로), 한글 아님 */ assert.equal(coreStageMoved(label), stageMovedText(label), label); // 서버 사본(stageRoles)과 같은 글
  // 봇끼리 멈춤은 본문에 이름이 이미 들어 있어 앞에 이름을 붙이지 않아요
  assert.deepEqual(systemText(sys('가온 님이 봇끼리 대화를 멈췄어요.', { event: 'bot_chain_stop', chain: 3 })), { text: '가온 님이 봇끼리 대화를 멈췄어요.', who: false });
});

test('event 가 없는 옛 줄은 서버의 옛 문구와 똑같을 때만 바꾸고, 모르는 본문은 그대로', () => {
  assert.deepEqual(systemText(sys('채널에 들어왔어요.')), { text: '채널에 들어왔어요.', who: true }); // 예전 "채널" 시절 본문은 지금 문구와 같아 그대로
  assert.equal(systemText(sys('대화에서 나갔어요.')).text, '채널에서 나갔어요.');
  assert.equal(systemText(sys('질문 조사 때 방의 최근 대화 참고를 켰어요. 이제 질문받은 사람의 AI가 질문 전 30분 안의 글과 그 질문의 댓글을 참고해요(AI 서비스로 전달돼요).')).text, '질문 조사 때 최근 메시지 참고를 켰어요.');
  assert.deepEqual(systemText(sys('서버 관리자가 이 기능을 막아, 질문 조사 때 채널의 최근 대화 참고가 꺼졌어요. 다시 허용되면 채널 설정에서 다시 켤 수 있어요.')), { text: '앱 관리자가 막아 최근 메시지 참고가 꺼졌어요.', who: false });
  // 옛 문구가 일부로 섞인 본문·모르는 본문은 손대지 않아요
  assert.equal(systemText(sys('채널에 들어왔어요. 반가워요')).text, '채널에 들어왔어요. 반가워요');
  assert.equal(systemText(sys('점심 방에 들어왔어요.')).text, '점심 방에 들어왔어요.');
  assert.equal(systemText(sys('진행 단계를 ‘기획’으로 넘겼어요.', { event: 'unknown_new' })).text, '진행 단계를 ‘기획’으로 넘겼어요.');
  assert.equal(systemText({ kind: 'system' }).text, '');
});

test('운영 1.0.41 의 "채팅" 시절 본문도 지금 문구로 보여요(넣었어요/바꿨어요·관리자 줄 구분 유지)', () => {
  assert.equal(systemText(sys('채팅에 들어왔어요.')).text, '채널에 들어왔어요.');
  assert.equal(systemText(sys('채팅에서 나갔어요.')).text, '채널에서 나갔어요.');
  assert.equal(systemText(sys('이 채팅의 링크를 넣었어요.', { event: 'link' })).text, '이 채널의 링크를 넣었어요.');
  assert.equal(systemText(sys('이 채팅의 링크를 바꿨어요.', { event: 'link' })).text, '이 채널의 링크를 바꿨어요.');
  assert.equal(systemText(sys('이 채팅의 링크를 넣었어요.')).text, '이 채널의 링크를 넣었어요.');
  assert.deepEqual(systemText(sys('서버 관리자가 막아 최근 채팅 참고가 꺼졌어요.')), { text: '앱 관리자가 막아 최근 메시지 참고가 꺼졌어요.', who: false });
  const chatEra = ['채팅에 들어왔어요.', '채팅에서 나갔어요.', '이 채팅의 링크를 넣었어요.', '이 채팅의 링크를 바꿨어요.', '이 채팅의 링크를 삭제했어요.',
    '질문 조사 때 최근 채팅 참고를 켰어요.', '질문 조사 때 최근 채팅 참고를 껐어요.', '서버 관리자가 막아 최근 채팅 참고가 꺼졌어요.',
    '새 구성원에게 이전 채팅 보이기를 켰어요.', '새 구성원에게 이전 채팅 보이기를 껐어요.',
    '이 채팅의 봇 지침을 올렸어요.', '이 채팅의 봇 지침을 바꿨어요.', '이 채팅의 봇 지침을 삭제했어요.'];
  for (const body of chatEra) {
    assert.ok(LEGACY_SYSTEM_TEXT.has(body), body);
    assert.doesNotMatch(systemText(sys(body)).text, /채팅/, body);
  }
  // 예전 "채널" 시절 본문 가운데 지금 문구와 같은 것은 표에 열쇠로 두지 않아요(열쇠와 값이 같아짐)
  for (const body of ['채널에 들어왔어요.', '채널에서 나갔어요.', '이 채널의 링크를 넣었어요.', '이 채널의 링크를 바꿨어요.', '이 채널의 링크를 삭제했어요.']) {
    assert.ok(!LEGACY_SYSTEM_TEXT.has(body), body);
    assert.equal(systemText(sys(body)).text, body);
  }
});


test('옛 문구 표의 새 문구에는 옛말(방·채팅·대화를 가리키는 말)이 없고, 서버가 지금 쓰는 문구와 같아요', () => {
  const server = readFileSync(new URL('../../server/src/server.js', import.meta.url), 'utf8');
  for (const [old, now] of LEGACY_SYSTEM_TEXT) {
    assert.doesNotMatch(now, /채팅|대화|방의|방에|방에서|AI 지침/, old);
    assert.ok(server.includes(`'${now}'`) || /^이 채널의 봇 지침을/.test(now), `서버가 쓰는 문구: ${now}`);
    assert.notEqual(old, now);
  }
});

test('Mac·폰 화면은 안내 줄을 같은 함수로 그려요(말풍선·목록 미리보기)', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  // 글은 모두 core/systemText.mjs 에서(Mac 은 이름 자리에 <Who> 를 끼우려고 systemRef, 나머지는 systemLine). 보는 사람의 언어로 그리는 시험은 i18nSystemText·i18nSystemUi 가 봐요.
  assert.match(read('src/components/Message.jsx'), /const line = systemRef\(m, \{ hasName: true, stageLabel: \(label\) => stageLabelOf\(\{ label \}, t\) \}\);/); // 기본 단계 이름은 보는 사람의 언어로(Task 4.5)
  assert.match(read('src/lib/roomItems.js'), /last\.kind === 'system'[^\n]*systemLine\(last, t,/);
  assert.match(read('src/lib/homeBoard.js'), /last\.kind === 'system'[^\n]*systemLine\(last, t,/);
  assert.match(read('../mobile/src/ui/Message.jsx'), /systemLine\(m, t, \{ name: m\.authorName, stageLabel: \(label\) => stageLabelOf\(\{ label \}, t\) \}\)/);
  assert.match(read('../mobile/src/ui/Rooms.jsx'), /last\.kind === 'system'[^\n]*systemLine\(last, t,/);
});

test('systemRef: direction proposed/changed use person(), agreed has no name', () => {
  const m = (state) => ({ body: '', meta: { event: 'direction', state } });
  assert.deepEqual(systemRef(m('proposed'), { hasName: true }), { key: 'system.direction.proposed.named', params: {}, needsName: true, who: true });
  assert.deepEqual(systemRef(m('proposed')), { key: 'system.direction.proposed.plain', params: {}, needsName: false, who: true });
  assert.equal(systemRef(m('changed'), { hasName: true }).key, 'system.direction.changed.named');
  assert.equal(systemRef(m('changed')).key, 'system.direction.changed.plain');
  for (const hasName of [true, false]) assert.deepEqual(systemRef(m('agreed'), { hasName }), { key: 'system.direction.agreed', params: {}, needsName: false, who: false });
});

test('M5: the direction-changed line says 수정 (screen terms), in the app copy and the server line', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const ko = createI18n('ko').t;
  for (const k of ['named', 'plain']) {
    const line = ko(`system.direction.changed.${k}`, { name: '가나' });
    assert.match(line, /수정했어요/, line);
    assert.doesNotMatch(line, /고쳤어요/, line);
  }
  const server = readFileSync(new URL('../../server/src/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("'단계별 방향을 수정했어요.'"));
  assert.ok(!server.includes('단계별 방향을 고쳤어요'));
});

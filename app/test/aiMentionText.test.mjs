import assert from 'node:assert/strict';
import test from 'node:test';
import { aiMentionCandidates, aiMentionLabel, aiMentionStatusLabel, bodyWithoutAiMentions, moveAiPicks, resolveAiMentions } from '../electron/aiMentionText.mjs';

const members = [
  { userId: 1, name: '김기획', ai: 'claude', aiMentionStatus: 'online' },
  { userId: 2, name: '이개발', ai: 'none', aiMentionStatus: 'online' },
  { userId: 3, name: '박운영', ai: 'codex', aiMentionStatus: 'busy' },
  { userId: 4, name: '김기획', ai: 'codex', aiMentionStatus: 'online' },
];

test('봇을 켠 사람만 후보로 만들고 동명이인은 고르지 않는다(봇 이름은 "○○님의 봇")', () => {
  assert.equal(aiMentionLabel(members[0]), '김기획님의 봇');
  assert.deepEqual(aiMentionCandidates(members, '박운'), [{ ...members[2], aiMention: true, mentionName: '박운영님의 봇' }]);
  assert.equal(aiMentionCandidates(members, '김기획').length, 2);
  assert.deepEqual(aiMentionCandidates(members, '이개발'), []);
});

test('경계가 맞는 옛 표기(@○○님의 AI)도 추출하고 본문에서 사람 멘션 검색용으로 제거한다(옛 앱이 보낸 호출)', () => {
  const unique = [members[0], members[2]];
  const text = '@김기획님의 AI 맛집을 알려줘 @김기획님의 AI. @김기획님의 AI회의 @김기획님의 AI';
  assert.deepEqual(resolveAiMentions(text, unique).ids, [1]);
  assert.equal(bodyWithoutAiMentions(text, unique), '          맛집을 알려줘          . @김기획님의 AI회의          ');
});

test('동명이인은 직접 입력을 거부하지만 자동완성 선택 신원으로 하나를 확정한다', () => {
  const text = '@김기획님의 AI 맛집을 알려줘';
  assert.match(resolveAiMentions(text, members).error, /이름의 봇이 여럿이에요/);
  const pick = { userId: 1, name: '김기획', start: 0, end: '@김기획님의 AI'.length };
  assert.deepEqual(resolveAiMentions(text, members, [pick]).ids, [1]);
  const both = text + ' @김기획님의 AI';
  const second = {...pick, userId: 4, start: text.length + 1, end: both.length};
  assert.deepEqual(resolveAiMentions(both, members, [pick,second]).ids, [1,4]);
  const moved = moveAiPicks(text, '질문 ' + text, [pick]);
  assert.deepEqual(resolveAiMentions('질문 ' + text, members, moved).ids, [1]);
  assert.deepEqual(moveAiPicks(text, '', [pick]), []);
  assert.deepEqual(moveAiPicks(text, text, [pick], { start: 0, end: text.length }), []);
  assert.match(resolveAiMentions(text, members.filter(m => m.userId !== 1), [pick]).error, /부를 수 없어요/);
});

test('자기 AI와 오프라인 상태가 있는 연결 AI는 호출을 막고 코드·메일은 건너뛴다', () => {
  const own = { userId: 8, name: '나', ai: 'claude', aiMentionStatus: 'offline' };
  const text = '`@나님의 AI` mail@domain.test @나님의 AI 맛집';
  const result = resolveAiMentions(text, [own]);
  assert.deepEqual(result.ids, []);
  assert.match(result.error, /나님의 봇이 지금 쉬고 있어요\. 주인의 Mac이 꺼져 있거나/);
  assert.match(result.question, /mail@domain\.test/);
  assert.match(result.question, /@나님의 AI 맛집/);
});

test('AI 표기만 보낸 요청은 내용 오류로 막는다', () => {
  const result = resolveAiMentions('@박운영님의 AI', members);
  assert.match(result.error, /내용을 함께/);
});

test('미연결·탈퇴·비활성 대상과 긴 이름, 인용과 메일을 구분한다', () => {
  const all = [...members, { userId: 6, name: '강 다영', ai: 'llm', aiMentionStatus: 'online' }, { userId: 7, name: '강', ai: 'codex', aiMentionStatus: 'online' }, {userId:8, name:'비활성', ai:'codex', disabled:true}];
  for (const name of ['이개발','없는 이름','비활성']) assert.match(resolveAiMentions('@'+name+'님의 AI 질문', all).error, /부를 수 없어요/);
  assert.deepEqual(resolveAiMentions('hello@강님의 AI, @강 다영님의 AI 점심', all).ids, [6]);
  assert.deepEqual(resolveAiMentions('코드\n```\n@강님의 AI 질문', all).ids, []);
  assert.deepEqual(resolveAiMentions('@박운영 @ALL 공지', all).ids, []);
  assert.equal(bodyWithoutAiMentions('일반 메시지', all, 7), '');
  assert.deepEqual(resolveAiMentions('https://example.com/@강님의%20AI', all).ids, []);
});

test('접속한 사람이나 구버전의 프로젝트 상태로 AI 호출 가능 여부를 추정하지 않는다', () => {
  const old = {userId:11,name:'다온',ai:'claude',online:true,aiStatus:'online'};
  assert.deepEqual(aiMentionCandidates([old]),[]);
  assert.deepEqual(resolveAiMentions('@다온님의 AI 안녕', [old]).ids, []);
  assert.equal(aiMentionCandidates([{...old,aiStatus:'offline',aiMentionStatus:'busy'}]).length,1);
  assert.equal(aiMentionStatusLabel(old), '부를 수 없음');
  assert.equal(aiMentionStatusLabel({...old, aiMentionStatus:'online'}), '부를 수 있음');
  assert.equal(aiMentionStatusLabel({...old, aiMentionStatus:'busy'}), '부를 수 있음 · 작업 중');
});

// ── 1단계: 새 호출 표기(@별칭·@○○님의 봇), 별칭과 사람 이름 겹침, 남이 부르기 꺼짐, 옛 앱 주인에게는 옛 표기
const bots = [
  { userId: 1, name: '김기획', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미' },
  { userId: 3, name: '박운영', ai: 'kiro', aiMentionStatus: 'online' },
  { userId: 5, name: '최서비스', ai: 'codex', aiMentionStatus: 'online', botAlias: '민수', botOthersOff: true },
];

test('새 표기: "@별칭"과 "@○○님의 봇"을 사람 번호로 잇고, 질문에서는 빼요', () => {
  const r = resolveAiMentions('@도우미 오늘 일정 정리해 줘', bots);
  assert.deepEqual(r.ids, [1]);
  assert.equal(r.question, '오늘 일정 정리해 줘');
  assert.deepEqual(resolveAiMentions('@박운영님의 봇 배포 상태?', bots).ids, [3]);
  assert.deepEqual(resolveAiMentions('@김기획님의 봇 그리고 @도우미 둘 다 같은 봇', bots).ids, [1]);
  // 주인의 앱이 받을 때: 별칭으로 불러도 그 사람의 호출로 읽어 질문만 남겨요
  assert.equal(bodyWithoutAiMentions('@도우미 오늘 일정', bots, 1).trim(), '오늘 일정');
  assert.equal(bodyWithoutAiMentions('@박운영님의 봇 배포', bots, 1), '', '다른 사람의 봇을 부른 글');
  // 낱말이 이어지면 별칭이 아니에요
  assert.deepEqual(resolveAiMentions('@도우미들 안녕', bots).ids, []);
});

test('별칭이 사람 이름과 겹치면: 목록에서 봇을 고른 자리만 봇 호출이고, 직접 친 것은 사람 멘션으로 남겨요', () => {
  const room = [...bots, { userId: 6, name: '도우미', ai: 'none' }];
  const typed = resolveAiMentions('@도우미 확인 부탁해요', room);
  assert.deepEqual(typed.ids, []);
  assert.equal(typed.error, '');
  assert.match(typed.question, /@도우미 확인/);
  const picked = resolveAiMentions('@도우미 확인 부탁해요', room, [{ userId: 1, name: '김기획', start: 0, end: 4 }]);
  assert.deepEqual(picked.ids, [1]);
  assert.equal(picked.question, '확인 부탁해요');
  // 사람 멘션을 찾을 때(주인 번호 없이) 겹치는 별칭은 지우지 않아요
  assert.match(bodyWithoutAiMentions('@도우미 확인', room), /@도우미/);
});

test('남이 부르기를 꺼 둔 봇: 후보에서 빼고 직접 쳐도 막아요(주인은 자기 봇을 불러요), 상태 글은 "호출 받지 않음"', () => {
  assert.deepEqual(aiMentionCandidates(bots, '', 1).map((m) => m.userId), [1, 3]);
  assert.deepEqual(aiMentionCandidates(bots, '', 5).map((m) => m.userId), [1, 3, 5]);
  assert.match(resolveAiMentions('@최서비스님의 봇 질문', bots, [], { meId: 1, dm: false }).error, /최서비스님이 이 채널에서는 다른 사람이 봇을 부르지 못하게 해 두었어요/);
  assert.match(resolveAiMentions('@최서비스님의 봇 질문', bots, [], { meId: 1, dm: true }).error, /최서비스님이 이 다이렉트 메시지에서는 다른 사람이 봇을 부르지 못하게 해 두었어요/);
  assert.match(resolveAiMentions('@최서비스님의 봇 질문', bots, [], { meId: 1 }).error, /최서비스님이 이곳에서는/, '방 종류를 모르면 종류 없는 말');
  assert.deepEqual(resolveAiMentions('@최서비스님의 봇 질문', bots, [], { meId: 5 }).ids, [5]);
  assert.equal(aiMentionStatusLabel(bots[2], 1), '부르기 꺼 둠');
  assert.equal(aiMentionStatusLabel(bots[2], 5), '부를 수 있음');
});

test('주인의 앱이 옛 앱이면(botMention false) 넣는 표기는 옛 "@○○님의 AI"이고, 새 앱이면 별칭·기본 이름이에요', () => {
  const old = { ...bots[0], botMention: false };
  assert.equal(aiMentionCandidates([old], '도우')[0].mentionName, '김기획님의 AI');
  assert.equal(aiMentionCandidates([bots[0]], '도우')[0].mentionName, '도우미');
  assert.equal(aiMentionCandidates([bots[1]], '박')[0].mentionName, '박운영님의 봇');
});


test('목록에서 고른 자리를 먼저 맞춰요: 고른 봇의 표기가 다른 사람의 "○○님의 봇" 앞부분과 겹쳐도 다른 사람으로 연결하지 않음(검토 재현)', () => {
  // 서버·앱은 이제 이런 별칭을 받지 않지만(아래), 이미 있던 값·옛 서버에서도 고른 자리가 앞서야 해요.
  const members = [
    { userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online' },
    { userId: 2, name: '철수', ai: 'claude', aiMentionStatus: 'online' },
    { userId: 3, name: '영희', ai: 'codex', aiMentionStatus: 'online', botAlias: '철수님의 봇 도우미' },
  ];
  const text = '@철수님의 봇 도우미 정리해 줘';
  const picks = [{ userId: 3, name: '철수님의 봇 도우미', start: 0, end: 11 }];
  assert.deepEqual(resolveAiMentions(text, members, picks, { meId: 1 }).ids, [3], '고른 영희의 봇');
  assert.equal(bodyWithoutAiMentions(text, members, null, picks).trim(), '정리해 줘');
  // 고르지 않고 친 표기는 지금처럼 "@철수님의 봇"(철수)으로 읽어요
  assert.deepEqual(resolveAiMentions(text, members, [], { meId: 1 }).ids, [2]);
  // 고른 자리의 글이 바뀌었으면(고른 표기와 다르면) 그 선택은 쓰지 않아요
  assert.deepEqual(resolveAiMentions('@철수님의 봇 도움 정리', members, picks, { meId: 1 }).ids, [2]);
});

test('별칭 검사: "님의 봇"·"님의 AI"는 어디에 있어도 거절(서버 botAliasFree 와 같은 규칙)', async () => {
  const { aliasProblem } = await import('../core/botName.mjs');
  for (const a of ['철수님의 봇 도우미', '도우미 철수님의봇', '철수 님의 AI 2']) assert.match(aliasProblem(a), /님의 봇/, a);
  assert.equal(aliasProblem('도우미'), '');
});

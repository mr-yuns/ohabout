// 신고한 사람이 처리 전에 탈퇴해도 신고는 남아요(D-50): 신고한 사람의 번호와 이름만 빼고, 처리하면 다른 신고처럼 보관 기간 뒤에 지워요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { eraseAccountData, openDb } from '../src/db.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const ADMIN = '/api/admin/reports';
const DAY = 86400_000;

async function fixture(t) {
  let clock = Date.now();
  const server = createRoomServer({ rateLimit: false, clock: () => clock, reportKeepDays: 3, backupDir: '' });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, { method, headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw);
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  let root = null;
  let boss = null;
  async function join_(name, label) {
    const { user } = ok(await app('POST', '/api/signup', { email: `${name}@example.com`, name: label, password: 'left-report-fixture' }));
    if (root && !boss) ok(await app('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, root.token));
    else if (root) ok(await raw('PATCH', `/api/org/users/${user.id}`, { status: 'active', spaceKeys: [] }, boss.token));
    const who = { id: user.id, token: ok(await app('POST', '/api/login', { email: `${name}@example.com`, password: 'left-report-fixture' })).token };
    if (root && !boss) boss = who;
    return who;
  }
  root = await join_('operator', '운영이');
  const target = await join_('target', '상대방');
  const reporter = await join_('reporter', '알린이');
  const report = async (from, to, over = {}) => ok(await raw('POST', '/api/reports', { clientId: randomUUID(), kind: 'user', targetUserId: to.id, reason: 'harassment', note: '설명 글', consent: true, consentVersion: 1, ...over }, from.token)).report.id;
  const list = async (query = '') => ok(await raw('GET', `${ADMIN}${query}`, undefined, root.token));
  const patch = async (id, body) => ok(await raw('PATCH', `${ADMIN}/${id}`, body, root.token));
  const channel = async (from, body) => {
    const { room } = ok(await app('POST', '/api/rooms', { title: '시험 채널', kind: 'discussion', invite: [{ userId: reporter.id }] }, from.token));
    const message = ok(await app('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body }, from.token)).messages[0];
    return { kind: 'message', roomId: room.id, messageId: message.id, bodyRev: message.bodyRev };
  };
  return { server, raw, app, ok, root, target, reporter, report, list, patch, channel, setUser: (who, body) => raw('POST', `/api/admin/users/${who.id}`, body, root.token), wait: (ms) => { clock += ms; }, sweep: () => server.purge(true) };
}
const row = (f, id) => ({ ...f.server.db.prepare('SELECT * FROM moderation_reports WHERE id = ?').get(id) });

test('처리 전 신고는 신고한 사람의 번호와 이름만 빼고 남아요: 상대·까닭·발췌·상태·늦은 신고 수는 그대로', async (t) => {
  const f = await fixture(t);
  const place = await f.channel(f.target, '원문');
  const fresh = await f.report(f.reporter, f.target, { ...place, excerpt: '거슬리는 말' });
  const reviewing = await f.report(f.reporter, f.target, { reason: 'spam', note: '두 번째' });
  await f.patch(reviewing, { status: 'reviewing', version: 1, resolutionNote: '확인하는 중' });
  const mine = await f.report(f.target, f.reporter, { note: '맞신고' });
  f.wait(DAY + 1);
  const before = new Map((await f.list()).items.map((x) => [x.id, x]));
  assert.equal(f.server.eraseAccount(f.reporter.id), true);

  const page = await f.list();
  assert.deepEqual(page.items.map((x) => x.id), [mine, reviewing, fresh]);
  assert.equal(page.overdue, 2, '아직 접수인 두 건');
  for (const id of [fresh, reviewing]) {
    const { reporterId, reporterName, reporterDeleted, ...rest } = page.items.find((x) => x.id === id);
    const { reporterId: _i, reporterName: _n, reporterDeleted: was, ...old } = before.get(id);
    assert.deepEqual([was, reporterDeleted], [false, true]);
    assert.deepEqual([reporterId, reporterName], ['', ''], '옛 앱은 "사용자 {번호}"를 그려서 null 이 아닌 빈 글로');
    assert.deepEqual(rest, old, '나머지는 하나도 바뀌지 않음(번호·상태·관리자 메모·판)');
    assert.equal(row(f, id).reporter_id, null, 'DB 에서도 연결이 없음');
  }
  const other = page.items[0];
  assert.deepEqual([other.targetDeleted, other.targetUserId, other.note, other.reporterName, other.reporterDeleted], [true, null, '', '상대방', false], '신고된 사람이 탈퇴한 신고는 예전 그대로');

  // 처리하면 다른 신고처럼 보관 기간 뒤에 지워져요
  const done = (await f.patch(fresh, { status: 'resolved', version: 1, resolutionNote: '조치함' })).report;
  assert.deepEqual([done.status, done.reporterDeleted, done.resolutionNote, done.reviewerName], ['resolved', true, '조치함', '운영이']);
  assert.ok(done.expiresAt);
  f.wait(3 * DAY + 1);
  f.sweep();
  assert.deepEqual((await f.list()).items.map((x) => x.id), [mine, reviewing]);
});

test('두 사람이 모두 탈퇴하면 누가 먼저든 처리할 것이 없는 신고라 지워요', async (t) => {
  const f = await fixture(t);
  const third = await f.report(f.target, f.root);
  await f.report(f.reporter, f.target);
  await f.report(f.target, f.reporter);
  f.server.eraseAccount(f.reporter.id);
  assert.equal((await f.list()).items.length, 3);
  f.server.eraseAccount(f.target.id);
  assert.deepEqual((await f.list()).items.map((x) => x.id), [third]);
});

test('이미 처리한 신고는 지금처럼 신고한 사람이 탈퇴할 때 지워요', async (t) => {
  const f = await fixture(t);
  const [a, b, open] = [await f.report(f.reporter, f.target), await f.report(f.reporter, f.target, { reason: 'spam' }), await f.report(f.reporter, f.target, { reason: 'other' })];
  await f.patch(a, { status: 'resolved', version: 1 });
  await f.patch(b, { status: 'dismissed', version: 1 });
  assert.equal(f.server.eraseAccount(f.reporter.id), true);
  assert.deepEqual((await f.list()).items.map((x) => x.id), [open]);
});

test('신고한 사람과 둘뿐인 다이렉트 메시지의 번호는 함께 빼요(상대 번호로 누구인지 이어져요)', async (t) => {
  const f = await fixture(t);
  const { room } = f.ok(await f.app('POST', '/api/dm', { userId: f.target.id }, f.reporter.token));
  const message = f.ok(await f.app('POST', `/api/rooms/${room.id}/messages`, { kind: 'chat', body: '원문' }, f.target.token)).messages[0];
  const id = await f.report(f.reporter, f.target, { kind: 'message', roomId: room.id, messageId: message.id, bodyRev: message.bodyRev, excerpt: '발췌 글' });
  f.server.eraseAccount(f.reporter.id);
  const [item] = (await f.list()).items;
  assert.deepEqual([item.id, item.kind, item.excerpt, item.targetUserId], [id, 'message', '발췌 글', f.target.id]);
  assert.deepEqual([item.roomId, item.messageId, item.bodyRev], [null, null, null]);
});

test('신고된 메시지의 발췌는 증거라 고치지 않고, 설명과 처리 메모에서만 신고한 사람의 이름과 메일을 빼요', async (t) => {
  const f = await fixture(t);
  const place = await f.channel(f.target, '원문');
  const text = '알린이가 먼저 그랬어요. 연락은 Reporter@example.com 으로';
  const id = await f.report(f.reporter, f.target, { ...place, excerpt: text, note: text });
  await f.patch(id, { status: 'reviewing', version: 1, resolutionNote: '알린이님께 확인' });
  f.server.eraseAccount(f.reporter.id);
  const [item] = (await f.list()).items;
  assert.deepEqual([item.excerpt, item.note, item.resolutionNote], [text, '삭제된 계정이 먼저 그랬어요. 연락은 삭제된 계정 으로', '삭제된 계정께 확인']);
});

test('앱 관리자가 한 사람뿐일 때 본인에 대한 신고: 신고한 사람이 탈퇴해도 화면에 오는 것이 하나도 바뀌지 않고, 설명은 처음부터 싣지 않아요(D-36)', async (t) => {
  const f = await fixture(t);
  const said = '알린이 님은 일을 왜 이렇게 해요?';
  const place = await f.channel(f.root, said);
  const ids = [
    await f.report(f.reporter, f.root, { ...place, excerpt: said, note: '회의 때마다 그래요' }), // 발췌에 이름
    await f.report(f.reporter, f.root, { ...place, excerpt: '거슬리는 말', note: '저 알린이인데 reporter@example.com 으로 답 주세요' }), // 설명에 이름
    await f.report(f.reporter, f.root), // 내가 남긴 메모에 이름
  ];
  await f.patch(ids[2], { status: 'reviewing', version: 1, resolutionNote: '알린이가 한 것 같다' });
  const seen = async () => (await f.list()).items.filter((x) => ids.includes(x.id));
  const before = await seen();
  assert.deepEqual(before.map((x) => [x.note, x.excerpt, x.resolutionNote]), [['', '', '알린이가 한 것 같다'], ['', '거슬리는 말', ''], ['', said, '']]);
  f.server.eraseAccount(f.reporter.id);
  assert.deepEqual(await seen(), before);
  // 다른 앱 관리자가 생기면 그 사람은 설명까지 봐요(신고한 사람의 이름은 빠짐)
  assert.equal((await f.setUser(f.target, { isAdmin: true })).status, 200);
  const other = (await f.raw('GET', ADMIN, undefined, f.target.token)).items.find((x) => x.id === ids[1]);
  assert.deepEqual([other.reporterDeleted, other.note], [true, '저 삭제된 계정인데 삭제된 계정 으로 답 주세요']);
});

// 이름을 알아보는 경계. 규칙(db.js 의 nameCleaner)을 고칠 때는 두 쪽을 함께 봐요: 이름이 남지 않아야 하는 글(MINE)과 낱말로 남아야 하는 글(WORDS).
// 둘을 가를 수 없는 글은 이름이 남지 않는 쪽이고(EXACT 의 '가를 수 없는 글'), 한 글자 이름은 멘션일 때만 빼요.
test('설명에서 이름 빼기: 이름이 남지 않아야 하는 글과 낱말로 남아야 하는 글', () => {
  const X = '삭제된 계정';
  // 1. 자기 이름(○)을 적은 글: 이름이 흔한 낱말이어도, 거의 사람 이름인 낱말이어도, 그냥 이름이어도 같아요
  const NAMES = ['지연', '이수', '수정', '하나', '사랑', '지수', '은혜', '민수'];
  const MINE = [
    '저는 ○입니다', '저는 ○ 입니다. 욕을 들었어요', '저는 ○ 이라고 합니다', '저는 ○ 라고 해요', '저 ○인데요', '저 ○ 인데 도와주세요', '저는 ○에요', '저는 ○ 이예요', '저는 ○이라 합니다', '저는 ○이구요', '저는 ○임', '안녕하세요 디자인팀 ○ 예요', '안녕하세요, 재무과의 ○ 이에요',
    '○ 한테 욕했어요', '○ 에게만 답을 안 해요', '○한테만 그래요', '○에게도 욕했어요', '○ 이라는 이름으로 장난을 쳐요', '신고자는 ○ 입니다', '@○ 봐요',
    '○', '- ○', '신고합니다. ○', '그만해 주세요 ○.\n확인해 주세요', '자꾸 그래요 - ○', '빨리 봐 주세요 (○)', '○ 010-1234-5678', '도와주세요 ○ 02 123 4567', '○ 신고합니다', '저 ○ 신고할 게 있어요',
    '기획팀 ○', '개발부 ○', '신고합니다. 인사과 ○', '도와주세요 (영업1부 ○).', '(기획팀) ○', '[경영지원실] ○', '기획팀/○', '기획팀 - ○', '인사과, ○', '기획팀(○)', '재무과 과장 ○',
    '○(인사과)', '○ (개발본부)', '○/기획팀', '○, 기획팀', '○ | 고객센터', '○(기획팀) 신고합니다', '감사합니다. ○(재무과 대리)', '○(총무과)입니다', '저는 ○(기획팀)이고 욕을 들었어요', '저 ○(총무과)인데요',
    '기획팀 ○ 사원입니다', '영업부 ○ 과장이 욕을 들었어요', '안녕하세요 ○ 대리입니다', '저는 ○ 대리예요',
    '신고자 ○', '신고자: ○', '신고인: 총무과 ○', '작성: ○', '보고자: ○', '제보자 ○', '신고자 이름: ○, 개발팀', '이름: ○\n부서: 총무과', '이름 : ○', '이름 ○', '이름은 ○, 부서는 총무과',
    '이름은 ○이고 마케팅팀이에요', '제 이름은 ○', '제 이름은 ○이며', '제 이름은 ○ 맞아요', '제 이름 ○', '본인 이름: ○', '제 이름이 ○ 인데 놀려요', '저는 ○, 개발팀이에요', '저는 ○이고 재무과에서 일해요',
    '개발팀 ○ 드림', '○(총무과) 드림', '○ 올림', '작성자: ○ 드림', '기획팀 ○ 배상', '○ 배상\n감사합니다',
  ];
  // 2. 이름과 같은 말을 낱말로 쓴 글: 하나도 바뀌지 않아요
  const WORDS = {
    이수: ['필수 과목 이수 뒤에 / 이수역 / 이수증을', '- 이수 뒤에 말해요\n과목 - 이수 전\n과정: 이수\n필수 이수\n1. 이수', '이름: 이수 여부를 알려 주지 않아요\n신고자 이수 여부', '학점이 필요 이수', '저는 이수 전이에요',
      '과목(이수) 뒤에, 과목 (이수 포함)', '이수(필수) 과목 / 이수(2번) / 이수(전부)', '이수 배상 문제\n욕한 건 기획팀 이수\n기획팀 이수 뒤에', '교육 이수(인사팀) 확인을 못 받았어요', '방 이름은 이수이고, 필요한 것은 이수이고', '강의 이름: 이수'],
    하나: ['사칭한 은행 이름은 하나이고 계좌를 물어봤어요', '통장 이름: 하나', '방에서 욕한 사람은 셋이에요. 그중 개발팀 하나', '사진 하나, 글 하나 붙여요', '총무과 하나 때문에 혼났어요', '부탁 하나 드려도 될까요', '직원들과 하나 골랐어요'],
    우리: ['우리(개발팀)한테만 욕을 해요', '자꾸 우리(영업팀)를 무시해요', '우리 (기획팀) 회의방에서 있었던 일이에요', '우리 팀장이 욕을 했어요', '우리 팀장입니다', '동료들과 우리 팀장이 같이 있었어요', '우리 신고해요'],
    지원: ['기술 지원(인프라팀) 요청을 비꼬아요', '자금 지원(재무과) 이야기를 퍼뜨려요', '채용 지원 글을 비웃어요', '채널 이름은 지원이고 여섯 명이에요'],
    수정: ['메시지 수정 뒤에 욕을 넣었어요. 수정 전 글을 봐 주세요', '문구 수정(디자인팀) 요청에 욕을 했어요', '제목 수정 - 두 번째\n수정: 어제가 아니라 그제예요\n일부 수정', '제 이름 수정 좀 해 주세요'],
    지연: ['답장 지연 이유를 캐물어요\n결과 지연', '일정 지연(개발팀) 때문에 욕을 해요', '결재 지연(재무과) 탓을 해요',
      '지연 욕하지 말라고 해 주세요 / "지연 바보"라고 썼어요 / 지연 얼굴을 놀려요'], // 남는 한계: 조사 없이 말 가운데에 온 이름은 낱말과 가를 수 없어요
    연수: ['신입 연수(인사팀) 때 있었던 일이에요', '연수 담당 과장이 욕해요'],
    미래: ['부서 이름은 미래이고 위치는 3층이에요'],
    사랑: ['큰 사랑 드림 / 변함없는 사랑 드림 / 사랑 노래', '쪽지 끝에 늘 (사랑) 이라고 적어요'],
    모두: ['총무과와 영업부 모두 봤어요'],
    나라: ['우리 나라 이야기, 다른 나라 올림픽, 나라 밖에서\n다른 나라'],
    하늘: ['하늘색 옷, 하늘 아래'],
  };
  // 3. 바뀐 글까지 정한 것: 이름 뒤 조사의 받침 맞춤, 다른 말에 이어진 이름, 낱말과 가를 수 없는 글, 두 글자가 아닌 이름
  const EXACT = [
    ['김민수', [
      ['김민수가 / 김민수는 / 김민수랑 / 김민수팀장이', `${X}이 / ${X}은 / ${X}이랑 / ${X}팀장이`],
      ['김민수 님에게 / 김민수님이 / @김민수 봐요', `${X}에게 / ${X}이 / @${X} 봐요`],
      ['상대 최김민수, 민수야, 김 민수', '상대 최김민수, 민수야, 김 민수'], // 앞이 이어진 낱말, 이름의 일부, 띄어 쓴 것은 그대로
    ]],
    ['민수', [
      ['민수가 / 민수는 / 민수를 / 민수야 / 민수한테 / 민수에게서 / 민수의', `${X}이 / ${X}은 / ${X}을 / ${X}야 / ${X}한테 / ${X}에게서 / ${X}의`],
      ['민수이한테 욕했어요 / 민수이에게도 / 민수이에게서', `${X}한테 욕했어요 / ${X}에게도 / ${X}에게서`], // '지훈이한테'처럼 부르는 '이'
      ['민수와는 / 민수랑도 / 민수가요 / 민수에게는 / 민수까지도 / 민수뿐 / 민수입니까', `${X}과는 / ${X}이랑도 / ${X}이요 / ${X}에게는 / ${X}까지도 / ${X}뿐 / ${X}입니까`], // 조사가 겹친 것
      ['민수 씨 / 민수씨가 / 민수 님 / 민수님이요 / @민수 / 저 민수인데요 / 민수라고 불러요', `${X} 씨 / ${X}씨가 / ${X} / ${X}이요 / @${X} / 저 ${X}인데요 / ${X}라고 불러요`],
      ['민수 때문에 / 민수, / 박민수가 / 민수네 / @민수진 / 민수팀장이', `${X} 때문에 / ${X}, / 박민수가 / ${X}네 / @민수진 / ${X}팀장이`],
    ]],
    ['지연', [['지연이한테 욕했어요, 지연이에게서 들었어요, 지연이께서는 답이 없어요', `${X}한테 욕했어요, ${X}에게서 들었어요, ${X}께서는 답이 없어요`]]],
    // 흔한 낱말이 아닌 두 글자 이름은 따로 선 자리면 어디서나
    ['김훈', [
      ['자꾸 그래요\n김훈 올림.\n(010-1234)', `자꾸 그래요\n${X} 올림.\n(010-1234)`],
      ['- 김훈 선수 이야기, 김훈 때문에, 김훈처럼, 김훈이고, 김훈드림', `- ${X} 선수 이야기, ${X} 때문에, ${X}처럼, ${X}이고, ${X}드림`],
      ['최김훈 드림, 김훈희, 김훈련, 김 훈', '최김훈 드림, 김훈희, 김훈련, 김 훈'], // 이어진 다른 낱말, 띄어 쓴 것은 그대로
    ]],
    // 낱말이라도 거의 사람 이름인 것
    ['지혜', [['지혜 때문에, 지혜로운 말, 개발팀 지혜', `${X} 때문에, 지혜로운 말, 개발팀 ${X}`]]],
    ['지수', [['지수 때문에, "지수 바보"라고, 최지수', `${X} 때문에, "${X} 바보"라고, 최지수`]]],
    ['민주', [['민주 노총을 비하했어요 / 민주 님이 / 민주당', `${X} 노총을 비하했어요 / ${X}이 / 민주당`]]],
    // 가를 수 없는 글: 낱말로 쓴 말이어도 이름이 남지 않는 쪽
    ['이수', [['과목 이수가 먼저예요. 과목 - 이수', `과목 ${X}이 먼저예요. 과목 - ${X}`]]],
    ['하늘', [['하늘 봐요, @하늘 봐요, 하늘님이요, 하늘이가', `하늘 봐요, @${X} 봐요, ${X}이요, ${X}이`]]],
    ['지원', [['욕을 해요 (지원)\n지원(인프라팀) 요청을 비꼬아요', `욕을 해요 (${X})\n${X}(인프라팀) 요청을 비꼬아요`]]],
    ['승리', [['우리팀 승리', `우리팀 ${X}`]]],
    // 두 글자가 아닌 이름
    ['나', [['나는 / 너와 나 / 나 님 / @나 봐요 / @나라', `나는 / 너와 나 / 나 님 / @${X} 봐요 / @나라`]]],
    ['김민수 (개발팀)', [['김민수 (개발팀) 님 / 김민수 님 / 김민수가 / 개발팀 / 김민수(인사팀)', `${X} / ${X} / ${X}이 / 개발팀 / ${X}(인사팀)`]]],
    ['이수(인사팀)', [['과목 이수 뒤에 / 이수(인사팀)가 / 이수 님이', `과목 이수 뒤에 / ${X}이 / ${X}이`]]],
    ['Kim Minsu', [
      ['Kim Minsu is rude / kim minsu / KIM MINSU\'s / Minsu / Kim Minsung', "Deleted account is rude / Deleted account / Deleted account's / Minsu / Kim Minsung"], // 한글이 없는 글은 영어로
      ['Kim Minsu가 그랬어요 / kim minsu는', `${X}이 그랬어요 / ${X}은`],
      ['- Kim Minsu', '- Deleted account'],
    ]],
    ['Will', [
      ['I will / Willing / WILL / @Will / Will said', 'I will / Willing / WILL / @Deleted account / Deleted account said'],
      ['Will이 그랬어요', `${X}이 그랬어요`],
    ]],
    ['Ann.*', [['Annual, (Ann.*) and Ann.*x', 'Annual, (Deleted account) and Ann.*x']]],
    ['A', [['Plan A, A said, @A', 'Plan A, A said, @Deleted account']]],
    ['팀1', [['팀1 / 팀10 / 팀1명 / 팀1.', `${X} / 팀10 / 팀1명 / ${X}.`]]],
    ['민수👍', [['민수👍가 / 민수👍', `${X}이 / ${X}`]]],
  ];
  const table = [
    ...NAMES.map((name) => [name, MINE.map((form) => [form.replaceAll('○', name), form.replaceAll('○', X)])]),
    ...Object.entries(WORDS).map(([name, notes]) => [name, notes.map((note) => [note, note])]),
    ...EXACT,
  ];
  const db = openDb(':memory:');
  const add = (id, name) => db.prepare(`INSERT INTO users (id, email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at)
    VALUES (?, ?, ?, '', '', 0, '', '', '', '', 'active', 0, '2026-01-01')`).run(id, `u${id}@example.com`, name);
  add(1, '상대방');
  let n = 0;
  const want = [];
  for (const [i, [name, rows]] of table.entries()) {
    add(i + 2, name);
    for (const [note, clean] of rows) {
      db.prepare(`INSERT INTO moderation_reports (id, client_id, reporter_id, target_user_id, kind, reason, excerpt, note, consent_version, created_at, updated_at)
        VALUES (?, ?, ?, 1, 'user', 'spam', '', ?, 1, '2026-01-01', '2026-01-01')`).run(++n, `c${n}`, i + 2, note);
      want.push([name, clean]);
    }
    eraseAccountData(db, i + 2, '2026-12-24T00:00:00Z', 'fixture-proof-key');
  }
  assert.deepEqual(db.prepare('SELECT note FROM moderation_reports ORDER BY id').all().map((x, i) => [want[i][0], x.note]), want);
  db.close();
});

test('앱 관리자 본인에 대한 신고: 신고한 사람이 탈퇴했다는 것도 본인에게는 알리지 않아요(D-36)', async (t) => {
  const f = await fixture(t);
  const own = await f.report(f.reporter, f.root);
  const before = (await f.list()).items[0];
  f.server.eraseAccount(f.reporter.id);
  assert.deepEqual((await f.list()).items, [before], '남아 있고, 본인에게 보이는 것은 앞뒤가 똑같음');
  assert.notEqual(before.reporterDeleted, true);
  await f.setUser(f.target, { isAdmin: true });
  const token = f.ok(await f.app('POST', '/api/login', { email: 'target@example.com', password: 'left-report-fixture' })).token;
  const [seen] = f.ok(await f.raw('GET', ADMIN, undefined, token)).items;
  assert.deepEqual([seen.id, seen.reporterDeleted, seen.reporterName], [own, true, ''], '다른 앱 관리자는 처리할 수 있음');
  assert.deepEqual((await f.list()).items, []);
});

test('운영 DB(신고한 사람 칸을 비울 수 없던 모양)를 옮겨요: 줄·번호 매기기·찾아보기는 그대로이고, 다시 켜도 한 번만', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'left-reports-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a.db');
  let db = openDb(file);
  const shape = () => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE tbl_name = 'moderation_reports' AND sql IS NOT NULL ORDER BY name").all().map((x) => ({ ...x }));
  const fresh = shape();
  const indexes = fresh.filter((x) => x.type === 'index');
  assert.equal(indexes.length, 4);
  for (const id of [1, 2]) db.prepare(`INSERT INTO users (id, email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at)
    VALUES (?, ?, ?, '', '', 0, '', '', '', '', 'active', 0, '2026-01-01')`).run(id, `u${id}@example.com`, `사람${id}`);
  // 1.0.97 의 표 그대로
  db.exec(`DROP TABLE moderation_reports; CREATE TABLE moderation_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT NOT NULL, reporter_id INTEGER NOT NULL REFERENCES users(id), target_user_id INTEGER REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('message', 'user')), room_id INTEGER, message_id INTEGER, body_rev INTEGER, reason TEXT NOT NULL, excerpt TEXT NOT NULL, note TEXT NOT NULL,
    consent_version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', version INTEGER NOT NULL DEFAULT 1, resolution_note TEXT NOT NULL DEFAULT '', resolved_by INTEGER REFERENCES users(id),
    closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (reporter_id, client_id));
    CREATE INDEX moderation_reports_reporter ON moderation_reports(reporter_id, id DESC); CREATE INDEX moderation_reports_target ON moderation_reports(target_user_id);
    CREATE INDEX moderation_reports_closed ON moderation_reports(closed_at) WHERE closed_at IS NOT NULL; CREATE INDEX moderation_reports_new ON moderation_reports(created_at) WHERE status = 'new'`);
  const put = (id, status) => db.prepare(`INSERT INTO moderation_reports (id, client_id, reporter_id, target_user_id, kind, room_id, message_id, body_rev, reason, excerpt, note, consent_version, status, version, resolution_note, resolved_by, closed_at, created_at, updated_at)
    VALUES (?, ?, 2, 1, 'message', 7, 8, 9, 'spam', '발췌', '설명', 1, ?, 4, '메모', NULL, ?, '2026-01-01', '2026-01-02')`).run(id, `c${id}`, status, status === 'resolved' ? '2026-01-02' : null);
  put(1, 'new'); put(2, 'resolved'); put(40, 'new');
  db.exec('DELETE FROM moderation_reports WHERE id = 40'); // 지운 번호를 다시 쓰면 안 돼요
  const all = () => db.prepare('SELECT * FROM moderation_reports ORDER BY id').all().map((x) => ({ ...x }));
  const before = all();
  db.close();
  for (let i = 0; i < 2; i += 1) {
    db = openDb(file);
    assert.deepEqual(all(), before.map((x) => ({ ...x, own_status: null, own_note: '' })));
    assert.deepEqual(shape().filter((x) => x.type === 'index'), indexes);
    assert.equal(db.prepare("SELECT \"notnull\" AS n FROM pragma_table_info('moderation_reports') WHERE name = 'reporter_id'").get().n, 0);
    assert.equal(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'moderation_reports'").get().seq, 40);
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'moderation_reports_next%'").all(), []);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
  }
  db = openDb(file);
  eraseAccountData(db, 2, '2026-12-24T00:00:00Z', 'fixture-proof-key');
  assert.deepEqual(all().map((x) => [x.id, x.reporter_id, x.version]), [[1, null, 4]]);
  db.close();
});

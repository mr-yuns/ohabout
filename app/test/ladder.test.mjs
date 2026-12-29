// 사다리 게임(#12): 모양 확인, 무작위 사다리, 길 따라가기, 잠그기·풀기(평문이 나가지 않음), 만들기 창 기본값, 화면 연결
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { ladderOutcome, ladderProblem, ladderText, makeRungs, resultSummary, shuffled, tracePath, LADDER_MAX } from '../core/ladder.mjs';
import { ladderCount, ladderDefaults, ladderOwn, ladderPeople, ladderRequest, ladderRows, ladderStart, ladderWins, secureRandom } from '../src/lib/ladder.js';

function vaultWith(roomId, userId = 1) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}
// 정해진 순서로 도는 난수(시험용)
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
const base = { players: ['가', '나', '다'], results: ['당첨', '꽝', '꽝'] };

test('길 따라가기: 가로줄을 만나면 옆 세로줄로 건너고, 한 사람에 한 결과', () => {
  const ladder = { ...base, rows: 3, rungs: [[0, 0], [1, 1], [2, 0]] };
  assert.deepEqual(tracePath(ladder, 0), { end: 2, points: [[0, 0], [0, 1], [1, 1], [1, 2], [2, 2], [2, 4]] });
  assert.deepEqual(ladderOutcome(ladder), [2, 1, 0]);
  assert.deepEqual(ladderOutcome({ ...base, rows: 3, rungs: [] }), [0, 1, 2]);
});

test('무작위 사다리: 모양이 늘 올바르고, 모든 칸에 가로줄이 있으며, 결과가 한 사람에 하나씩', () => {
  for (let n = 2; n <= LADDER_MAX; n++) {
    for (let k = 0; k < 40; k++) {
      const { rows, rungs } = makeRungs(n, secureRandom);
      const ladder = { players: Array.from({ length: n }, (_, i) => `p${i}`), results: Array.from({ length: n }, (_, i) => `r${i}`), rows, rungs };
      assert.equal(ladderProblem(ladder), null);
      for (let c = 0; c < n - 1; c++) assert.ok(rungs.some(([, col]) => col === c), `칸 ${c} 에 가로줄이 없음`);
      assert.deepEqual([...ladderOutcome(ladder)].sort((a, b) => a - b), [...Array(n).keys()]);
    }
  }
  // 난수가 늘 0.99 여도(더 놓지 않으려 해도) 칸마다 하나는 놓음. 0 이어도 이웃한 자리에는 놓지 않음
  assert.equal(makeRungs(4, seq(0.99)).rungs.length, 3);
  for (const r of [0, 0.99]) assert.equal(ladderProblem({ players: ['a', 'b', 'c', 'd'], results: ['1', '2', '3', '4'], ...makeRungs(4, seq(r)) }), null);
});

test('모양 확인', () => {
  const ok = { ...base, rows: 3, rungs: [[0, 0]] };
  assert.equal(ladderProblem(ok), null);
  assert.match(ladderProblem({ ...ok, players: ['가'], results: ['당첨'] }), /2명 이상/);
  assert.match(ladderProblem({ ...ok, players: ['가', ''] , results: ['a', 'b'] }), /빈칸 없이/);
  assert.match(ladderProblem({ ...ok, results: ['당첨', '꽝'] }), /참가자 수만큼/);
  assert.match(ladderProblem({ ...ok, players: ['가', '가', '다'] }), /같은 이름/);
  assert.match(ladderProblem({ ...ok, results: ['a'.repeat(31), 'b', 'c'] }), /30자/);
  for (const rungs of [[[0, 0], [0, 1]], [[0, 2]], [[3, 0]], [[0, 0], [0, 0]], [['0', 0]], [[0]]]) assert.ok(ladderProblem({ ...ok, rungs }), JSON.stringify(rungs));
  assert.ok(ladderProblem({ ...ok, rows: 2 }));
  assert.equal(ladderProblem(base, { needRungs: false }), null);
  assert.equal(ladderText({ ...ok, title: '커피' }), '🪜 사다리 게임: 커피\n참가: 가, 나, 다\n결과: 당첨 · 꽝 2개\n(새 Mac 앱에서 사다리를 탈 수 있어요)');
  // 새로 만드는 사다리는 결과가 모두 같으면 안 됨(아무도 걸리지 않음). 이미 올라온 옛 사다리는 그대로 엶
  const allSame = { ...ok, results: ['꽝', '꽝', '꽝'] };
  assert.match(ladderProblem(allSame, { fresh: true }), /다른 결과를 하나 이상/);
  assert.match(ladderProblem({ ...base, results: ['꽝', '꽝', '꽝'] }, { needRungs: false, fresh: true }), /다른 결과를 하나 이상/);
  assert.equal(ladderProblem(allSame), null);
});

test('결과 섞기와 요약: 섞어도 같은 결과 묶음, 고르게 섞임, 요약은 순서를 드러내지 않음', () => {
  const list = ['당첨', '꽝', '꽝', '꽝'];
  const first = new Map();
  for (let k = 0; k < 4000; k++) {
    const out = shuffled(list, secureRandom);
    assert.deepEqual([...out].sort(), [...list].sort());
    const at = out.indexOf('당첨');
    first.set(at, (first.get(at) || 0) + 1);
  }
  // "당첨"이 네 자리에 고르게(각 1000번 안팎) 놓임
  for (let i = 0; i < 4; i++) assert.ok(first.get(i) > 800 && first.get(i) < 1200, JSON.stringify([...first]));
  assert.deepEqual(list, ['당첨', '꽝', '꽝', '꽝']); // 원래 목록은 그대로
  assert.equal(resultSummary(['꽝', '당첨', '꽝']), '꽝 2개 · 당첨');
  assert.equal(resultSummary(['커피', '간식']), '커피 · 간식');
});

test('잠그기·풀기: 참가자·결과·사다리는 잠긴 덩어리에만, 풀면 meta.ladder, 고칠 수 없음', async () => {
  const vault = vaultWith(7);
  let stored;
  const content = new Content({ vault, api: async (method, path) => (path.includes('/messages/') ? { message: stored } : { members: [] }) });
  const ladder = { title: ' 가나다상사 커피 ', players: ['정다인', '최민준'], results: ['당첨', '꽝'], rows: 4, rungs: [[2, 0], [0, 0]] };
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', ladder });
  const wire = JSON.stringify(sent);
  assert.ok(!/가나다상사|정다인|당첨|ladder|rungs/.test(wire), wire);
  assert.equal(sent.meta, undefined);
  stored = { id: 40, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, meta: {} };
  const opened = content.openMessage(stored);
  assert.deepEqual(opened.meta.ladder, { title: '가나다상사 커피', players: ['정다인', '최민준'], results: ['당첨', '꽝'], rows: 4, rungs: [[0, 0], [2, 0]] });
  assert.equal(opened.body, '🪜 사다리 게임: 가나다상사 커피\n참가: 정다인, 최민준\n결과: 당첨 · 꽝\n(새 Mac 앱에서 사다리를 탈 수 있어요)');
  // 채널에서 부른 AI 가 올린 사다리(AI 글)도 받는 쪽에서 카드로 열림
  const byAi = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', asAi: true, body: '', ladder });
  assert.deepEqual(content.openMessage({ id: 42, roomId: 7, kind: 'chat', authorId: 1, authorIsAi: true, keyVersion: 1, body: byAi.body, meta: {} }).meta.ladder.players, ['정다인', '최민준']);
  // 서버가 평문 meta 에 넣은 ladder 는 쓰지 않음
  const plain = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '보통 글' });
  assert.equal(content.openMessage({ id: 41, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: plain.body, meta: { ladder: ladder } }).meta.ladder, undefined);
  // 고치기는 앱이 막음
  await assert.rejects(content.seal('PATCH', '/api/rooms/7/messages/40', { body: '바꿈' }), (e) => e.code === 'not_editable');
});

test('잠그기: 사다리는 방 본문에 올리는 일반 글만(채널에서 부른 AI 글도 됨), 모양이 틀리면 보내지 않음', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [] }) });
  const code = (b) => content.seal('POST', '/api/rooms/7/messages', b).then(() => 'ok', (e) => e.code);
  const ladder = { ...base, rows: 3, rungs: [[0, 0]] };
  assert.equal(await code({ kind: 'chat', body: '', ladder }), 'ok');
  assert.equal(await code({ kind: 'question', body: 'x', targetUserId: 2, ladder }), 'bad_ladder');
  assert.equal(await code({ kind: 'chat', body: '', ladder, threadId: 3 }), 'bad_ladder');
  assert.equal(await code({ kind: 'chat', body: '', ladder, asAi: true }), 'ok'); // 부름받은 AI 가 요청대로 올리는 사다리
  assert.equal(await code({ kind: 'chat', body: '', ladder, asAi: true, threadId: 3 }), 'bad_ladder');
  assert.equal(await code({ kind: 'chat', body: '', ladder: { ...ladder, rungs: [[0, 0], [0, 1]] } }), 'bad_ladder');
  assert.equal(await code({ kind: 'chat', body: '', ladder: { ...ladder, results: ['꽝', '꽝', '꽝'] } }), 'bad_ladder'); // 모두 꽝이면 올리지 않음
  assert.equal(await code({ kind: 'chat', body: '', ladder, poll: { question: 'q', options: ['a', 'b'] } }), 'bad_ladder');
});

test('만들기 창 기본값: 나를 맨 앞에, 구성원 이름을 차례로(사용 중지·중복 제외, 최대 10명), 첫 결과만 당첨', () => {
  const me = { id: 1, name: '정다인' };
  const members = [{ userId: 1, name: '정다인' }, { userId: 2, name: '최민준' }, { userId: 3, name: '김하늘', disabled: true }, { userId: 4, name: '최민준' }];
  assert.deepEqual(ladderDefaults(members, me), [{ player: '정다인', result: '당첨' }, { player: '최민준', result: '꽝' }]);
  assert.deepEqual(ladderDefaults([], me), [{ player: '정다인', result: '당첨' }, { player: '', result: '꽝' }]);
  assert.equal(ladderDefaults(Array.from({ length: 15 }, (_, i) => ({ userId: i + 2, name: `p${i}` })), me).length, 10);
  for (let i = 0; i < 100; i++) { const r = secureRandom(); assert.ok(r >= 0 && r < 1); }
});

test('화면 연결: 입력칸의 사다리 단추, 글은 사다리 카드로 그리고 고칠 수 없음', () => {
  const composer = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8');
  // [+] 메뉴는 첨부·투표·게임 세 줄이고, 사다리는 게임 고르기 창의 '바로 결정' 칸에서 열어요(사다리 만들기 창은 그대로).
  assert.doesNotMatch(composer, /aria-label="사다리 게임 만들기"/);
  assert.match(composer, /<MenuItem icon=\{<Icon\.Game size=\{16\} \/>\} disabled=\{!connected\} title=\{needConn\} onClick=\{\(\) => \{ setPlusAnchor\(null\); setGameOpen\('pick'\); \}\}>게임<\/MenuItem>/);
  assert.doesNotMatch(composer, /mi-sub-line|mi-new|menu-item rich/, '+ 메뉴는 이름 한 줄씩(설명·새로 생김 표 없음)');
  assert.match(composer, /onPick=\{\(type\) => \{ if \(type === 'ladder'\) \{ setGameOpen\(null\); setLadderOpen\(true\); \}/);
  const message = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(message, /\{ladder && <LadderCard /);
  assert.match(message, /\{bodyShown && !poll && !ladder && .*<Body /);
  assert.match(message, /&& !poll && !ladder;/);
  // 검사·섞기·사다리 만들기는 두 앱이 같은 함수(ladderRequest)를 써요
  for (const p of ['../src/components/Ladder.jsx', '../../mobile/src/ui/Ladder.jsx']) assert.match(readFileSync(new URL(p, import.meta.url), 'utf8'), /= ladderRequest\(\{ title: s\.title, rows \}, t\)/, p);
  const lib = readFileSync(new URL('../src/lib/ladder.js', import.meta.url), 'utf8');
  assert.match(lib, /results: shuffled\(results, secureRandom\), \.\.\.makeRungs\(rows\.length, secureRandom\)/);
  assert.match(lib, /ladderProblem\(ladderOf\(draft, tr\), \{ needRungs: false, fresh: true \}, tr\)/);
});

// ── 참가자와 당첨 수만 정하는 만들기 창(2026-12-24, 결정 10). 결과를 하나하나 쓰는 것도 그 자리에서 돼요.
const me = { id: 1, name: '나주인' };
const members = ['나주인', '이동료', '김하늘', '박서준'].map((name, i) => ({ userId: i + 1, name }));
const pairs = (s) => ladderRows(s).map((r) => `${r.player}:${r.result}`);

test('사다리 만들기: 참가자와 당첨 수만 정하면 나머지는 꽝이고, 당첨은 참가자보다 하나 적게까지예요', () => {
  const s = ladderStart({ members, me });
  assert.equal(s.own, false);
  assert.deepEqual(pairs(s), ['나주인:당첨', '이동료:꽝', '김하늘:꽝', '박서준:꽝']);
  assert.deepEqual(pairs({ ...s, wins: 2, prizes: [' 커피 사기 ', ''] }), ['나주인:커피 사기', '이동료:당첨', '김하늘:꽝', '박서준:꽝']);
  assert.equal(ladderWins({ ...s, wins: 4 }), 3, '모두 당첨이면 뽑을 것이 없어요');
  assert.equal(ladderWins({ ...s, wins: 3, picks: ['나주인', '이동료'] }), 1, '참가자를 빼면 당첨도 따라 줄어요');
  assert.deepEqual(pairs({ ...s, text: ' 외부 손님 ' }).at(-1), '외부 손님:꽝', '쓰고 [추가]를 누르지 않은 이름도 빠지지 않아요');
  assert.equal(ladderRows({ ...s, picks: Array.from({ length: 10 }, (_, i) => `p${i}`), text: '열한째' }).length, 10);
  // 큰 대화에서는 이름 칸이 찾기도 겸해요: 누군가를 찾던 글은 참가자가 아니고, 아무도 아닌 이름은 참가자예요
  const big = Array.from({ length: 20 }, (_, i) => `사람${i}`);
  assert.deepEqual(ladderRows({ ...s, picks: ['사람1', '사람2'], text: '사람' }, big).map((r) => r.player), ['사람1', '사람2']);
  assert.deepEqual(ladderRows({ ...s, picks: ['사람1', '사람2'], text: '손님' }, big).map((r) => r.player), ['사람1', '사람2', '손님']);
  assert.deepEqual(ladderRows({ ...s, picks: ['사람1', '사람2'], text: '사람' }, big.slice(0, 5)).map((r) => r.player), ['사람1', '사람2', '사람'], '작은 대화는 예전 그대로');
  const { ladder } = ladderRequest({ title: '', rows: ladderRows({ ...s, wins: 2 }) });
  assert.deepEqual([...ladder.results].sort(), ['꽝', '꽝', '당첨', '당첨'].sort());
  assert.equal(ladderProblem(ladder), null, '옛 앱도 여는 모양 그대로예요');
  assert.deepEqual(ladderPeople([...members, { userId: 9, name: '쉬는 사람', disabled: true }], me), ['나주인', '이동료', '김하늘', '박서준']);
  assert.deepEqual(ladderStart({ members: [], me }).picks, ['나주인']);
});

test('사다리 만들기: 결과를 직접 쓰는 칸으로 바꿨다 돌아와도 쓴 것이 남아요', () => {
  const s = { ...ladderStart({ members, me }), wins: 2, prizes: ['커피 사기', '간식'] };
  const own = { ...s, ...ladderOwn(s) };
  assert.equal(own.own, true);
  assert.deepEqual(pairs(own), pairs(s));
  own.rows = [...own.rows.slice(0, 3), { player: '외부 손님', result: '설거지' }];
  const back = { ...own, ...ladderCount(own.rows, ladderPeople(members, me)) };
  assert.deepEqual([back.own, back.wins, back.prizes, back.extra], [false, 3, ['커피 사기', '간식', '설거지'], ['외부 손님']]);
  // 모두에게 다른 결과를 쓴 것도 잃지 않아요
  const all = { ...s, ...ladderCount(['가', '나', '다'].map((player, i) => ({ player, result: `일${i}` })), []) };
  assert.deepEqual(pairs(all), ['가:일0', '나:일1', '다:일2']);
  // 혼자뿐인 방에서 바꾸면 쓸 줄이 둘은 있어요
  assert.equal(ladderOwn(ladderStart({ members: [], me })).rows.length, 2);
});

test('사다리 만들기: AI 제안과 쓰던 값은 그대로 채우고, 당첨 수로 나타낼 수 없는 것만 줄마다 적는 칸으로 열어요', () => {
  const open = (players, results) => ladderStart({ draft: { title: '커피', players, results }, members, me });
  const a = open(['나주인', '외부 손님', '이동료'], ['꽝', '커피 사기', '꽝']);
  assert.deepEqual([a.own, a.wins, a.prizes, a.extra, a.title], [false, 1, ['커피 사기'], ['외부 손님'], '커피']);
  assert.deepEqual([open(['가', '나'], []).own, open(['가', '나'], []).wins], [false, 1], '결과를 정하지 않은 초안');
  const b = open(['가', '나', '다'], ['커피쓰기', '통과', '통과']); // 꽝이라는 말이 없으면 제안 그대로 보여요
  assert.deepEqual([b.own, pairs(b)], [true, ['가:커피쓰기', '나:통과', '다:통과']]);
  assert.equal(ladderStart({ kept: { title: '', rows: [{ player: '가', result: '꽝' }, { player: '', result: '꽝' }] }, members, me }).own, true);
  const s = { ...a, text: '쓰는 중', rows: [] };
  assert.deepEqual(ladderStart({ kept: s, members, me }), s);
});

// 글 속의 사람 이름(core/people.mjs): 잠글 때는 번호 표시로, 보일 때는 서버가 준 지금 이름으로. 이미 그린 화면은 renamePerson 으로 바로 바뀌어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PEOPLE_MAX, cleanTyped, drawPeople, drawText, followNames, hidePeople, peopleIn, renamePerson, saidNames } from '../core/people.mjs';
import { applyRoomEvent, applyThreadEvent } from '../src/lib/roomCache.js';
import { l10nMatches, sharedText } from '../core/l10n.mjs';
import { ladderText } from '../core/ladder.mjs';

const P = (id) => `\uE000${id}\uE001`;
const room = [{ userId: 1, name: '가온' }, { userId: 2, name: '가온유' }, { userId: 3, name: 'Ann' }, { userId: 4, name: '소풍 가는 고라니' }];
const hide = (text, people = room, called = []) => hidePeople({ text }, people, called).text;

test('@이름만 번호로 바꿔요: 긴 이름부터, 조사가 붙어도, 메일·코드·더 긴 영문 이름은 그대로', () => {
  assert.equal(hide('@가온 @가온유 @소풍 가는 고라니님'), `@${P(1)} @${P(2)} @${P(4)}님`);
  assert.equal(hide('@가온이 말했어요, (@Ann)'), `@${P(1)}이 말했어요, (@${P(3)})`);
  assert.equal(hide('@가온님의 봇 정리해 줘'), `@${P(1)}님의 봇 정리해 줘`);
  for (const same of ['me@가온.kr', '@Anna', '가온이 @ 모르는 이', '`@가온`', '```\n@가온\n```', '@@가온']) assert.equal(hide(same), same);
});

test('모두를 부르는 말은 사람 이름으로 보지 않아요', () => {
  assert.equal(hide('@all 확인', [{ userId: 9, name: 'al' }, { userId: 8, name: 'a' }]), '@all 확인');
  assert.equal(hide('@전체 확인', [{ userId: 9, name: '전' }]), '@전체 확인');
});

test('같은 이름이 둘이면 부른 사람부터, 나온 차례대로', () => {
  const two = [{ userId: 1, name: '가온' }, { userId: 7, name: '가온' }];
  assert.equal(hide('@가온 봐 주세요', two, [7]), `@${P(7)} 봐 주세요`);
  assert.equal(hide('@가온 @가온 @가온', two, [1, 7]), `@${P(1)} @${P(7)} @${P(7)}`);
});

test('한 글에 담는 사람이 넘치면 넘친 이름은 글자로 남겨 이름 없는 표시가 생기지 않아요', () => {
  const many = Array.from({ length: PEOPLE_MAX + 2 }, (_, i) => ({ userId: i + 1, name: `사람${i + 1}호` }));
  const out = hide(many.map((p) => `@${p.name}`).join(' '), many);
  assert.equal(peopleIn(out).length, PEOPLE_MAX);
  assert.ok(out.endsWith(`@사람${PEOPLE_MAX + 2}호`));
});

test('글·제목·메모·인용·투표까지 바꾸고, 파일 이름과 열쇠는 두어요', () => {
  const content = { text: '@가온', title: '@가온에게', note: 'x', mid: '@가온', files: [{ name: '@가온.png', key: 'k' }],
    poll: { question: '@Ann 어때요', options: ['@가온', '아니요'] }, quotes: [{ messageId: 5, authorId: 2, author: '가온유', text: '@가온 이라고' }] };
  const out = hidePeople(content, room);
  assert.deepEqual(out.files, content.files);
  assert.equal(out.mid, '@가온');
  assert.equal(out.quotes[0].author, P(2));
  assert.deepEqual(peopleIn(out).sort(), [1, 2, 3]);
  assert.ok(!/가온|Ann/.test(JSON.stringify({ ...out, files: 0, mid: 0 })), '이름이 글자로 남지 않아요');
  assert.deepEqual(drawPeople(out, { 1: '가온', 2: '가온유', 3: 'Ann' }), content, '같은 이름이면 처음과 똑같이 보여요');
  const later = drawPeople(out, { 1: '잠자는 수달', 2: '가온유', 3: 'Ann' });
  assert.equal(later.text, '@잠자는 수달');
  assert.equal(later.quotes[0].text, '@잠자는 수달 이라고');
  assert.equal(later.poll.options[0], '@잠자는 수달');
});

test('이름이 없는 글은 손대지 않고, 모르는 사람은 번호 대신 알 수 없음', () => {
  const plain = { text: '안녕' };
  assert.equal(drawPeople(plain, {}), plain);
  assert.equal(drawText(`@${P(5)} 님`, {}), '@알 수 없음 님');
  assert.equal(cleanTyped(`@${P(5)}`), '@5', '사람이 넣은 표시는 남의 이름을 불러오지 못해요');
});

test('자동 안내 글은 새 이름으로 다시 만들어 조사까지 맞고 번역도 살아 있어요', () => {
  const { text, l10n } = sharedText('notes.question.limit', { name: '가온', asker: 'Ann' });
  const hidden = hidePeople({ text, l10n }, room);
  assert.deepEqual(peopleIn(hidden).sort(), [1, 3]);
  assert.ok(!hidden.text.includes('가온'));
  const drawn = drawPeople(hidden, { 1: '잠자는 수달', 3: 'Ann' });
  assert.ok(drawn.text.includes('잠자는 수달') && l10nMatches(drawn.l10n, drawn.text));
});

test('사다리 참가자도 바뀌고, 둘 다 모르는 사람이면 칸이 겹치지 않아요', () => {
  const ladder = { title: '청소', players: ['가온', 'Ann', '손님'], results: ['당첨', '꽝', '꽝'] };
  const hidden = hidePeople({ text: ladderText(ladder), ladder }, room);
  assert.deepEqual(hidden.ladder.players, [P(1), P(3), '손님']);
  const drawn = drawPeople(hidden, { 1: '잠자는 수달', 3: 'Ann' });
  assert.deepEqual(drawn.ladder.players, ['잠자는 수달', 'Ann', '손님']);
  assert.equal(drawn.text, ladderText(drawn.ladder));
  assert.equal(new Set(drawPeople(hidden, {}).ladder.players).size, 3);
});

test('열린 화면: 구성원의 이름이 바뀌면 이미 그린 글·인용·공지·판정·스레드가 한꺼번에 바뀌고 다시 돌아와요', () => {
  const message = { id: 10, authorId: 1, authorName: '가온', body: '@가온 @가온유 봐요', names: { 1: '가온', 2: '가온유' }, meta: { quotes: [{ authorId: 1, author: '가온', text: '@가온 글' }], files: [{ id: 1, name: '@가온.png' }] } };
  const snap = { room: { id: 3 }, members: [{ userId: 1, name: '가온' }, { userId: 2, name: '가온유' }], messages: [message, { id: 11, authorId: 2, authorName: '가온유', body: '@가온 글자 그대로' }],
    pins: [{ messageId: 10, authorId: 1, authorName: '가온', pinnedBy: 1, pinnedByName: '가온', body: '@가온', names: { 1: '가온' } }], decisions: [{ decidedBy: 1, decidedByName: '가온', title: '@가온', names: { 1: '가온' } }] };
  const hiddenNow = applyRoomEvent(snap, 'member.changed', { member: { userId: 1, name: '잠자는 수달' } });
  const m = hiddenNow.messages[0];
  assert.equal(m.authorName, '잠자는 수달');
  assert.equal(m.body, '@잠자는 수달 @가온유 봐요');
  assert.deepEqual(m.meta.quotes[0], { authorId: 1, author: '잠자는 수달', text: '@잠자는 수달 글' });
  assert.equal(m.meta.files[0].name, '@가온.png');
  assert.equal(hiddenNow.messages[1], snap.messages[1], '상관없는 글은 다시 그리지 않아요');
  assert.deepEqual([hiddenNow.pins[0].authorName, hiddenNow.pins[0].pinnedByName, hiddenNow.pins[0].body], ['잠자는 수달', '잠자는 수달', '@잠자는 수달']);
  assert.deepEqual([hiddenNow.decisions[0].decidedByName, hiddenNow.decisions[0].title], ['잠자는 수달', '@잠자는 수달']);
  assert.deepEqual(applyRoomEvent(hiddenNow, 'member.changed', { member: { userId: 1, name: '가온' } }).messages[0], message, '공개로 돌리면 처음 그대로');
  const thread = applyThreadEvent({ rootId: 10, root: message, replies: [{ ...message, id: 12 }] }, 'member.changed', { member: { userId: 1, name: '잠자는 수달' } });
  assert.deepEqual([thread.root.authorName, thread.replies[0].body], ['잠자는 수달', '@잠자는 수달 @가온유 봐요']);
  assert.equal(renamePerson(snap, { userId: 1, name: '가온' }), snap, '이름이 그대로면 같은 값');
});

test('열린 화면: 같은 이름의 두 사람이 한 글에 있어도 바꾼 사람의 자리만 바뀌고, 사다리의 참가자 이름도 바뀌어요', () => {
  const said = `@${P(5)} 님, @${P(6)} 님`;
  const both = { id: 1, body: '@민수 님, @민수 님', said, names: { 5: '민수', 6: '민수' } };
  const next = renamePerson(both, { userId: 6, name: '졸린 수달' });
  assert.equal(next.body, '@민수 님, @졸린 수달 님');
  assert.equal(renamePerson(next, { userId: 5, name: '하품하는 여우' }).body, '@하품하는 여우 님, @졸린 수달 님');
  assert.equal(next.said, said);
  // 본문이 그 글에서 나온 것이 아니면(화면이 따로 고쳐 둔 글) 글자로 찾아 바꿔요
  assert.equal(renamePerson({ ...both, body: '고친 글 @민수' }, { userId: 6, name: '졸린 수달' }).body, '고친 글 @졸린 수달');
  const ladder = { title: '청소', players: ['가온', '나래'], results: ['당첨', '꽝'] };
  const game = renamePerson({ id: 2, body: ladderText(ladder), names: { 1: '가온' }, meta: { ladder } }, { userId: 1, name: '졸린 수달' });
  assert.deepEqual(game.meta.ladder.players, ['졸린 수달', '나래']);
  assert.equal(game.body, ladderText(game.meta.ladder));
  assert.deepEqual(ladder.players, ['가온', '나래'], '받은 값은 그대로');
  // 이 채널을 나간 사람이 이름을 바꾸면(renamed) 구성원 목록은 두고 남은 글만
  const snap = { room: { id: 3 }, members: [{ userId: 2, name: '가온유' }], messages: [{ id: 1, authorId: 1, authorName: '가온', body: '네' }] };
  const after = applyRoomEvent(snap, 'member.changed', { renamed: { userId: 1, name: '졸린 수달' } });
  assert.deepEqual([after.messages[0].authorName, after.members], ['졸린 수달', snap.members]);
  assert.equal(applyThreadEvent({ rootId: 1, root: snap.messages[0], replies: [] }, 'member.changed', { renamed: { userId: 1, name: '졸린 수달' } }).root.authorName, '졸린 수달');
});

test('이름을 따라 바꿀 때 메일 주소·다른 낱말·코드는 건드리지 않고, 이름이 같은 사람이 든 사다리도 그 사람 칸만 바뀌어요', () => {
  const was = [{ userId: 1, name: 'kim' }], now = [{ userId: 1, name: '졸린 수달' }];
  const text = '@kim 님 me@kim.com @kimberly \x60npm i @kim/pkg\x60';
  assert.deepEqual(saidNames('me@kim.com @kimberly', was), {});
  assert.deepEqual(followNames(text, saidNames(text, was), now), { text: '@졸린 수달 님 me@kim.com @kimberly \x60npm i @kim/pkg\x60', names: { 1: '졸린 수달' } });
  const open = renamePerson({ id: 1, body: text, names: { 1: 'kim' }, meta: { quotes: [{ authorId: 9, author: '나래', text }] } }, now[0]);
  for (const s of [open.body, open.meta.quotes[0].text]) assert.equal(s, '@졸린 수달 님 me@kim.com @kimberly \x60npm i @kim/pkg\x60');
  const saidPlayers = [P(5), P(6), '손님'], ladder = { title: '', players: ['민수', '민수 2', '손님'], results: ['가', '나', '다'] };
  const two = renamePerson({ id: 2, body: ladderText(ladder), names: { 5: '민수', 6: '민수' }, saidPlayers, meta: { ladder } }, { userId: 6, name: '졸린 수달' });
  assert.deepEqual(two.meta.ladder.players, ['민수', '졸린 수달', '손님']);
  assert.equal(two.body, ladderText(two.meta.ladder));
  assert.deepEqual(renamePerson(two, { userId: 5, name: '하품하는 여우' }).meta.ladder.players, ['하품하는 여우', '졸린 수달', '손님']);
});

test('표시를 감싸는 글자는 겹쳐 넣어도 모두 떼요', () => {
  assert.equal(cleanTyped('\uE000\uE0005\uE001\uE001'), '5');
  assert.deepEqual(peopleIn(cleanTyped({ text: '\uE000\uE0005\uE001\uE001', note: '\uE0017\uE000' })), []);
});

test('쓰던 글: @이름이 누구인지 함께 남기고, 그사이 바뀐 이름을 따라가요', () => {
  const members = [...room, { userId: 5, name: '민수' }, { userId: 6, name: '민수' }];
  assert.deepEqual(saidNames('@가온유 @가온님의 봇 정리해 줘', members), { 1: '가온', 2: '가온유' });
  assert.deepEqual(saidNames('@민수 봐요', members), {}, '같은 이름이 여럿이면 누구인지 몰라요');
  assert.deepEqual(saidNames('@민수 봐요', members, [{ userId: 6 }]), { 6: '민수' });
  assert.deepEqual(saidNames('이름 없음', members), {});
  const text = '@가온 @가온유 봐요 @나간이';
  const now = members.map((m) => (m.userId === 1 ? { ...m, name: '졸린 수달' } : m));
  const next = followNames(text, { 1: '가온', 2: '가온유', 9: '나간이' }, now);
  assert.equal(next.text, '@졸린 수달 @가온유 봐요 @나간이');
  assert.deepEqual(next.names, { 1: '졸린 수달', 2: '가온유', 9: '나간이' }, '나간 사람은 그대로 들고 있어요');
  assert.deepEqual(followNames(next.text, next.names, now), next, '한 번 따라간 뒤에는 그대로');
  assert.deepEqual(followNames('지운 글', next.names, now), { text: '지운 글', names: {} });
});

test('방 서버 시험이 쓰는 사본도 같은 코드', () => {
  for (const f of ['people.mjs', 'content.mjs']) assert.equal(readFileSync(new URL(`../../server/test/support/${f}`, import.meta.url), 'utf8'), readFileSync(new URL(`../core/${f}`, import.meta.url), 'utf8'));
});

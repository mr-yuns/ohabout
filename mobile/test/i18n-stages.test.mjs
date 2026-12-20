// 기본 진행 단계·담당 역할 이름(Task 4.5): 폰 화면(새 그룹 대화의 역할 칩·대화 정보 구성원 줄·단계 이동 안내)이 보는 사람의 언어로 그리는지.
// en 은 역할 칩·구성원 역할에 한글이 없고, ko 는 원래 글 그대로. 직접 쓴 이름('Growth')은 쓴 그대로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const hangul = /.{0,20}[가-힣]+.{0,20}/g;
const textOf = (html) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

async function withScreens(run) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const draw = (locale, element) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, element)); } finally { setLocale('ko'); } };
    await run(server, draw);
  } finally { await server.close(); }
}
const room = { on: noop, off: noop, api: async () => ({}), view: noop, serverUrl: 'https://room.example.com', prefs: { get: () => null, set: noop } };

test('새 그룹 대화: 내 역할 칩은 en 이면 영어(한글 없음), ko 는 원래 글', async () => {
  await withScreens(async (server, draw) => {
    const { GroupPick } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const c = { room, user: { id: 1, name: 'Ann' }, spaces: [{ id: 1, name: 'Everyone', isDefault: true }], space: null, toast: noop, refreshAll: noop, openRoom: noop, back: noop, go: noop, shared: { favoritePeople: [] } };
    const chipsOf = (html) => (html.match(/class="role-chip[^"]*"[^>]*>[^<]*</g) || []).map((s) => s.replace(/^.*>([^<]*)<$/, '$1'));
    const en = draw('en', React.createElement(GroupPick, { c, start: 'details' }));
    const enChips = chipsOf(en);
    for (const s of ['Product', 'Backend', 'Design', 'Markup', 'Frontend', 'QA', 'Other']) assert.ok(enChips.includes(s), s);
    assert.deepEqual(enChips.join(' ').match(hangul), null);
    const koChips = chipsOf(draw('ko', React.createElement(GroupPick, { c, start: 'details' })));
    for (const s of ['기획', '백엔드', '디자인', '퍼블리싱', '프론트', 'QA', '기타']) assert.ok(koChips.includes(s), s);
  });
});

test('대화 정보 구성원 줄: 기본 역할은 en 이면 영어, 직접 쓴 역할은 그대로', async () => {
  await withScreens(async (server, draw) => {
    const { RoomMembers } = await server.ssrLoadModule('/src/ui/RoomDetails.jsx');
    const members = [{ userId: 4, name: 'Dee', role: '디자인' }, { userId: 5, name: 'Eve', role: 'Growth' }];
    const body = (locale) => textOf(draw(locale, React.createElement(RoomMembers, { info: { id: 1, title: 'Launch', kind: 'chat' }, members, onProfile: noop })));
    const en = body('en');
    assert.match(en, /\|Dee\|Design\|/);
    assert.match(en, /\|Eve\|Growth\|/);
    assert.deepEqual(en.match(hangul), null);
    assert.match(body('ko'), /\|Dee\|디자인\|/);
  });
});

test('단계 이동 안내 줄(말풍선·대화 목록 미리보기): 기본 단계 이름은 보는 사람의 언어로, 직접 쓴 이름은 그대로', async () => {
  await withScreens(async (server, draw) => {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const members = new Map([[2, { name: 'Dana' }]]);
    const line = (label) => ({ id: 5, kind: 'system', authorId: 2, authorName: 'Dana', createdAt: '2026-11-23T01:06:00Z', body: `진행 단계를 ‘${label}’(으)로 넘겼어요.`, meta: { event: 'stage', to: { id: 's2', label } } });
    const both = (m) => React.createElement(React.Fragment, null,
      React.createElement(Message, { m, me: { id: 1 }, members, rooms: [], onOpen: noop, onProfile: noop, roomId: 10 }),
      React.createElement(RoomRow, { r: { id: 3, title: 'general', last: m }, onOpen: noop }));
    const en = textOf(draw('en', both(line('구현'))));
    assert.ok(en.includes('Dana advanced the stage to &quot;Build&quot;.'), en);
    assert.deepEqual(en.match(hangul), null);
    assert.ok(textOf(draw('en', both(line('Growth')))).includes('Dana advanced the stage to &quot;Growth&quot;.'));
    assert.ok(textOf(draw('ko', both(line('구현')))).includes('Dana 님이 진행 단계를 ‘구현’으로 넘겼어요.'));
  });
});

test('진행 단계에서 지목받은 사람만 시작 방식을 고르고 이어받은 사람만 이번 단계 기록을 봐요', async () => {
  await withScreens(async (server, draw) => {
    const { default: StageAssignment } = await server.ssrLoadModule('/src/ui/StageAssignment.jsx');
    const members = [{ userId: 1, name: 'Ann' }, { userId: 2, name: 'Bo' }, { userId: 3, name: 'Cam' }];
    const tasks = [2, 3].map(stageSeq => ({ id: stageSeq, title: 'Task' + stageSeq, roomId: 5, stageId: 'a', stageSeq, status: 'done', handoff: 'Note' + stageSeq }));
    const render = (id, assignment, locale = 'en', override = {}, enabled = true) => {
      const stage = { id: 'a', assignment };
      const info = { id: 5, kind: 'feature', stage: 'a', stageSeq: 3, stages: [stage], ...override };
      const snap = { room: info, members, me: { userId: id }, tasks };
      const user = { id, features: { stageAssignment: enabled } };
      return textOf(draw(locale, React.createElement(StageAssignment, { room, stage, snap, user })));
    };
    const pending = { nextId: 2, byId: 1, revision: 1 };
    assert.match(render(1, pending), /Cancel request/);
    assert.doesNotMatch(render(1, pending), /Start from scratch|Continue/);
    assert.match(render(2, pending, 'ko'), /처음부터 시작.*이어서 진행.*거절/);
    assert.match(render(2, pending), /Start from scratch.*Continue.*Decline/);
    assert.match(render(3, pending), /Change assignee/);
    assert.doesNotMatch(render(3, pending), /Cancel request|Decline|Start from scratch/);
    const taken = { ownerId: 2, mode: 'handoff', revision: 2 };
    assert.match(render(2, taken), /Handoff summary.*Task3.*Note3/);
    assert.doesNotMatch(render(2, taken), /Task2|Note2/);
    assert.doesNotMatch(render(1, taken), /Task3/);
    assert.doesNotMatch(render(2, { ...taken, mode: 'fresh' }), /Task3/);
    assert.equal(render(2, pending, 'en', {}, false), '');
    assert.equal(render(2, pending, 'en', { archived: true }), '');
    assert.equal(render(2, pending, 'en', { dm: true }), '');
    assert.equal(render(4, pending), '');
  });
});

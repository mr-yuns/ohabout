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
    const chipsOf = (html) => (html.match(/class="role-chip[^"]*"[^>]*><span>[^<]*</g) || []).map((s) => s.replace(/^.*>([^<]*)<$/, '$1'));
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

test('진행 단계 화면: 부탁받은 사람에게만 [거절]·[수락], 부탁한 사람에게만 [요청 취소], 이어받은 담당자에게만 앞 단계에서 받은 것', async () => {
  await withScreens(async (server, draw) => {
    const { default: StageFlow } = await server.ssrLoadModule('/src/ui/StageFlow.jsx');
    const members = [{ userId: 1, name: 'Ann' }, { userId: 2, name: 'Bo' }, { userId: 3, name: 'Cam' }];
    const shared = { id: 40, roomId: 5, kind: 'message', authorId: 1, authorName: 'Ann', body: 'Draft', createdAt: '2026-12-01T01:00:00Z', stageId: 'b', stageSeq: 3, meta: { files: [{ id: 'f1', name: 'plan.pdf' }] } };
    const render = (id, assignment, locale = 'en', override = {}, enabled = true) => {
      const info = { id: 5, kind: 'feature', stage: 'b', stageSeq: 3, stageAt: '2026-12-01T00:00:00Z', stages: [{ id: 'a', label: '디자인 결정' }, { id: 'b', label: '구현', assignment }], ...override };
      const snap = { room: info, members, me: { userId: id }, tasks: [{ id: 3, title: 'Task3', roomId: 5, stageId: 'b', stageSeq: 3, ownerId: 2, status: 'done', handoff: 'Note3' }], passes: [], messages: [shared], decisions: [], artifacts: [] };
      return textOf(draw(locale, React.createElement(StageFlow, { open: true, snap, user: { id, features: { stageAssignment: enabled } }, stageRoom: info, stage: info.stages[1], room, canWrite: true, onClose: noop, toast: noop, onRoom: noop, onTasks: noop, onPasses: noop, onReload: noop, onJump: noop, onChange: noop })));
    };
    const pending = { nextId: 2, byId: 1, revision: 1 };
    assert.match(render(1, pending), /Waiting for Bo.*Cancel request/);
    assert.doesNotMatch(render(1, pending), /Accept|Decline/);
    assert.match(render(2, pending, 'ko'), /거절.*수락/);
    assert.match(render(2, pending), /Decline.*Accept/);
    assert.deepEqual(render(2, pending).match(hangul), null, '기본 단계 이름까지 영어');
    assert.doesNotMatch(render(3, pending), /Cancel request|Decline|Accept/);
    const taken = { ownerId: 2, mode: 'handoff', revision: 2 };
    assert.match(render(2, taken), /From earlier stages/);
    assert.doesNotMatch(render(1, taken), /From earlier stages/);
    assert.doesNotMatch(render(2, { ...taken, mode: 'fresh' }), /From earlier stages/);
    for (const off of [render(2, pending, 'en', {}, false), render(2, pending, 'en', { archived: true })]) assert.doesNotMatch(off, /Accept|Assignee/);
  });
});

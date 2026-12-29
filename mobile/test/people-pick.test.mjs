// 폰의 사람 고르기: 다이렉트 메시지 보내기(누르면 열기·아바타는 프로필), 그룹 대화 만들기(칩·N명 선택·기본 이름·최소 1명), 작업(베타) 탭, 이름 규칙
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const noop = () => {};
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
};

const users = [
  { id: 1, name: '나', title: '개발자' },
  { id: 2, name: '다은', title: '디자이너', statusText: '회의 중' },
  { id: 3, name: '가람', email: 'garam@example.com' },
  { id: 4, name: '라온', title: '기획자' },
];
const people = (over = {}) => ({ users, online: new Set([2]), problem: '', load: noop, ...over });
const me = { id: 1, name: '나' };

test('목록: 즐겨찾기 먼저·가나다순·나는 뺌, 아바타는 따로 누르는 단추("<이름> 프로필 보기"), 접속 점과 "직함 · 접속 중/이메일"', async () => {
  await withServer(async (server) => {
    const { PickList } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const html = renderToStaticMarkup(React.createElement(PickList, { people: people(), query: '', onQuery: noop, favorites: [4], user: me, mode: 'single', onPick: noop, onProfile: noop }));
    assert.ok(html.indexOf('즐겨찾기') < html.indexOf('라온') && html.indexOf('라온') < html.indexOf('모든 사람') && html.indexOf('모든 사람') < html.indexOf('가람') && html.indexOf('가람') < html.indexOf('다은'), '즐겨찾기 → 가나다');
    assert.doesNotMatch(html, /person-name">나</, '나는 목록에 없음');
    for (const name of ['라온', '가람', '다은']) assert.match(html, new RegExp(`aria-label="${name} 프로필 보기"`));
    assert.match(html, /class="presence"/, '접속 중인 다은에게 점');
    assert.equal((html.match(/class="presence"/g) || []).length, 1);
    assert.match(html, /디자이너 · 접속 중/); // 둘째 칸: 직함 · (사용 중지 / 접속 중 / 이메일)
    assert.match(html, /person-sub">garam@example\.com</, '직함이 없고 접속 중이 아니면 이메일');
    assert.match(html, /placeholder="검색" aria-label="이름 · 직함 · 이메일 검색"/);
    assert.doesNotMatch(html, /role="checkbox"/, '다이렉트 메시지는 체크 칸이 없음');
    // 검색은 이름·직함·이메일
    const found = renderToStaticMarkup(React.createElement(PickList, { people: people(), query: 'garam', onQuery: noop, favorites: [], user: me, mode: 'single', onPick: noop, onProfile: noop }));
    assert.match(found, /가람/);
    assert.doesNotMatch(found, /다은/);
    // 그룹 만들기는 체크 칸(row tap = 토글)
    const multi = renderToStaticMarkup(React.createElement(PickList, { people: people(), query: '', onQuery: noop, favorites: [], user: me, mode: 'multi', picked: [users[1]], onPick: noop, onProfile: noop }));
    assert.match(multi, /role="checkbox" aria-checked="true"/);
    assert.match(multi, /role="checkbox" aria-checked="false"/);
  });
});

test('다이렉트 메시지 보내기: 사람을 누르면 바로 /api/dm 으로 열고 고르던 화면을 걷어 그 대화로 감', async () => {
  await withServer(async (server) => {
    const { startDm } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const calls = [];
    const opened = [];
    const c = { room: { api: async (m, p, b) => { calls.push([m, p, b]); return { room: { id: 77 } }; } }, refreshAll: async () => { calls.push('refresh'); }, openRoom: (id, o) => opened.push([id, o]) };
    await startDm(c, users[1]);
    assert.deepEqual(calls, [['POST', '/api/dm', { userId: 2 }], 'refresh']);
    assert.deepEqual(opened, [[77, { fresh: true }]]);
    const src = read('src/ui/PeoplePick.jsx');
    assert.match(src, /onPick=\{open\} onProfile=\{\(u\) => openProfile\(c, u\)\}/); // 줄은 열기, 아바타는 프로필
    assert.match(src, /c\.go\('profile', \{ userId: u\.id, person: u, fromPicker \}\)/);
    assert.match(src, /<Header title=\{t\('nav\.search\.act\.dm'\)\}/);
    assert.equal(ko('nav.search.act.dm'), '새 다이렉트 메시지');
    assert.match(src, /limit=\$\{PEOPLE_LIST_MAX\}/);
  });
});

test('새 채널: 고르는 사이 워크스페이스에서 빠진 사람이 있으면 다른 사람은 그대로 초대되고, 누구를 왜 초대하지 못했는지 돌려줘요', async () => {
  await withServer(async (server) => {
    const { createGroup } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const posts = []; let inside = [2];
    const why = () => Object.assign(new Error('이 워크스페이스의 구성원만 초대할 수 있어요.'), { status: 400, code: 'not_in_space' });
    const c = { room: { api: async (m, p, b) => {
      posts.push([m, p, b]);
      if (p === '/api/rooms') return { room: { id: 5 }, members: [1, ...inside].map((userId) => ({ userId })) };
      if (p.endsWith('/members')) throw why();
      return { room: { id: 5 } };
    } }, refreshAll: async () => {}, openRoom: noop };
    assert.equal(await createGroup(c, { picked: [users[1], users[2]], title: '새 채널', roles: { 3: '디자인' } }), '가람: 이 워크스페이스의 구성원만 초대할 수 있어요.');
    assert.deepEqual(posts.slice(1), [['POST', '/api/rooms/5/members', { userId: 3, role: '디자인' }]], '들어간 사람은 다시 초대하지 않아요');
    const many = Array.from({ length: 80 }, (_, i) => ({ id: 100 + i, name: `사람${i + 1}` }));
    assert.equal(await createGroup(c, { picked: many, title: '새 채널' }), '사람1, 사람2 외 78명: 이 워크스페이스의 구성원만 초대할 수 있어요.', '많아도 알림은 짧게');
    inside = [2, 3]; posts.length = 0;
    assert.equal(await createGroup(c, { picked: [users[1], users[2]], title: '새 채널' }), '');
    assert.equal(posts.length, 1);
  });
});

test('그룹 대화 만들기: 고른 사람 전원을 invite 로 담아 그룹으로 만들고(한 명이어도), 이름을 비우면 이름을 이어 씀', async () => {
  await withServer(async (server) => {
    const { createGroup } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const posts = [];
    const c = { room: { api: async (m, p, b) => { posts.push([m, p, b]); return { room: { id: 5 } }; } }, refreshAll: async () => {}, openRoom: noop };
    await createGroup(c, { picked: [users[2], users[1]], title: '', spaceId: 9 });
    assert.deepEqual(posts[0], ['POST', '/api/rooms', { title: '가람, 다은', description: '', kind: 'discussion', visibility: 'private', spaceId: 9, role: '', chosen: false, invite: [{ userId: 3, role: '' }, { userId: 2, role: '' }] }]);
    await createGroup(c, { picked: [users[3]], title: '  우리 팀  ' });
    assert.equal(posts[1][1], '/api/rooms'); // 한 명이어도 다이렉트 메시지(/api/dm)로 바꾸지 않음
    assert.equal(posts[1][2].title, '우리 팀');
    assert.deepEqual(posts[1][2].invite, [{ userId: 4, role: '' }]);
    assert.equal(posts.some(([, p]) => p === '/api/dm'), false);
    const src = read('src/ui/PeoplePick.jsx');
    assert.match(src, /const ready = \(picked\.length > 0 \|\| !!title\.trim\(\)\) && !blockReason;/);
    assert.match(src, /<Busy className="btn primary lg wide" disabled=\{!ready\} pending=\{making\} onClick=\{create\}>\{t\('room\.dlg\.create'\)\}<\/Busy>/);
    assert.equal(ko('room.dlg.create'), '만들기'); // 사람 0명이어도 이름이 있으면 만들 수 있음
    assert.match(src, /!picked\.length && !title\.trim\(\) \? <p className="sr-only">\{t\('mobile\.people\.dockNone'\)\}/); // 단추가 흐린 까닭은 화면 읽기에만(보이는 안내 글은 두지 않음, D-24)
    // 사람 없이 이름만: 나 혼자 있는 그룹 대화(invite 가 빈 목록), 다이렉트 메시지로 바꾸지 않음
    const solo = [];
    await createGroup({ room: { api: async (m, p, b) => { solo.push([p, b]); return { room: { id: 9 } }; } }, refreshAll: async () => {}, openRoom: noop }, { picked: [], title: '혼자 시작', spaceId: 1 });
    assert.deepEqual(solo[0], ['/api/rooms', { title: '혼자 시작', description: '', kind: 'discussion', visibility: 'private', spaceId: 1, role: '', chosen: false, invite: [] }]);
    assert.match(src, /mobile\.people\.picked', \{ n: picked\.length \}/);
    assert.equal(ko('mobile.people.picked', { n: 2 }), '2명 선택');
    assert.match(src, /aria-label=\{t\('room\.dlg\.removeName', \{ name: p\.name \}\)\}/);
    assert.equal(ko('room.dlg.removeName', { name: '다은' }), '다은 빼기');
    assert.match(src, /<summary><Icon\.Right size=\{14\} \/>\{t\('room\.dlg\.moreSettings'\)\}<\/summary>/);
    assert.equal(ko('room.dlg.moreSettings'), '설정 더 보기');
    assert.match(src, /placeholder=\{autoTitle\}/);
  });
});

test('그룹 대화 만들기 버튼을 화면이 갱신되기 전에 연속으로 눌러도 생성 요청은 한 번만 보낸다', async () => {
  await withServer(async (server) => {
    const { createGroup } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const { Busy } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const posts = [];
    const errors = [];
    const opened = [];
    let finishPost;
    let click;
    const c = {
      room: { api: (_method, path) => {
        posts.push(path);
        return new Promise((resolve, reject) => { finishPost = { resolve, reject }; });
      } },
      refreshAll: async () => {},
      openRoom: (id) => opened.push(id),
    };
    function CaptureClick() {
      const button = Busy({
        onClick: () => createGroup(c, { picked: [users[1]], title: '우리 팀' }),
        onError: (error) => errors.push(error.message),
      });
      click = button.props.onClick;
      return button;
    }
    renderToStaticMarkup(React.createElement(CaptureClick));

    const first = click();
    const duplicate = click();
    assert.deepEqual(posts, ['/api/rooms']);
    finishPost.reject(new Error('서버에 연결할 수 없어요.'));
    await Promise.all([first, duplicate]);
    assert.deepEqual(errors, ['서버에 연결할 수 없어요.']);
    assert.deepEqual(opened, []);

    const retry = click();
    assert.deepEqual(posts, ['/api/rooms', '/api/rooms']);
    finishPost.resolve({ room: { id: 5 } });
    await retry;
    assert.deepEqual(opened, [5]);
  });
});

test('설정은 아래 탭(실험실·작업 켜기 없음): 탭 화면이 설정 첫 화면이고 작업은 늘 탭에 있음', () => {
  const me = read('src/ui/Me.jsx');
  assert.doesNotMatch(me, /실험실|labsWork|작업 \(베타\)/);
  assert.match(me, /if \(tab\) \{/);
  const tabs = read('src/ui/Tabs.jsx');
  assert.doesNotMatch(tabs, /labsWork|tabsFor|beta/);
  assert.match(read('src/ui/ListRoot.jsx'), /<Settings tab active=\{active && tab === .settings.\} reselect=\{reselect\(.settings.\)\} room=\{c\.room\}/);
  assert.doesNotMatch(read('src/ui/sharedSettings.js'), /labsWork/);
});

// 2026-12 명칭(워크스페이스 / 채널 / 다이렉트 메시지): 화면 글에서 '채팅·그룹 채팅·채팅방'과 '1:1'을 없애고,
// '채팅' 은 아래 탭 이름, 'DM' 은 그 안의 나눔 단추 한 자리(사전 mobile.tabs)에만 써요(화면 안의 제목·글은 '다이렉트 메시지').
test('화면 글에 채팅·1:1·DM 을 쓰지 않고 탭 이름과 나눔 단추에만(주석 제외)', () => {
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : /\.(jsx?|mjs)$/.test(d.name) && !/ 2\./.test(d.name) ? [`${dir}/${d.name}`] : []));
  const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
  assert.equal(ko('mobile.tabs.dm'), 'DM');
  assert.equal(ko('mobile.tabs.chat'), '채팅');
  for (const f of walk('src')) {
    const lines = noComments(read(f)).split('\n');
    assert.deepEqual(lines.filter((line) => /채팅|1:1/.test(line)), [], f);
    const dm = lines.filter((line) => /(^|[^A-Za-z])DM([^A-Za-z]|$)/.test(line) && /[가-힣]/.test(line));
    assert.deepEqual(dm, [], f);
  }
});

test('사람 목록은 늘 공간 번호를 붙여 받음(없으면 서버가 같은 메일 도메인만 줘 gmail 사용자는 빈 목록)', async () => {
  await withServer(async (server) => {
    const src = read('src/ui/PeoplePick.jsx');
    assert.match(src, /usePeople\(room, pickerSpaceId\(c\.space, c\.spaces\), query\)/); // 다이렉트 메시지: 고른 워크스페이스(전체 워크스페이스면 기본 공간, workspace.test.mjs)
    assert.match(src, /const people = usePeople\(room, spaceId, query\);/); // 그룹: 고른 공간(처음은 전체 워크스페이스) 그대로
    assert.ok(!/spaceId !== defaultSpace\?\.id \? spaceId : null/.test(src));
    assert.match(src, /\/api\/users\?q=&limit=\$\{PEOPLE_LIST_MAX\}\$\{spaceId \? `&spaceId=\$\{spaceId\}` : ''\}/);
    assert.match(src, /const term = email \|\| \(full \? query\.trim\(\) : ''\);/); // 상한까지 찼으면 검색어로 서버에서 더 찾음
  });
});

// 그룹 대화 만들기의 진행 방식·링크·단계·담당 역할: Mac 새 그룹 대화 창(NewRoomDialog)과 같은 요청
const recorder = () => {
  const calls = [];
  return { calls, c: { room: { api: async (m, p, b) => { calls.push([m, p, b]); return { room: { id: 5, link: b?.link } }; } }, refreshAll: async () => {}, openRoom: noop } };
};

test('그룹 만들기 기본 진행 방식은 단계 없이이고 카드 4장(기능 개발·이슈 처리·공동 업무·단계 없이)·링크·진행 단계·담당 역할 칸이 보임', async () => {
  const src = read('src/ui/PeoplePick.jsx');
  assert.match(src, /useState\('discussion'\)/);
  assert.match(src, /BUILTIN_PRESETS/);
  assert.match(src, /role="radiogroup" aria-label=\{t\('room\.dlg\.how'\)\}/);
  assert.equal(ko('room.dlg.how'), '진행 방식');
  assert.match(src, /linkFieldShown\(preset\)/);
  assert.doesNotMatch(src, /aria-label="작업 흐름 켜기"/); // 폰에는 켜도 효과가 없는 스위치를 두지 않음(Mac 시작 창에서 켬)
  assert.doesNotMatch(src, /flowNote/); // 폰에 없는 것을 안내하는 글도 두지 않음
  assert.match(src, /room\.dlg\.myRole/);
  assert.equal(ko('room.dlg.myRole'), '내 담당 역할');
  assert.match(src, /room\.dlg\.othersRole/);
  assert.equal(ko('room.dlg.othersRole'), '함께할 사람의 담당 역할');
  assert.match(src, /\/api\/me\/stage-presets/); // 내 방식은 Mac 과 같은 GET
  const { BUILTIN_PRESETS } = await import('../../app/src/lib/presets.js');
  assert.deepEqual(BUILTIN_PRESETS.map((p) => p.name), ['기능 개발', '이슈 처리', '공동 업무', '단계 없이']);
});

test('기능 개발: Mac 과 같은 필드(kind feature·private·role·초대별 role·flow false·chosen false), 단계는 공간 기본값과 같으면 생략, 링크는 PATCH 로', async () => {
  await withServer(async (server) => {
    const { createGroup } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const { calls, c } = recorder();
    const notice = await createGroup(c, { picked: [users[1], users[2]], title: '주문 개선', description: ' 설명 ', spaceId: 3, space: { id: 3 }, preset: 'feature', link: 'https://example.com/a', myRole: ' 기획 ', roles: { 2: '디자인' } });
    assert.deepEqual(calls[0], ['POST', '/api/rooms', {
      title: '주문 개선', description: '설명', kind: 'feature', visibility: 'private', spaceId: 3, role: '기획', chosen: false,
      invite: [{ userId: 2, role: '디자인' }, { userId: 3, role: '' }], flow: false,
    }]);
    assert.deepEqual(calls[1], ['PATCH', '/api/rooms/5', { link: 'https://example.com/a' }]);
    assert.equal(notice, '');
  });
});

test('채널을 만든 뒤 링크·봇 지침 저장이 끊기면 말없이 채널을 바로 연다(이어서 저장하는 일은 room-extras.test.mjs)', async () => {
  await withServer(async (server) => {
    const { createGroup } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const opened = [], said = [];
    const c = { toast: (text) => said.push(text), refreshAll: async () => {}, openRoom: (id) => opened.push(id), room: { epoch: 1, api: async (m) => {
      if (m === 'PATCH') throw Object.assign(new Error('끊김'), { code: 'offline' });
      return { room: { id: 5 } };
    } } };
    assert.equal(await createGroup(c, { picked: [users[1]], title: '새 채널', preset: 'feature', link: 'https://example.com/a', space: { id: 1 }, spaceId: 1 }), '');
    assert.deepEqual([opened, said], [[5], []]);
  });
});

test('이슈 처리·공동 업무는 단계를 싣고, 자유 논의는 kind discussion 에 단계·flow·링크 없이 보냄', async () => {
  await withServer(async (server) => {
    const { createGroup } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const { ISSUE_STAGES } = await import('../../app/src/lib/stages.js');
    const issue = recorder();
    await createGroup(issue.c, { picked: [users[1]], preset: 'issue', space: { id: 1 }, spaceId: 1 });
    assert.equal(issue.calls[0][2].kind, 'feature');
    assert.deepEqual(issue.calls[0][2].stages.map((s) => s.label), ISSUE_STAGES.map((s) => s.label));
    assert.equal(issue.calls[0][2].flow, false);
    const collab = recorder();
    await createGroup(collab.c, { picked: [users[1]], preset: 'collaboration', space: { id: 1 }, spaceId: 1 });
    assert.deepEqual(collab.calls[0][2].stages.map((s) => s.label), ['요청 정리', '업무 진행', '결과 검토', '완료']);
    const talk = recorder();
    await createGroup(talk.c, { picked: [users[2]], title: '잡담', preset: 'discussion', link: 'https://example.com', myRole: '', roles: { 3: '백엔드' }, space: { id: 1 }, spaceId: 1 });
    assert.deepEqual(talk.calls[0], ['POST', '/api/rooms', {
      title: '잡담', description: '', kind: 'discussion', visibility: 'private', spaceId: 1, role: '', chosen: false, invite: [{ userId: 3, role: '백엔드' }],
    }]);
    assert.equal(talk.calls.length, 1, '자유 논의는 링크·지침 PATCH 없음');
  });
});

test('내 방식: 단계·지침을 채우고(지침은 PATCH aiGuide), 한 명만 골라도 /api/rooms 그룹', async () => {
  await withServer(async (server) => {
    const { createGroup, roleOptions } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const mine = [{ id: 7, name: '리뷰', flow: true, stages: [{ label: '작성', roles: ['기획'] }, { label: '검토', roles: ['QA'] }], guide: '# 규칙\n\n본문' }];
    const { calls, c } = recorder();
    await createGroup(c, { picked: [users[3]], preset: 'mine:7', mine, space: { id: 1 }, spaceId: 1 });
    assert.equal(calls[0][1], '/api/rooms');
    assert.deepEqual(calls[0][2].stages, [{ label: '작성', roles: ['기획'] }, { label: '검토', roles: ['QA'] }]);
    assert.deepEqual(calls[1], ['PATCH', '/api/rooms/5', { aiGuide: '# 규칙\n\n본문' }]);
    assert.equal(calls.some(([, p]) => p === '/api/dm'), false);
    // 담당 역할 후보: 단계 역할 먼저, 그다음 자주 쓰는 역할(중복 없음)
    assert.deepEqual(roleOptions([{ label: 'x', roles: ['보안', 'QA'] }]).slice(0, 3), ['보안', 'QA', '기획']);
  });
});


test('외부 사람은 이메일 전체를 썼을 때만 같은 공간의 정확한 일치 결과를 받아 온다', async () => {
  await withServer(async server => {
    const { exactEmail, lookupEmailPeople, mergePeople } = await server.ssrLoadModule('/src/ui/PeoplePick.jsx');
    const calls = [];
    const outside = { id: 88, name: '외부 협업', email: 'outside@example.invalid' };
    const room = { api: async (...args) => { calls.push(args); return { users: [outside, users[1]] }; } };
    assert.equal(exactEmail(' Outside@Example.Invalid '), outside.email);
    for (const partial of ['out', 'outside@', 'outside@example', '다은']) assert.equal(exactEmail(partial), '');
    assert.deepEqual(await lookupEmailPeople(room, 9, 'outside@'), []);
    assert.deepEqual(calls, []);
    const result = await lookupEmailPeople(room, 9, outside.email);
    assert.deepEqual(calls, [['GET', '/api/users?q=outside%40example.invalid&limit=20&spaceId=9']]);
    assert.deepEqual(result, [outside]);
    assert.deepEqual(mergePeople(users, [users[1], outside]), [...users, outside]);
  });
});

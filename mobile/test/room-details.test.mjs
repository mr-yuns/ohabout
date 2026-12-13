import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
async function withDetails(run) {
  const vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    await run(await vite.ssrLoadModule('/src/ui/RoomDetails.jsx'));
  } finally {
    await vite.close();
  }
}
const noop = () => {};

test('대화 제목과 인원이 같은 정보 열기 단추에 있고 VoiceOver에서 용도를 알 수 있다', async () => {
  await withDetails(({ RoomDetailsButton }) => {
    const html = renderToStaticMarkup(React.createElement(RoomDetailsButton, {
      info: { id: 12, title: '배포 점검' }, sub: '구성원 2명', open: false, onClick: noop,
    }));
    // 공개 범위(비공개 채널·공개 채널)를 이름 뒤에 읽어 줌(머리의 자물쇠·지구 아이콘과 같은 뜻)
    assert.match(html, /<button[^>]+aria-label="배포 점검, 비공개 채널, 구성원 2명, 채널 정보"[^>]+aria-haspopup="dialog"[^>]+aria-expanded="false"/);
    assert.match(html, /구성원 2명<\/span><\/button>/);
  });
});

test('대화 정보에 설명과 역할을 표시하고 공유 서버 설정으로 스위치를 맞춘다', async () => {
  await withDetails(({ RoomDetailsBody }) => {
    const info = { id: 12, title: '배포 점검', description: '후보 빌드 확인' };
    const members = [{ userId: 4, name: '도윤', role: 'QA' }, { userId: 5, name: '지민', disabled: true }];
    const html = renderToStaticMarkup(React.createElement(RoomDetailsBody, {
      info, members, prefs: { favorite: true, muted: false }, onChange: noop, onProfile: noop,
    }));
    assert.match(html, /후보 빌드 확인/);
    assert.match(html, /aria-label="도윤 프로필 보기"/);
    assert.match(html, /QA/);
    assert.match(html, /사용 중지/);
    assert.match(html, /즐겨찾기<\/span>[\s\S]*?role="switch"[^>]*checked=""/);
    assert.match(html, /알림 끄기<\/span>[\s\S]*?role="switch"(?:(?!checked)[^>])*>/);
  });
});

test('설정을 알 수 없는 서버에서는 구성원 정보만 표시하고 임의의 스위치 상태를 만들지 않는다', async () => {
  await withDetails(({ RoomDetailsBody }) => {
    const html = renderToStaticMarkup(React.createElement(RoomDetailsBody, {
      info: { id: 12, title: '배포 점검', kind: 'chat' },
      members: [{ userId: 4, name: '도윤' }],
      prefs: null, onChange: noop, onProfile: noop,
    }));
    assert.match(html, /도윤/);
    assert.match(html, /이 서버에서는 채널별 설정을 바꿀 수 없어요/);
    assert.doesNotMatch(html, /role="switch"/);
  });
});

test('Mac과 같은 설정 API에 바뀐 항목만 보내고 응답 상태를 사용한다', async () => {
  await withDetails(async ({ saveRoomPreference }) => {
    const calls = [];
    const room = {
      api: async (...args) => {
        calls.push(args);
        return { prefs: { favorite: false, muted: true } };
      },
    };
    assert.deepEqual(await saveRoomPreference(room, 12, 'muted', true), { favorite: false, muted: true });
    assert.deepEqual(calls, [['PATCH', '/api/rooms/12/prefs', { muted: true }]]);
    assert.equal(await saveRoomPreference({ api: async () => ({}) }, 12, 'favorite', true), null);
  });
});

test('모아보기에서 잠기거나 차단된 항목을 제외하고 종류별 원문 번호를 유지한다', async () => {
  await withDetails(({ roomCollection }) => {
    assert.deepEqual(roomCollection([
      { id: 1, files: [{ name: '일정.pdf' }], body: 'https://example.invalid/meeting' },
      { id: 2, meta: { poll: { question: '회의 시간' } } },
      { id: 3, meta: { ladder: { title: '커피 당번' } } },
      { id: 4, locked: true, files: [{ name: '보호된 자료' }] },
      { id: 5, blockedByViewer: true, body: 'https://example.invalid/hidden' },
    ]), [
      { id: 3, kind: 'game', label: '커피 당번' },
      { id: 2, kind: 'poll', label: '회의 시간' },
      { id: 1, kind: 'file', label: '일정.pdf' },
      { id: 1, kind: 'link', label: 'https://example.invalid/meeting' },
    ]);
  });
});

test('이전 페이지는 중복 없이 번호순으로 합치고 재접근 뒤 현재 메시지를 다시 넣는다', async () => {
  await withDetails(({ mergeRoomCollectionMessages }) => {
    const current = [{ id: 12, body: '새 글' }, { id: 14, body: '최신 글' }];
    assert.deepEqual(mergeRoomCollectionMessages(current, [{ id: 10, body: '이전 글' }, { id: 12, body: '수정 글' }]), [
      { id: 10, body: '이전 글' }, { id: 12, body: '수정 글' }, { id: 14, body: '최신 글' },
    ]);
    assert.deepEqual(mergeRoomCollectionMessages([], [{ id: 10, locked: true }]), [{ id: 10, locked: true }]);
  });
});

// 최종 검토 G15: 첫 글자가 겹치는 구성원('회사 관리자'·'회사 서브 관리자'·'회사 직원')이 모두 '회'로 보였어요. Mac 얼굴 묶음처럼 구분되는 글자로.
test('대화 정보 구성원 얼굴은 첫 글자가 겹치면 구분되는 글자', async () => {
  await withDetails(({ RoomDetailsBody }) => {
    const members = [{ userId: 1, name: '회사 관리자' }, { userId: 2, name: '회사 서브 관리자' }, { userId: 3, name: '회사 직원' }, { userId: 4, name: '도윤' }];
    const html = renderToStaticMarkup(React.createElement(RoomDetailsBody, { info: { id: 1, title: 'x' }, members, prefs: { favorite: false, muted: false }, onChange: noop, onProfile: noop }));
    const letters = [...html.matchAll(/class="avatar md[^"]*"[^>]*>([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(letters, ['관', '서', '직', '도']);
  });
});


test('구성원 줄의 봇 이름·플랫폼·부를 수 있는지는 채널 정보에 남는다(Mac 구성원 줄과 같은 말)', async () => {
  await withDetails(({ RoomDetailsBody }) => {
    const members = [{ userId: 4, name: '도윤', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미', botOthersOff: true }, { userId: 5, name: '지민', ai: 'claude', aiMentionStatus: 'online', botOthers: null }];
    const html = renderToStaticMarkup(React.createElement(RoomDetailsBody, { info: { id: 1, title: '점검', kind: 'chat' }, members, prefs: null, onChange: noop, onProfile: noop, userId: 5 }));
    // 남의 봇이 이 대화에서 호출을 받지 않으면 "호출 받지 않음", 별칭이 있으면 별칭(Mac 구성원 줄과 같은 말)
    const plat = '<span class="member-ai-plat"><span class="agent-icon"><svg[^]*?</svg></span>'; // 플랫폼 이름 앞 아이콘(Mac 과 같음)
    assert.match(html, new RegExp(`<span>도우미 · ${plat}Claude</span> · 부르기 꺼 둠</span>`));
    assert.match(html, new RegExp(`<span>지민님의 봇 · ${plat}Claude</span> · 부를 수 있음</span>`));
  });
});

// 2026-12-13 소유자: 채팅방에서 쓰는 내 봇은 머리글의 내 봇 칩 한곳에서 정하고, 채널 정보에서는 다루지 않아요(작업 공간의 에이전트와 헷갈리지 않게).
test('채널 정보에는 내 봇 줄(부르기·플랫폼·서로 부르기·기억)과 그 설명 접기가 없다', async () => {
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  for (const gone of ['bot-others', 'botChain', '/api/me/bot/unpin', 'botPlatformHere', 'botOthersHere', 'botMemoryName', 'HelpFold', 'mobile.details.botGroup', 'mobile.details.memorySub', 'onMemory', 'botDefault', 'botPlatform']) {
    assert.ok(!src.includes(gone), `채널 정보에 ${gone} 없음`);
  }
  await withDetails(({ RoomDetailsBody }) => {
    for (const info of [{ id: 1, title: '점검', kind: 'chat', botChain: true }, { id: 2, title: '이동료', kind: 'dm', dm: { userId: 9 } }]) {
      const html = renderToStaticMarkup(React.createElement(RoomDetailsBody, { info, members: [{ userId: 5, name: '지민', ai: 'claude', botOthers: null, aiPinned: true }], prefs: { favorite: false, muted: false }, onChange: noop, onProfile: noop, userId: 5 }));
      for (const word of ['다른 사람이 내 봇 부르기', '봇 플랫폼', '봇끼리 서로 부르기', '기억하는 것', '내 봇 설정']) assert.doesNotMatch(html, new RegExp(word));
      assert.match(html, /즐겨찾기/, '방 설정(즐겨찾기·알림)은 그대로');
    }
  });
  // 공개 범위 스위치와 공개로 바꾸기 전 확인 시트는 그대로
  assert.match(src, /<Switch label=\{t\('room\.dlg\.visPublicMark'\)\}/);
  assert.match(src, /<ConfirmSheet open=\{open && publicAsk\}/);
});

test('모아보기: 빈 투표 질문·사다리 제목은 이름표를 비워 두고, 그림 때 종류 이름(ko 투표·게임)으로 채운다', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { roomCollection, RoomCollection } = await server.ssrLoadModule('/src/ui/RoomDetails.jsx');
    const { I18nProvider } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
    const { setLocale } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
    const messages = [{ id: 2, meta: { poll: { question: '' } } }, { id: 3, meta: { ladder: { title: '' } } }];
    assert.deepEqual(roomCollection(messages), [{ id: 3, kind: 'game', label: '' }, { id: 2, kind: 'poll', label: '' }]);
    const draw = (locale) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(RoomCollection, { messages, loadingOlder: false, hasMore: false, onLoadOlder() {}, onJump() {} }))); };
    try {
      const rows = (html) => [...html.matchAll(/<span class="nav-title">([^<]*)<\/span>/g)].map((m) => m[1]);
      assert.deepEqual(rows(draw('ko')), [ko('mobile.details.untitledGame'), ko('mobile.details.untitledPoll')]);
      assert.deepEqual(rows(draw('ko')), ['게임', '투표']);
      assert.deepEqual(rows(draw('en')), [en('mobile.details.untitledGame'), en('mobile.details.untitledPoll')]);
      assert.ok(!/[가-힣]/.test(rows(draw('en')).join('')));
    } finally { setLocale('ko'); }
  } finally { await server.close(); }
});

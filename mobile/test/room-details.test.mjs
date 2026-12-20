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

test('대화 정보는 보기만(B6 줄 목록): 설명, 구성원 ›(수) · 내 역할 ›, 공개 범위 한 줄이 채널 설정으로 간다(U-096), 구성원 화면은 역할·사용 중지', async () => {
  await withDetails(({ RoomInfoRows, RoomMembers }) => {
    const info = { id: 12, title: '배포 점검', description: '후보 빌드 확인', visibility: 'private' };
    const members = [{ userId: 4, name: '도윤', role: 'QA' }, { userId: 5, name: '지민', disabled: true }];
    const html = renderToStaticMarkup(React.createElement(RoomInfoRows, { info, memberCount: 2, role: '', onMembers: noop, onRole: noop, onSettings: noop, onThreads: noop }));
    assert.match(html, /후보 빌드 확인/);
    assert.match(html, /<span class="nav-title">구성원<\/span><\/span><span class="nav-value">2<\/span>/);
    assert.match(html, /<span class="nav-title">내 역할<\/span><\/span><span class="nav-value">정하지 않음<\/span>/);
    assert.match(html, /<span class="nav-title">스레드<\/span>/);
    assert.doesNotMatch(html, /role="switch"|nav-sub/, '줄 목록에는 설명 줄 없음');
    // 공개 범위 줄은 채널 설정의 같은 줄처럼 제목 + 값 한 줄(설명까지 제목에 붙이면 375 폭에서 두 줄로 접혔어요)
    assert.match(html, /<span class="nav-title">공개 범위<\/span><\/span><span class="nav-value">비공개<\/span>/);
    assert.match(html, /<span class="nav-title">채널 설정<\/span>/);
    // 설정을 열 수 없으면 같은 글을 글로만(누를 곳 없음)
    const plain = renderToStaticMarkup(React.createElement(RoomInfoRows, { info }));
    assert.match(plain, /class="room-details-vis-line"[\s\S]*?비공개 채널 · 초대받은 사람만 들어올 수 있어요/);
    assert.doesNotMatch(plain, /채널 설정|구성원/);
    const people = renderToStaticMarkup(React.createElement(RoomMembers, { members, onProfile: noop }));
    assert.match(people, /aria-label="도윤 프로필 보기"/);
    assert.match(people, /QA/);
    assert.match(people, /사용 중지/);
  });
});

test('정보는 방 위로 밀려 들어오는 화면(PushedScreen): 뒤로·Android 뒤로로 닫히고, 구성원·스레드·모아보기는 한 겹 더 들어가는 화면', () => {
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /<Sheet open=\{open && !inviteOpen\}/);
  assert.match(src, /<PushedScreen open=\{open\} title=\{title\} onBack=\{onClose\} onPull=\{denied \? null : pullDetails\} className="room-info">/);
  for (const page of ['members', 'threads', 'collection']) assert.match(src, new RegExp(`<PushedScreen open=\\{sub\\('${page}'\\)\\}`), page);
  assert.match(src, /<MyRoleRow [^>]*bare \/>/, '내 역할은 줄 → 시트');
  const parts = readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /role="dialog" aria-modal="true" aria-label=\{title\}/);
  assert.match(parts, /<Header title=\{title\} onBack=\{onBack\} right=\{right\} backClose \/>/);
  assert.match(parts, /className="bar-back" size=\{24\} close=\{backClose\}/, 'Android 뒤로(closeModal)는 [data-close] 뒤로 단추를 눌러요');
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
  await withDetails(({ RoomMembers }) => {
    const members = [{ userId: 1, name: '회사 관리자' }, { userId: 2, name: '회사 서브 관리자' }, { userId: 3, name: '회사 직원' }, { userId: 4, name: '도윤' }];
    const html = renderToStaticMarkup(React.createElement(RoomMembers, { info: { id: 1, title: 'x' }, members, onProfile: noop }));
    const letters = [...html.matchAll(/class="avatar md[^"]*"[^>]*>([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(letters, ['관', '서', '직', '도']);
  });
});


test('구성원 줄의 봇 이름·플랫폼·부를 수 있는지는 채널 정보에 남는다(Mac 구성원 줄과 같은 말)', async () => {
  await withDetails(({ RoomMembers }) => {
    const members = [{ userId: 4, name: '도윤', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미', botOthersOff: true }, { userId: 5, name: '지민', ai: 'claude', aiMentionStatus: 'online', botOthers: null }];
    const html = renderToStaticMarkup(React.createElement(RoomMembers, { info: { id: 1, title: '점검', kind: 'chat' }, members, onProfile: noop, userId: 5 }));
    // 부르기는 늘 켜져 있어 옛 서버의 botOthersOff 는 보지 않아요. 별칭이 있으면 별칭(Mac 구성원 줄과 같은 말)
    const plat = '<span class="member-ai-plat"><span class="agent-icon"><svg[^]*?</svg></span>'; // 플랫폼 이름 앞 아이콘(Mac 과 같음)
    assert.match(html, new RegExp(`<span>도우미 · ${plat}Claude Code</span> · 부를 수 있음</span>`));
    assert.match(html, new RegExp(`<span>지민님의 봇 · ${plat}Claude Code</span> · 부를 수 있음</span>`));
  });
});

// 2026-12-13 소유자: 채팅방에서 쓰는 내 봇은 머리글의 내 봇 칩 한곳에서 정하고, 채널 정보에서는 다루지 않아요(작업 공간의 에이전트와 헷갈리지 않게).
test('채널 정보에는 내 봇 줄(부르기·플랫폼·서로 부르기·기억)과 그 설명 접기가 없다', async () => {
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  for (const gone of ['bot-others', 'botChain', '/api/me/bot/unpin', 'botPlatformHere', 'botOthersHere', 'botMemoryName', 'HelpFold', 'mobile.details.botGroup', 'mobile.details.memorySub', 'onMemory', 'botDefault', 'botPlatform']) {
    assert.ok(!src.includes(gone), `채널 정보에 ${gone} 없음`);
  }
  await withDetails(({ RoomMembers }) => {
    for (const info of [{ id: 1, title: '점검', kind: 'chat', botChain: true }, { id: 2, title: '이동료', kind: 'dm', dm: { userId: 9 } }]) {
      const html = renderToStaticMarkup(React.createElement(RoomMembers, { info, members: [{ userId: 5, name: '지민', ai: 'claude', botOthers: null, aiPinned: true }], onProfile: noop, userId: 5 }));
      for (const word of ['다른 사람이 내 봇 부르기', '봇 플랫폼', '봇끼리 서로 부르기', '기억하는 것', '내 봇 설정']) assert.doesNotMatch(html, new RegExp(word));
      assert.doesNotMatch(html, /role="switch"/, '즐겨찾기·알림 끄기는 방 머리 ⋯·목록 줄 동작에(U-096)');
    }
  });
  // 공개 범위를 바꾸는 곳은 채널 설정 하나(U-096): 정보 시트에는 스위치·확인 시트가 없고, 채널 설정에 확인 시트가 그대로
  assert.doesNotMatch(src, /<Switch|publicAsk/);
  assert.match(readFileSync(new URL('../src/ui/RoomSettings.jsx', import.meta.url), 'utf8'), /title=\{t\('room\.dlg\.visPublicAsk'\)\}/);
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

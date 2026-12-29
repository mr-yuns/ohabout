import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
async function withVite(run) {
  const vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await run(vite); } finally { await vite.close(); }
}
const withDetails = (run) => withVite(async (vite) => run(await vite.ssrLoadModule('/src/ui/RoomDetails.jsx')));
const withShelf = (run) => withVite(async (vite) => {
  const { I18nProvider } = await vite.ssrLoadModule('/@fs' + new URL('../../app/src/lib/i18n.jsx', import.meta.url).pathname);
  const { setLocale } = await vite.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
  await run(await vite.ssrLoadModule('/src/ui/RoomShelf.jsx'), { I18nProvider, setLocale });
});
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

test('채널 정보(시안 21): 머리에 이름·공개 범위·구성원 수·설명, 구성원 카드는 얼굴 줄과 사람 초대, 아는 수만 오른쪽에', async () => {
  await withDetails(({ RoomInfoRows, RoomMembers }) => {
    const info = { id: 12, title: '배포 점검', description: '후보 빌드 확인', visibility: 'private' };
    const members = [{ userId: 4, name: '도윤', role: 'QA' }, { userId: 5, name: '지민', disabled: true }];
    const draw = (props) => renderToStaticMarkup(React.createElement(RoomInfoRows, { info, members, memberCount: 2, ...props }));
    const html = draw({ counts: { threads: 3, acts: 0 }, onMembers: noop, onMember: noop, onInvite: noop, onSettings: noop, onThreads: noop, onActs: noop, onFiles: noop, onBookmarks: noop, onGuide: noop, pins: { n: 2, open: noop }, muted: true, onMuted: noop });
    assert.match(html, /<h2>배포 점검<\/h2><p>비공개 채널\u00a0· 구성원 2명<\/p><\/div><p class="ri-about">후보 빌드 확인<\/p>/);
    assert.match(html, /<span class="nav-title">구성원<\/span><\/span><span class="nav-value">2<\/span>/);
    assert.deepEqual([...html.matchAll(/class="ri-face[^"]*" aria-label="([^"]+)"/g)].map((m) => m[1]), ['도윤 프로필 보기', '지민 프로필 보기', '사람 초대']);
    const rows = [...html.matchAll(/<span class="nav-title">([^<]+)<\/span><\/span>(?:<span class="nav-value">([^<]*)<\/span>)?/g)].map((m) => [m[1], m[2] || '']);
    assert.deepEqual(rows.filter(([name]) => name !== '알림'), [['구성원', '2'], ['사진·파일·링크', ''], ['공지', '2'], ['스레드', '3'], ['투표·게임', '없음'], ['북마크', ''], ['봇 지침', ''], ['채널 설정', '']]);
    // 알림은 켜고 끄는 스위치 하나(Mac 과 같은 말, 덧붙는 안내 없음)
    assert.equal((html.match(/role="switch"/g) || []).length, 1);
    assert.doesNotMatch(html, /role="switch"[^>]*checked=/, '끈 알림');
    assert.match(draw({ muted: false, onMuted: noop }), /role="switch"[^>]*checked=""/);
    assert.doesNotMatch(html, /계속 알려요/);
    // 더 지난 메시지가 남았으면 받아 둔 만큼만 센 수를 적지 않음
    const partial = draw({ counts: { threads: 3, acts: 0 }, more: true, onThreads: noop, onActs: noop });
    assert.doesNotMatch(partial, /nav-value/);
    // 볼 것이 없는 공지는 누를 수 없음
    assert.match(draw({ pins: { n: 0, open: noop } }), /<button[^>]+disabled=""[^>]*>[\s\S]*?공지[\s\S]*?없음/);
    const plain = renderToStaticMarkup(React.createElement(RoomInfoRows, { info }));
    assert.doesNotMatch(plain, /채널 설정|ri-face|nav-row/);
    // 다이렉트 메시지: 공개 범위·구성원 수 없음
    const dm = renderToStaticMarkup(React.createElement(RoomInfoRows, { info: { id: 3, title: '지민', dm: { userId: 5 } }, memberCount: 2 }));
    assert.match(dm, /<h2>지민<\/h2><\/div>/);
    const people = renderToStaticMarkup(React.createElement(RoomMembers, { members, onProfile: noop }));
    assert.match(people, /aria-label="도윤 프로필 보기, QA"/);
    assert.match(people, /aria-label="지민 프로필 보기, 사용 중지"/);
  });
});

test('구성원 화면: 맨 위 사람 초대, 내 줄에만 역할 바꾸기(정하지 않았으면 그렇게 적음)', async () => {
  await withDetails(({ RoomMembers }) => {
    const members = [{ userId: 4, name: '도윤', role: 'QA' }, { userId: 5, name: '지민' }];
    const html = renderToStaticMarkup(React.createElement(RoomMembers, { members, userId: 5, onProfile: noop, onInvite: noop, onRole: noop }));
    assert.match(html, /<ul[^>]*><li><button type="button" class="sheet-person rd-invite">[\s\S]*?사람 초대/);
    assert.equal((html.match(/역할 바꾸기/g) || []).length, 1);
    assert.match(html, /aria-label="지민 프로필 보기, 정하지 않음"[\s\S]*?역할 바꾸기/);
    const plain = renderToStaticMarkup(React.createElement(RoomMembers, { members, userId: 5, onProfile: noop }));
    assert.doesNotMatch(plain, /역할 바꾸기|사람 초대|정하지 않음/);
  });
});

test('정보는 방 위로 밀려 들어오는 화면(PushedScreen): 뒤로·Android 뒤로로 닫히고, 구성원·스레드·사진·파일·링크·투표·게임은 한 겹 더 들어가는 화면', () => {
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /<Sheet open=\{open && !inviteOpen\}/);
  assert.match(src, /<PushedScreen open=\{open\} title=\{title\} onBack=\{onClose\} onPull=\{denied \? null : pullDetails\} className="room-info">/);
  for (const page of ['members', 'pins', 'threads', 'files', 'acts']) assert.match(src, new RegExp(`<PushedScreen open=\\{sub\\('${page}'\\)\\}`), page);
  assert.match(src, /<MyRoleRow [^>]*bare \/>/, '내 역할은 줄 → 시트');
  const parts = readFileSync(new URL('../src/ui/parts.jsx', import.meta.url), 'utf8');
  assert.match(parts, /role="dialog" aria-modal="true" aria-label=\{title\}/);
  assert.match(parts, /<Header title=\{title\} onBack=\{onBack\} right=\{right\} backClose \/>/);
  assert.match(parts, /className="bar-back" size=\{24\} close=\{backClose\}/, 'Android 뒤로(closeModal)는 [data-close] 뒤로 단추를 눌러요');
});

test('모아 둔 목록: 잠기거나 가린 글은 빼고, 사진과 파일을 나누고, 올린 사람과 메시지 번호를 지녀요', async () => {
  await withShelf(({ shelfOf }) => {
    const at = (id) => ({ id, authorName: '도윤', createdAt: '2026-11-29T09:00:00Z' });
    const shelf = shelfOf([
      { ...at(1), meta: { files: [{ id: 'f1', name: '일정.pdf', size: 2048 }, { id: 'f2', name: '사진.png', mime: 'image/png' }] }, body: '(https://example.com/help) 보세요' },
      { ...at(2), kind: 'chat', meta: { poll: { question: '회의 시간', options: [] } } },
      { ...at(3), kind: 'chat', meta: { ladder: { title: '커피 당번', players: ['도윤', '지민'] } } },
      { ...at(4), locked: true, meta: { files: [{ id: 'f3', name: '보호된 자료' }] } },
      { ...at(5), blockedByViewer: true, body: 'https://example.com/hidden' },
      { ...at(6), deleted: true, body: 'https://example.com/deleted' },
      { ...at(7), kind: 'chat', meta: { game: { type: 'omok', title: '점심 내기' } } },
    ], (k, v) => ko(k, v));
    assert.deepEqual(shelf.photo.map((x) => [x.name, x.msg.id, x.msg.authorName]), [['사진.png', 1, '도윤']]);
    assert.deepEqual(shelf.file.map((x) => [x.name, x.msg.id]), [['일정.pdf', 1]]);
    assert.deepEqual(shelf.link.map((x) => [x.url, x.msg.id]), [['https://example.com/help', 1]], '닫는 괄호는 주소가 아님');
    assert.deepEqual(shelf.act.map((x) => [x.title, x.msg.id]), [['점심 내기', 7], ['커피 당번', 3], ['회의 시간', 2]]);
  });
});

test('동영상은 사진과 함께: 격자와 최근 줄에 재생 표시와 함께 나오고 파일에는 없어요. 누르면 내려받지 않고 보기 화면으로(S2M-10)', async () => {
  await withShelf(({ default: RoomShelf, Photo, shelfOf }, { I18nProvider, setLocale }) => {
    const m = { id: 1, authorName: '도윤', createdAt: '2026-11-29T09:00:00Z', meta: { files: [{ id: 'f1', name: 'IMG_1.MOV', mime: 'video/quicktime', size: 2048 }, { id: 'f2', name: '사진.png', mime: 'image/png' }, { id: 'f3', name: '일정.pdf' }] } };
    const shelf = shelfOf([m], (k, v) => ko(k, v));
    assert.deepEqual([shelf.photo.map((x) => x.id), shelf.file.map((x) => x.id)], [['f1', 'f2'], ['f3']]);
    setLocale('ko');
    const draw = (el) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, el));
    const item = shelf.photo[0];
    const cell = draw(React.createElement(Photo, { item, room: {}, roomId: 1, onOpen: noop }));
    assert.match(cell, /^<button type="button" class="shelf-photo film" data-post="1" data-shot="1:f1" aria-label="동영상 IMG_1\.MOV, 도윤[^"]*, 재생"><span class="video-play"/);
    const all = draw(React.createElement(RoomShelf, { room: {}, roomId: 1, shelf, onLoadOlder: noop, onJump: noop, onFile: noop }));
    assert.match(all, /<span class="shelf-photo film"/, '전체 목록의 작은 그림');
    assert.match(all, /사진·동영상<\/span>/);
    assert.doesNotMatch(all, />MOV</);
  });
});

test('달마다 나누기와 주소 줄: 새 것부터 달이 바뀔 때 나누고, 주소는 도메인부터', async () => {
  await withShelf(({ byMonth, linkText }) => {
    const x = (id, createdAt) => ({ id, msg: { id, createdAt } });
    const out = byMonth([x(3, '2024-12-05T09:00:00Z'), x(2, '2024-12-01T09:00:00Z'), x(1, '2024-11-20T09:00:00Z')]);
    assert.deepEqual(out.map(([name, items]) => [name, items.map((i) => i.id)]), [['2024년 12월', [3, 2]], ['2024년 11월', [1]]]);
    assert.equal(linkText('https://www.example.com/guide/'), 'example.com/guide');
    assert.equal(linkText('https://example.com/%EA%B0%80?q=1'), 'example.com/가?q=1');
    assert.equal(linkText('그냥 글'), '그냥 글');
  });
});

test('사진·파일·링크 화면: 없을 때만 없다고 하고, 더 지난 글이 남았거나 못 읽었으면 그렇게 말해요(ko·en)', async () => {
  await withShelf(({ default: RoomShelf, OlderEnd }, { I18nProvider, setLocale }) => {
    const none = { photo: [], file: [], link: [], act: [] };
    const draw = (locale, el) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)).replaceAll('&#x27;', "'").replaceAll('&amp;', '&'); };
    const shelf = (props) => React.createElement(RoomShelf, { room: {}, roomId: 1, shelf: none, onLoadOlder: noop, onJump: noop, onFile: noop, ...props });
    try {
      for (const [locale, dict] of [['ko', ko], ['en', en]]) {
        const empty = draw(locale, shelf({ hasMore: false }));
        assert.ok(empty.includes(dict('mobile.shelf.none.all')), empty);
        assert.deepEqual([...empty.matchAll(/class="chat-chip-name">([^<]+)</g)].map((m) => m[1]), ['all', 'photo', 'file', 'link'].map((k) => dict(`mobile.shelf.tab.${k}`)));
        const acts = draw(locale, shelf({ only: 'act', hasMore: false }));
        assert.ok(acts.includes(dict('mobile.shelf.none.act')));
        assert.doesNotMatch(acts, /chat-chip/, '투표·게임은 칩 없이 그 목록만');
        const finding = draw(locale, shelf({ hasMore: true, loadingOlder: true }));
        // 이어 읽는 동안은 도는 표시만(0.3초 뒤에). '찾는 중' 글도, 누르게 하는 [더 찾기]도 없어요(D-24)
        assert.match(finding, /class="shelf-end" role="status"/);
        assert.ok(!finding.includes(dict('mobile.shelf.none.all')) && !/shelf-end.*<button/.test(finding));
        const failed = draw(locale, React.createElement(OlderEnd, { hasMore: true, loading: false, error: 'x', count: 0, onMore: noop }));
        // 다시 하기(D-23): 보일 것이 없으면 가운데 글 + 글자 단추, 다른 내용이 있으면 한 줄 + 오른쪽 끝 ↻(줄 전체가 한 단추). 그림과 글자를 함께 쓰지 않음
        assert.match(failed, /class="load-fail" role="alert"/);
        assert.ok(failed.includes(dict('mobile.shelf.failed')) && failed.includes(`<span class="retry-label">${dict('common.retry')}</span>`) && !failed.includes('<svg'), failed);
        const row = draw(locale, React.createElement(OlderEnd, { hasMore: true, loading: false, error: 'x', count: 3, onMore: noop }));
        assert.match(row, /<button type="button" class="fail-row">/);
        assert.equal(row.match(/<button/g).length, 1);
        assert.ok(row.includes(`<span class="fail-row-text">${dict('mobile.shelf.failed')}</span>`) && row.includes('<svg') && row.includes(`<span class="sr-only">${dict('common.retry')}</span>`), row);
        if (locale === 'en') assert.ok(!/[가-힣]/.test(empty + acts + finding + failed + row));
      }
      assert.equal(draw('ko', React.createElement(OlderEnd, { hasMore: false, count: 3, onMore: noop })), '');
    } finally { setLocale('ko'); }
  });
});

test('D-23 채널 정보·구성원·사진의 실패: 맨 위 띠가 아니라 그 자리에서 말하고, 누르는 동안 글과 단추가 제자리에 있어요', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const details = read('../src/ui/RoomDetails.jsx');
  assert.doesNotMatch(details, /useScreenFail|<LoadFailed/);
  assert.match(details, /const reload = \(\) => load\(true\)\.catch\(\(e\) => setReadError\(e \|\| new Error\(\)\)\);/, '다시 읽는 동안 실패 글을 지우지 않음');
  assert.match(details, /denied \? <LoadFail className="whole" error=\{\{ denied: true \}\} text=\{readError\} \/>/, '다시 해도 같은 것은 단추 없이');
  assert.match(details, /!info && !loading && readError \? <LoadFail className="whole" error=\{readError\} onRetry=\{reload\} \/>/);
  assert.match(details, /info && readError \? <div className="room-details-prefs"><FailRow above later error=\{readError\} text=\{t\('mobile\.details\.stale'\)\} onRetry=\{reload\} \/><\/div>/);
  const members = read('../src/ui/RoomMembers.jsx');
  assert.match(members, /<MoreRow as="li" loading=\{pages\.loading && pages\.started\} failed=\{pages\.failed\} error=\{pages\.error\} text=\{t\('room\.members\.moreFailed'\)\} onMore=\{pages\.more\} \/>/);
  const shelf = read('../src/ui/RoomShelf.jsx');
  assert.match(shelf, /if \(!mime\) \{ setFailed\('never'\); return; \}/, '이 폰이 그릴 수 없는 그림은 ↻ 없이 그림 표시(누르면 보기 화면)');
  assert.match(shelf, /retry \? \(down \? null : <span className="picture-retry-disc"/, '끊겨 있으면 단추 없이 기다림');
  assert.match(shelf, /if \(retry\) \{ if \(!down\) void again\(\); return; \} haptic\('tap'\); onOpen\(pic\?\.blob\);/);
});

test('지난 글을 보다가 연 채널 정보: 비어 있는 모음을 가장 새 글로 채워 최근 사진과 수가 보여요(이미 있거나 끝까지 읽었으면 다시 받지 않음)', async () => {
  await withDetails(({ needsLatest }) => {
    assert.equal(needsLatest({ list: [], more: true }, true), true);
    assert.equal(needsLatest({ list: [], more: true }, false), false, '방 화면의 글을 이어 씀');
    assert.equal(needsLatest({ list: [{ id: 3 }], more: true }, true), false);
    assert.equal(needsLatest({ list: [], more: false }, true), false, '글이 없는 채널');
  });
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  assert.match(src, /const wantLatest = open && active && !!data && needsLatest\(coll, gap \|\| isOld\(\)\);\n\s*useEffect\(\(\) => \{ if \(wantLatest\) void loadOlderCollection\(\); \}, \[wantLatest, round\]\)/);
});

test('이어진 구간만 모아요: 겹치지 않는 새 구간은 바꾸고, 지난 글 둘레를 볼 때는 섞지 않아요', async () => {
  await withDetails(({ joinCollection }) => {
    const m = (...ids) => ids.map((id) => ({ id }));
    const ids = (c) => [c.list.map((x) => x.id), c.more];
    const start = { list: [], more: true };
    const a = joinCollection(start, m(10, 11, 12), { more: true });
    assert.deepEqual(ids(a), [[10, 11, 12], true]);
    assert.deepEqual(ids(joinCollection(a, m(11, 12, 13), { more: true })), [[10, 11, 12, 13], true]);
    // 이 화면이 더 지난 글까지 다 받았으면(more: false) 방 화면의 구간이 그보다 새것이어도 그대로
    const whole = { list: m(1, 2, 10, 11), more: false };
    assert.deepEqual(ids(joinCollection(whole, m(10, 11, 12), { more: true })), [[1, 2, 10, 11, 12], false]);
    assert.deepEqual(ids(joinCollection(a, m(90, 91), { more: true })), [[90, 91], true], '사이가 비면 새 구간');
    assert.equal(joinCollection(a, m(3, 4), { more: true, gap: true }), a, '지난 글 둘레는 섞지 않음');
    assert.deepEqual(ids(joinCollection(start, [], { more: false })), [[], false]);
  });
});

test('지난 쪽을 읽는 사이 방 화면의 구간이 바뀌면 그 쪽은 넣지 않아요(가운데가 비지 않게)', async () => {
  await withDetails(({ joinCollection, joinOlder }) => {
    const m = (...ids) => ids.map((id) => ({ id }));
    const ids = (c) => [c.list.map((x) => x.id), c.more];
    const now = { list: m(50, 51), more: true };
    assert.deepEqual(ids(joinOlder(now, 50, { messages: m(40, 41), hasMore: true })), [[40, 41, 50, 51], true]);
    assert.deepEqual(ids(joinOlder(now, 50, { messages: m(1), hasMore: false })), [[1, 50, 51], false]);
    const moved = joinCollection(now, m(90, 91), { more: true });
    assert.equal(joinOlder(moved, 50, { messages: m(40, 41), hasMore: true }), moved);
    assert.deepEqual(ids(joinOlder({ list: [], more: true }, undefined, { messages: m(90, 91), hasMore: true })), [[90, 91], true], '비어 있으면 가장 새 쪽');
  });
});

test('전에 읽어 둔 것은 방 화면의 글과 이어질 때만 이어 쓰고, 가장 새 것부터 정한 수만 기억해요', () => {
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  assert.match(src, /useState\(\(\) => joinCollection\(\(!gap && recallRead\(roomId\)\) \|\| EMPTY, messages, \{ more: hasMore, gap \}\)\)/);
  assert.match(src, /const list = coll\.list\.slice\(-KEEP\);[^\n]*\n\s*keepRead\(roomId, \{ list, more: coll\.more \|\| list\.length < coll\.list\.length \}/);
  assert.match(src, /setColl\(EMPTY\);\n\s*rereading\.current = null;\n\s*behind\.current = false;\n\s*forgetRead\(roomId\);/); // 볼 수 없게 되면 기억도 지움
});

test('채널 정보: 방 화면이 갖고 있지 않은 지난 글도 차단·삭제·고침·답글을 바로 따라가요', async () => {
  await withVite(async (vite) => {
    const { updateCollection } = await vite.ssrLoadModule('/src/ui/RoomDetails.jsx');
    const { shelfOf } = await vite.ssrLoadModule('/src/ui/RoomShelf.jsx');
    const m = (id, authorId, extra = {}) => ({ id, roomId: 7, authorId, authorName: '가온', bodyRev: 1, createdAt: '2026-12-01T01:00:00Z', kind: 'user', body: '', meta: {}, ...extra });
    const coll = { more: false, list: [
      m(1, 5, { meta: { files: [{ id: 91, name: '현장.png', type: 'image/png', size: 10 }] }, thread: { count: 2 } }),
      m(2, 5, { body: 'https://example.com/a' }), m(3, 6, { body: 'https://example.com/b' })] };
    const at = { roomId: 7, userId: 4, latest: { messages: [], more: true, gap: false } };
    const seen = (c) => { const s = shelfOf(c.list, (k) => k); return [s.photo.length, s.link.map((x) => x.url)]; };
    assert.deepEqual(seen(coll), [1, ['https://example.com/b', 'https://example.com/a']]);

    const block = { type: 'blocks.changed', userId: 4, blockedUserIds: [5] };
    const hidden = updateCollection(coll, block, at);
    assert.deepEqual(seen(hidden), [0, ['https://example.com/b']], '차단하면 사진과 링크가 바로 사라짐');
    assert.equal(updateCollection(coll, { ...block, userId: 9 }, at), coll, '남의 차단은 상관없음');
    assert.equal(updateCollection(coll, block, { ...at, dm: true }), coll, '다이렉트 메시지는 지난 글이 그대로');
    assert.equal(updateCollection(hidden, block, at), hidden, '바뀐 것이 없으면 다시 그리지 않음');
    // 차단을 풀면 가려 둔 자리를 방 화면의 글부터 다시 모아요(나머지는 이어 읽기)
    const back = updateCollection(hidden, { ...block, blockedUserIds: [] }, { ...at, latest: { messages: coll.list.slice(1), more: true, gap: false } });
    assert.deepEqual([seen(back), back.more], [[0, ['https://example.com/b', 'https://example.com/a']], true]);

    assert.deepEqual(seen(updateCollection(coll, { type: 'account.cache.removed', authors: [5] }, at)), [0, ['https://example.com/b']], '지워진 계정의 글');
    assert.deepEqual(updateCollection({ ...coll, more: true }, { type: 'room.cleared', roomId: 7, fromId: 2 }, at), { list: [coll.list[2]], more: false }, '다른 기기에서 나간 다이렉트 메시지');
    assert.equal(updateCollection(coll, { type: 'room.cleared', roomId: 8, fromId: 2 }, at), coll);
    const event = (event, data, roomId = 7) => ({ type: 'event', roomId, event, data });
    assert.deepEqual(seen(updateCollection(coll, event('message.updated', m(1, 5, { deleted: true, bodyRev: 2 })), at)), [0, ['https://example.com/b', 'https://example.com/a']], '지운 글');
    assert.deepEqual(seen(updateCollection(coll, event('message.updated', m(2, 5, { body: 'https://example.com/c', bodyRev: 2 })), at))[1], ['https://example.com/b', 'https://example.com/c'], '고친 글');
    assert.equal(updateCollection(coll, event('message.updated', m(1, 5, { deleted: true, bodyRev: 2 }), 8), at), coll, '다른 채널');
    assert.equal(updateCollection(coll, event('message.created', m(9, 6, { threadId: 1, threadRoot: { id: 1, thread: { count: 3 } } })), at).list[0].thread.count, 3, '답글 수');
    assert.equal(updateCollection(coll, event('message.created', m(9, 6)), at), coll, '새 글은 방 화면이 넘겨줌');
  });
  const src = readFileSync(new URL('../src/ui/RoomDetails.jsx', import.meta.url), 'utf8');
  assert.match(src, /collectionRequest\.current \+= 1; setCollectionLoading\(false\); \} \/\/ 가리기 전에 보낸 요청의 답은 쓰지 않아요/);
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
    const letters = [...html.matchAll(/class="avatar lg[^"]*"[^>]*>([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(letters, ['관', '서', '직', '도']);
  });
});


test('구성원의 봇 한마디: 별칭이 있으면 별칭, 플랫폼, 부를 수 있는지(Mac 구성원 줄과 같은 말). 줄에는 그림만, 글은 화면 읽기와 프로필에', async () => {
  await withVite(async (vite) => {
    const { memberBotText } = await vite.ssrLoadModule('/src/ui/RoomMembers.jsx');
    const t = (k, v) => ko(k, v);
    assert.equal(memberBotText({ name: '도윤', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미', botOthersOff: true }, t), '도우미 · Claude Code · 부를 수 있음'); // 옛 서버의 botOthersOff 는 보지 않음
    assert.equal(memberBotText({ name: '지민', ai: 'claude', aiMentionStatus: 'online' }, t), '지민님의 봇 · Claude Code · 부를 수 있음');
    // 프로필: 이름이 바로 위에 있어 "지민님의 봇"은 되풀이하지 않고, 따로 지은 이름은 적어요
    assert.equal(memberBotText({ name: '지민', ai: 'claude', aiMentionStatus: 'online' }, t, { short: true }), 'Claude Code · 부를 수 있음');
    assert.equal(memberBotText({ name: '도윤', ai: 'claude', aiMentionStatus: 'online', botAlias: '도우미' }, t, { short: true }), '도우미 · Claude Code · 부를 수 있음');
    for (const m of [{ name: '하준', ai: 'none' }, { name: '하준' }, { name: '민서', ai: 'claude', disabled: true }, null]) assert.equal(memberBotText(m, t), '');
  });
  const profile = readFileSync(new URL('../src/ui/Profile.jsx', import.meta.url), 'utf8');
  assert.match(profile, /memberBotText\(\{ \.\.\.person, name: u\.name \}, t, \{ short: true \}\)/);
  assert.match(profile, /t\('mobile\.profile\.inChannel'\)/);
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
      assert.doesNotMatch(html, /role="switch"/);
    }
  });
  // 공개 범위를 바꾸는 곳은 채널 설정 하나(U-096): 정보 화면에는 공개 범위 스위치·확인 시트가 없고, 채널 설정에 확인 시트가 그대로
  assert.doesNotMatch(src, /publicAsk/);
  assert.equal((src.match(/<Switch /g) || []).length, 1, '스위치는 알림 하나');
  assert.match(readFileSync(new URL('../src/ui/RoomSettings.jsx', import.meta.url), 'utf8'), /title=\{t\('room\.dlg\.visPublicAsk'\)\}/);
});

test('투표·게임: 빈 투표 질문·사다리 제목은 종류 이름으로 채워요(ko·en)', async () => {
  await withShelf(({ default: RoomShelf, shelfOf }, { I18nProvider, setLocale }) => {
    const messages = [{ id: 2, kind: 'chat', authorName: 'A', createdAt: '2026-11-29T09:00:00Z', meta: { poll: { question: '', options: [] } } }, { id: 3, kind: 'chat', authorName: 'A', createdAt: '2026-11-29T09:00:00Z', meta: { ladder: { title: '', players: ['A', 'B'] } } }];
    const names = (locale) => {
      setLocale(locale);
      const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(RoomShelf, { only: 'act', room: {}, roomId: 1, shelf: shelfOf(messages, (k, v) => (locale === 'ko' ? ko : en)(k, v)), onLoadOlder: noop, onJump: noop, onFile: noop })));
      return [...html.matchAll(/class="shelf-name">([^<]*)</g)].map((m) => m[1]);
    };
    try {
      for (const locale of ['ko', 'en']) {
        const rows = names(locale);
        assert.equal(rows.length, 2);
        assert.ok(rows.every((x) => x.trim()), JSON.stringify(rows));
        if (locale === 'en') assert.ok(!/[가-힣]/.test(rows.join('')), rows.join());
      }
    } finally { setLocale('ko'); }
  });
});

test('파일 줄 앞의 종류는 네 글자까지만 글자로 적고, 네모와 같은 비율로 커져 테두리를 넘지 않는다', async () => {
  await withShelf(({ extOf }) => {
    const of = (list) => list.map((name) => extOf(name) || '그림');
    assert.deepEqual(of(['점검표.docx', '회의.HWPX', '묶음.tar.gz', '예산.numbers', '안내.pages', '메모', '기록.최종', '끝점.', '']),
      ['DOCX', 'HWPX', 'GZ', '그림', '그림', '그림', '그림', '그림', '그림']);
  });
  const css = readFileSync(new URL('../src/ui/roomShelf.css', import.meta.url), 'utf8');
  assert.match(css, /\.shelf-tile \{[^}]*width: var\(--shelf-tile\); height: var\(--shelf-tile\);[^}]*font-size: calc\(var\(--shelf-tile\) \* \.275\);[^}]*-webkit-text-size-adjust: 100%;/, '글자만 키우는 설정에도 네모 안에');
  assert.match(css, /\.shelf-row \+ \.shelf-row::before \{[^}]*left: calc\(var\(--shelf-tile\) \+ var\(--sp-3\)\);/, '구분선은 제목이 시작하는 곳부터');
});

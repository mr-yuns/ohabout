// 홈의 세션 목록 계산(src/lib/soloList.js): 검색·플랫폼·보관 거르기, 탭별 묶기(전체는 Claude·Codex 묶음), 보관된 세션 묶음, 접기·더 보기,
// 선택 모드(클릭·Shift 범위), 보관·삭제의 확인 글과 결과 글. 자료는 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUP_ROWS, agentAnsweredText, agentHistoryItems, agentSubject, countText, filterSessions, folderName, groupSessions, listItems, manageAsk, manageBlock, manageResult, navTarget, pickBlock, pickRange, pickToggle, sessionItems, sessionMenuItems, sessionName, sessionNote, stopsOf, stopsWork, undoResult } from '../src/lib/soloList.js';
import { subjectJosa } from '../src/lib/format.js';
import { readKoSource } from './koSource.mjs';

const row = (key, ai, name, cwd, at, extra = {}) => ({ key, ai, id: key, name, cwd, at, ...extra });
const rows = [
  row('a', 'claude', '결제 오류 조사', '/Users/me/work/pay', 50),
  row('b', 'codex', '로그 수집기', '/Users/me/work/logs', 90),
  row('c', 'claude', 'README 정리', '/Users/me/work/pay', 70),
  row('d', 'claude', '폴더 모름', '', 99),
  row('e', 'codex', '주문 취소', '/Users/me/work/shop', 10, { channel: { roomId: 3, title: '주문 취소 개선', dm: false } }),
];

test('거르기: 이름·폴더·대화 이름으로 검색하고(낱말 모두 포함, 대소문자 무시) 플랫폼으로 거릅니다', () => {
  assert.deepEqual(filterSessions(rows, { query: 'pay' }).map((r) => r.key), ['a', 'c']);
  assert.deepEqual(filterSessions(rows, { query: '오류  PAY' }).map((r) => r.key), ['a']);
  assert.deepEqual(filterSessions(rows, { query: '개선' }).map((r) => r.key), ['e']);
  assert.deepEqual(filterSessions(rows, { ai: 'codex' }).map((r) => r.key), ['b', 'e']);
  assert.deepEqual(filterSessions(rows, { ai: 'codex', query: 'logs' }).map((r) => r.key), ['b']);
  assert.equal(filterSessions(rows, { query: '없는 말' }).length, 0);
  assert.equal(filterSessions(null).length, 0);
});

test('묶기: 폴더별로, 가장 최근에 쓴 폴더가 위, 묶음 안도 최근순, 폴더를 모르는 세션은 맨 끝', () => {
  const g = groupSessions(rows);
  assert.deepEqual(g.map((x) => x.cwd), ['/Users/me/work/logs', '/Users/me/work/pay', '/Users/me/work/shop', '']);
  assert.deepEqual(g[1].rows.map((r) => r.key), ['c', 'a']);
  assert.equal(g[1].at, 70);
  assert.deepEqual(folderName('/Users/me/work/pay/', '/Users/me'), { name: 'pay', path: '~/work/pay' });
  assert.deepEqual(folderName('/Users/meow/x', '/Users/me'), { name: 'x', path: '/Users/meow/x' });
  assert.deepEqual(folderName('', '/Users/me'), { name: '', path: '' });
  assert.deepEqual(folderName('/', '/Users/me'), { name: '/', path: '/' });
});

test('줄 목록: 접은 폴더는 머리 줄만, 세션이 많은 폴더는 처음 몇 개와 더 보기, 고른 세션이 뒤에 있으면 펼침, 검색 중에는 모두', () => {
  const many = Array.from({ length: 12 }, (_, i) => row(`k${i}`, 'claude', `세션 ${i}`, '/w/big', 100 - i));
  const g = groupSessions([...many, row('z', 'codex', '하나', '/w/small', 1)]);
  const items = listItems(g);
  assert.deepEqual(items.map((x) => x.type), ['group', ...Array(GROUP_ROWS).fill('row'), 'more', 'group', 'row']);
  assert.deepEqual([items[0].count, items[0].open, items[GROUP_ROWS + 1].rest], [12, true, 12 - GROUP_ROWS]);
  assert.equal(listItems(g, { more: new Set(['/w/big']) }).filter((x) => x.type === 'row').length, 13);
  assert.deepEqual(listItems(g, { closed: new Set(['/w/big']) }).map((x) => x.type), ['group', 'group', 'row']);
  assert.equal(listItems(g, { selected: 'k9' }).filter((x) => x.type === 'more').length, 0);
  assert.equal(listItems(g, { closed: new Set(['/w/big']), all: true }).filter((x) => x.type === 'row').length, 13);
  // 하나만 더 있으면 더 보기 줄 대신 그대로 보임
  const six = groupSessions(many.slice(0, GROUP_ROWS + 1));
  assert.equal(listItems(six).filter((x) => x.type === 'more').length, 0);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
});

test('키보드 이동: ↑↓·Home·End 로 줄 사이, 묶음 머리에서 ← 접기·→ 펴기(펼쳐져 있으면 첫 세션으로), 세션 줄에서 ← 묶음 머리로', () => {
  const at = (key, extra) => navTarget({ key, index: 2, count: 5, kind: 'row', groupIndex: 0, ...extra });
  assert.deepEqual(at('ArrowDown'), { focus: 3 });
  assert.deepEqual(at('ArrowUp'), { focus: 1 });
  assert.deepEqual(at('Home'), { focus: 0 });
  assert.deepEqual(at('End'), { focus: 4 });
  assert.deepEqual(at('ArrowDown', { index: 4 }), { focus: 4 });
  assert.deepEqual(at('ArrowLeft'), { focus: 0 });
  assert.equal(at('ArrowRight'), null);
  assert.deepEqual(at('ArrowLeft', { kind: 'group', open: true }), { toggle: true });
  assert.equal(at('ArrowLeft', { kind: 'group', open: false }), null);
  assert.deepEqual(at('ArrowRight', { kind: 'group', open: false }), { toggle: true });
  assert.deepEqual(at('ArrowRight', { kind: 'group', open: true }), { focus: 3 });
  assert.equal(at('a'), null);
  assert.equal(navTarget({ key: 'ArrowDown', index: -1, count: 3, kind: 'row' }), null);
});

test('줄의 이름·도움말·요약 글', () => {
  assert.equal(sessionName({ name: ' 이름 ' }), '이름');
  assert.equal(sessionName({ name: '', fresh: true }), '새 작업');
  assert.equal(sessionName({}), '이름 없는 작업');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.match(sessionNote(rows[4]), /‘주문 취소 개선’ 채널의 작업 공간에서 사용 중이에요\.$/);
  assert.match(sessionNote({ elsewhere: true }), /Claude Code에서도 열려 있어/);
  assert.equal(sessionNote({ busy: true }), '에이전트가 일하고 있어요.');
  assert.equal(sessionNote({}), '');
});

test('홈 화면: 대화는 공통 부품(AiChat)과 홈 세션 통로(soloAi)로 그리고, 대화 전용 기능(대화에 공유·질문·작업 흐름)은 넘기지 않음', async () => {
  const { readFileSync } = await import('node:fs');
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.ok(home.includes("from './AiChat.jsx'") && home.includes('soloAi(skey)'));
  const chat = home.slice(home.indexOf('<AiChat'), home.indexOf('/>', home.indexOf('top={((blocked')));
  assert.ok(chat.length > 0 && !/\bchannel=|\bprefill=|ShareBox|onShare/.test(chat));
  // 옛 홈의 구획(안 읽은 채널·즐겨찾기·최근 채널·인사)은 없음
  for (const t of ['unreadRooms', 'recentRooms', 'favoriteRooms', 'homeGreeting', 'homeAiItems']) assert.ok(!home.includes(t), t);
});

test('화면 글: 말줄임을 쓰는 자리는 정해져 있고(목록 줄 이름은 한 줄, 2026-12-23 소유자 확정) 그 자리의 전체 글은 말풍선으로', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readKoSource(new URL('../src/home.css', import.meta.url), 'utf8');
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  // 세션·폴더 이름에는 말줄임을 쓰지 않습니다(연결한 모델 배지 .solo-ai.llm 은 그 모델을 없애며 뺐어요).
  assert.ok(!/\.solo-ai\.llm/.test(css));
  // 말줄임을 쓰는 자리: 목록 줄의 이름·둘째 줄 꼬리표(DM-114, 줄 높이가 모두 같음), 대화 머리 줄의 제목·폴더·브랜치(B2), 탭 묶음 이름, 작업 정보 칸의 한 줄들(확정 시안 20, 전체는 title), 빈 칸의 작업 줄, 공유 창에서 선택한 곳.
  // 폴더 묶음 머리(.solo-group-name)는 그대로 줄을 바꿔 다 보여요.
  assert.deepEqual([...css.matchAll(/^([^{}\n]+?) \{[^}]*text-overflow: ellipsis/gm)].map((m) => m[1]).sort(), ['.desk-pick-name', '.desk-pick-row > small', '.desk-tab-group .desk-tab-name', '.mcp-name', '.share-to-chip > b', '.share-to-sub', '.sinfo-fname b', '.sinfo-fname small', '.sinfo-line-t', '.sinfo-note > span', '.solo-branch > span', '.solo-folder-in > span', '.solo-row > .solo-ai > span', '.solo-row-name', '.solo-row-tags .solo-tag > span', '.solo-title-text']);
  assert.ok(!/line-clamp/.test(css));
  assert.match(css, /\.solo-group-name \{[^}]*overflow-wrap: anywhere;/);
  // 줄인 이름은 말풍선으로 전체를 읽고, 이름 고치기·메뉴 단추 이름에도 전체가 그대로 있음
  assert.match(home, /<span className="solo-row-name" title=\{name\}>\{name\}<\/span>/);
  assert.ok(!home.includes('…'));
  assert.match(home, /<Tip text=\{f\.path\}/);
  // 빈 새 대화는 폴더를 바꾸는 단추, 시작한 대화는 바꿀 수 없다는 말을 덧붙인 말풍선(둘 다 전체 경로)
  assert.match(home, /<Tip text="\{path\} · 첫 요청을 보내기 전까지 바꿀 수 있어요" className="solo-folder">/);
  assert.match(home, /<Tip text=\{started \? '\{path\} · 작업을 시작한 뒤에는 폴더를 바꿀 수 없어요' : folderFree && folderBlock \? `\$\{folder\.path\} · \$\{folderBlock\}` : folder\.path\} className="solo-folder">/);
  assert.ok(!readKoSource(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8').includes("}…`"));
});

test('폴더별 보기: 같은 폴더는 플랫폼이 달라도 한 묶음, 최근에 쓴 폴더부터. 보관한 작업은 맨 아래 한 묶음에 폴더별로(MA5a-09)', () => {
  const list = [row('a', 'claude', '하나', '/w/pay', 10), row('b', 'codex', '둘', '/w/pay', 40), row('c', 'claude', '셋', '/w/shop', 30), row('d', 'kiro', '넷', '', 90), row('x', 'claude', '보관한 것', '/w/pay', 5, { archived: true }), row('y', 'codex', '보관한 Codex', '/w', 6, { archived: true })];
  const all = sessionItems(list);
  assert.deepEqual(all.map((x) => (x.type === 'row' ? x.row.key : `${x.type}:${x.fold}:${x.count}`)), ['group:/w/pay:2', 'b', 'a', 'group:/w/shop:1', 'c', 'group::1', 'd', 'arch:archive:agents:2']);
  assert.ok(all.every((x) => x.type !== 'row' || !x.compact), '폴더 이름은 묶음 머리에만');
  const opened = sessionItems(list, { archOpen: new Set(['archive:agents']) });
  assert.deepEqual(opened.slice(7).map((x) => x.row?.key || x.fold), ['archive:agents', 'arch|/w', 'y', 'arch|/w/pay', 'x']);
  assert.equal(new Set(opened.map((x) => x.id)).size, opened.length);
  // 접으면 머리만. 보관한 작업 안의 같은 폴더는 따로 접힘
  assert.deepEqual(sessionItems(list, { closed: new Set(['/w/pay']), archOpen: new Set(['archive:agents']) }).map((x) => x.row?.key || x.fold), ['/w/pay', '/w/shop', 'c', '', 'd', 'archive:agents', 'arch|/w', 'y', 'arch|/w/pay', 'x']);
  assert.deepEqual(filterSessions(list, { archived: true }).map((r) => r.key), ['x', 'y']);
  assert.equal(filterSessions(list, { archived: false }).length, 4);
  // 폴더 묶음의 [모두 보관]·[모두 삭제]는 보이는 묶음과 같은 범위(플랫폼으로 거르지 않았으면 모든 플랫폼)
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /onManage\(action, it\.rows, \{ scope: \{ tab, agent, query: '', archived, folder: it\.cwd, skipPinned: !archived \} \}\)/);
  assert.deepEqual(navTarget({ key: 'ArrowLeft', index: 0, count: 3, kind: 'ai', open: true }), { toggle: true });
  assert.deepEqual(navTarget({ key: 'ArrowRight', index: 0, count: 3, kind: 'arch', open: false }), { toggle: true });
});

test('고정한 세션은 목록 맨 위에 한 번만 보이고, 플랫폼 검색과 보관·대화 규칙을 따른다', () => {
  const pinned = row('pin', 'claude', '자주 쓰는 세션', '/w', 1, { pinned: true });
  const normal = row('normal', 'claude', '일반 세션', '/w', 2);
  const other = row('other', 'codex', 'Codex 고정', '/w2', 3, { pinned: true });
  const linked = row('linked', 'claude', '작업 세션', '/w3', 4, { pinned: true, channel: { roomId: 4, title: '팀' } });
  const archived = row('arch', 'claude', '보관 세션', '/w4', 5, { pinned: true, archived: true });
  const all = sessionItems([pinned, normal, other, linked, archived]);
  assert.deepEqual(all.slice(0, 5).map((x) => x.type === 'row' ? x.row.key : x.type), ['pinned', 'pin', 'other', 'linked', 'group']);
  assert.equal(all.filter((x) => x.type === 'row' && x.row.key === 'pin').length, 1);
  assert.equal(all.filter((x) => x.type === 'row' && x.row.key === 'linked').length, 1, '채널 작업 공간의 작업도 고정 영역에 한 번만');
  assert.deepEqual(agentHistoryItems([linked, normal]).slice(0, 2).map((x) => x.id), ['pinned', 'linked'], '최근순 보기도 같음');
  assert.equal(all.some((x) => x.type === 'row' && x.row.key === 'arch'), false, '보관 세션은 고정 영역에 없어야 함');
  const claude = sessionItems([pinned, normal]);
  assert.deepEqual(claude.slice(0, 2).map((x) => x.type === 'row' ? x.row.key : x.type), ['pinned', 'pin']);
  const pinMenu = sessionMenuItems({ key: 'pin', pinned: true, has: true }, { resume: { ok: true } });
  assert.equal(pinMenu.items[0].label, '작업 고정 해제');
  const normalMenu = sessionMenuItems({ key: 'normal', pinned: false, has: true }, { resume: { ok: true } });
  assert.equal(normalMenu.items[0].label, '작업 고정');
  const linkedMenu = sessionMenuItems({ key: 'linked', pinned: true, channel: { title: '팀' }, has: true, ai: 'claude' }, { resume: { ok: true } });
  assert.deepEqual(linkedMenu.items.filter((x) => x.disabled).map((x) => x.id), ['delete'], '채널 작업 공간의 작업: 삭제만 막고 나머지는 다른 작업과 같음');
  assert.ok(['pin', 'rename', 'fork', 'export', 'desktop', 'open', 'copy', 'archive'].every((id) => linkedMenu.items.some((x) => x.id === id)));
  assert.equal(sessionMenuItems({ key: 'linked', archived: true, channel: { title: '팀' }, has: true }, {}).items.find((x) => x.id === 'unarchive').disabled, false);
  const at = { key: 'linked', busy: true, repeats: 2, bgTasks: 1, channel: { title: '팀' } };
  assert.deepEqual([stopsWork(at, 'archive'), stopsWork(at, 'delete')], [false, true], '보관해도 작업 공간의 일은 멈추지 않으니 묻지 않음');
  assert.deepEqual(stopsOf([at], 'archive'), { work: false, jobs: 0, repeats: 0 });
  assert.deepEqual([manageBlock(at, { action: 'archive' }), pickBlock(at), !!manageBlock(at)], ['', '', true]);
});

test('고정 그룹 머리는 키보드 이동과 폴더 일괄 처리에서 일반 세션으로 섞이지 않는다', async () => {
  const { readFileSync } = await import('node:fs');
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /it\.type === 'day' \|\| it\.type === 'pinned'/);
  assert.match(home, /skipPinned: !archived/);
});

test('선택 모드: 누르면 더하고 빼고, Shift 는 기준부터 사이를 모두(선택할 수 없는 세션은 건너뜀)', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  const ok = (k) => k !== 'c';
  let st = pickToggle(null, 'a', ok);
  assert.deepEqual(st, { all: false, keys: ['a'], except: [], anchor: 'a' });
  st = pickRange(st, 'e', order, ok);
  assert.deepEqual([st.keys.sort(), st.anchor], [['a', 'b', 'd', 'e'], 'e']);
  st = pickToggle(st, 'b', ok);
  assert.deepEqual(st.keys.sort(), ['a', 'd', 'e']);
  assert.deepEqual(pickToggle(st, 'c', ok).keys.sort(), ['a', 'd', 'e'], '선택할 수 없는 세션');
  // 거꾸로 범위, 기준이 없으면 하나만
  assert.deepEqual(pickRange({ keys: [], anchor: 'd' }, 'b', order, ok).keys.sort(), ['b', 'd']);
  assert.deepEqual(pickRange({ keys: [], anchor: 'zz' }, 'b', order, ok).keys, ['b']);
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.match(manageBlock(rows[4]), /채널의 작업 공간에서 사용 중이라 삭제할 수 없어요/);
  assert.equal(manageBlock({ busy: true }), '', '일하는 중은 막지 않고 확인 창에서 알린 뒤 멈추고 정리');
  assert.match(manageBlock({ elsewhere: true }), /Claude 앱이나 Claude Code에서 닫은 뒤 삭제할 수 있어요/);
  assert.equal(manageBlock({ elsewhere: true }, { action: 'archive' }), '', '다른 앱에서 열린 세션도 보관은 함');
  assert.equal(manageBlock(rows[0]), '');
});

test('보관·삭제 확인 글: 질문 한 줄(개수와 플랫폼) + 보조 한 줄, 하나면 그 이름으로', async () => {
  const { splitConfirmTitle } = await import('../src/lib/confirmText.js');
  const claude149 = Array.from({ length: 149 }, (_, i) => row(`c${i}`, 'claude', `세션 ${i}`, '/w', i));
  // 질문 한 줄 + 꼭 필요할 때만 짧은 보조 한 줄(문구 길이 기준). 건너뛸 수 같은 세부는 결과 알림으로.
  assert.deepEqual(splitConfirmTitle(manageAsk('delete', claude149)), { q: '작업 149개를 삭제할까요?', sub: '되돌릴 수 없어요.' });
  assert.deepEqual(splitConfirmTitle(manageAsk('delete', [rows[0]], { name: '결제 오류 조사' })), { q: '‘결제 오류 조사’ 작업을 삭제할까요?', sub: '되돌릴 수 없어요.' });
  assert.deepEqual(splitConfirmTitle(manageAsk('archive', rows.slice(0, 3))), { q: '작업 3개를 보관할까요?', sub: 'Claude Code 작업은 이 목록에서만 숨겨요.' });
  assert.deepEqual(splitConfirmTitle(manageAsk('unarchive', [rows[1]])), { q: '작업 1개를 보관 해제할까요?', sub: '' });
  // 일하는 중인 세션: 하던 일이 멈춘다고 알림
  assert.deepEqual(splitConfirmTitle(manageAsk('archive', [rows[1]], { name: '결제', stops: { work: true } })), { q: '‘결제’ 작업을 보관할까요?', sub: '보관된 작업에서 꺼낼 수 있어요. 하던 일이 멈춰요.' });
  assert.match(manageAsk('archive', rows.slice(0, 3), { stops: { work: 2 } }), / 일하는 중인 작업 2개가 멈춰요\.$/);
  assert.match(manageAsk('archive', [{ ...rows[0], repeats: 2 }, { ...rows[1], repeats: 1 }]), / 되풀이 3개가 멈춰요\.$/);
  assert.equal(countText([]), '작업 0개');
});

test('일괄 처리 결과 글: 모두 했는지, N개 중 M개, 중지·건너뜀·실패 까닭', () => {
  assert.deepEqual(manageResult({ action: 'delete', total: 149, done: 149, ok: 149, skipped: {}, failed: 0 }), { text: '149개를 삭제했어요.', kind: '' });
  assert.equal(manageResult({ action: 'delete', total: 2999, done: 2999, ok: 2998, skipped: { elsewhere: 1 }, failed: 0 }).text, '2,998개를 삭제했어요. 1개는 다른 앱(Claude 앱·Claude Code)에서 열려 있는 작업이라 건너뛰었어요.');
  const r = manageResult({ action: 'archive', total: 10, done: 6, ok: 3, stopped: true, skipped: { channel: 1, busy: 1, elsewhere: 0, fresh: 0 }, failed: 1, reason: '없는 세션이에요. 다시 읽어 주세요.' });
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(r.text, '3개를 보관했어요. 멈춰서 4개는 남았어요. 1개는 채널이나 다이렉트 메시지에서 사용하는 작업이라 건너뛰었어요. 1개는 하던 일이 멈추지 않는 작업이라 건너뛰었어요. 1개는 하지 못했어요. 없는 세션이에요.');
  assert.equal(r.kind, 'error');
  assert.match(manageResult({ action: 'unarchive', total: 2, done: 2, ok: 2, skipped: {}, failed: 0 }).text, /^2개를 보관 해제했어요\.$/);
  assert.deepEqual(manageResult(null), { text: '', kind: '' });
  // 하나만 정리하다 건너뛰면 "0개를 삭제했어요." 대신 까닭만
  assert.equal(manageResult({ action: 'delete', total: 1, done: 1, ok: 0, skipped: { elsewhere: 1 }, failed: 0 }).text, '다른 앱(Claude 앱·Claude Code)에서 열려 있는 작업이라 삭제하지 못했어요.');
  // 하나만 정리하면 어느 작업인지 이름으로(MA5a-05), 하지 못했으면 "0개를 …했어요." 없이(MA5a-11)
  assert.equal(manageResult({ action: 'archive', total: 1, done: 1, ok: 1, skipped: {}, failed: 0 }, { name: '결제' }).text, '‘결제’ 작업을 보관했어요.');
  assert.deepEqual(manageResult({ action: 'delete', total: 1, done: 1, ok: 0, skipped: {}, failed: 1, reason: '없는 세션이에요. 다시 읽어 주세요.' }, { name: '결제' }), { text: '삭제하지 못했어요. 없는 세션이에요.', kind: 'error' });
  // 처음부터 뺀 것만 있을 때(폴더 묶음 전체가 다른 앱에서 열림)
  assert.equal(manageResult({ action: 'delete', total: 0, done: 0, ok: 0, skipped: { elsewhere: 2 }, failed: 0 }).text, '2개는 다른 앱(Claude 앱·Claude Code)에서 열려 있는 작업이라 건너뛰었어요.');
});

test('보관을 되돌린 결과: 다 되돌렸으면 조용히, 건너뛰거나 하지 못했으면 그 까닭', () => {
  const back = (over) => ({ action: 'unarchive', total: 2, done: 2, ok: 2, skipped: {}, failed: 0, ...over });
  assert.equal(undoResult(back()), null);
  assert.equal(undoResult(back({ skipped: { elsewhere: 0, busy: 0 } })), null);
  assert.equal(undoResult(null), null);
  const skipped = back({ ok: 1, skipped: { elsewhere: 1 } });
  assert.deepEqual(undoResult(skipped), manageResult(skipped));
  assert.match(undoResult(skipped).text, /건너뛰었어요\.$/);
  assert.equal(undoResult(skipped).kind, '');
  assert.equal(undoResult(back({ ok: 1, failed: 1 })).kind, 'error');
  // 두 화면의 [되돌리기]가 이 결과를 써요
  for (const f of ['../src/components/Home.jsx', '../../mobile/src/ui/RowActions.jsx']) {
    const src = readKoSource(new URL(f, import.meta.url), 'utf8');
    assert.match(src, /const left = undoResult\(/);
  }
});

test('Claude 보관은 ohabout 목록에서만 숨긴다고 알림, 대화에서 쓰는 세션은 따로 셈', async () => {
  const { splitConfirmTitle } = await import('../src/lib/confirmText.js');
  assert.deepEqual(splitConfirmTitle(manageAsk('archive', [{ ai: 'claude' }, { ai: 'codex' }])), { q: '작업 2개를 보관할까요?', sub: 'Claude Code 작업은 이 목록에서만 숨겨요.' });
  assert.deepEqual(splitConfirmTitle(manageAsk('archive', [{ ai: 'codex' }])), { q: '작업 1개를 보관할까요?', sub: '보관된 작업에서 꺼낼 수 있어요.' });
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(manageResult({ action: 'archive', total: 3, done: 3, ok: 1, skipped: { channel: 2 }, failed: 0 }).text, '1개를 보관했어요. 2개는 채널이나 다이렉트 메시지에서 사용하는 작업이라 건너뛰었어요.');
  assert.equal(manageResult({ action: 'archive', total: 1, done: 1, ok: 1, skipped: {}, failed: 0 }).text, '1개를 보관했어요.');
});

test('새 답변 이동은 읽지 않은 개인 대화만 순환하고 표시 중인 답을 다시 찾아갈 수 있습니다', async () => {
  const { nextUnreadReply } = await import('../src/lib/soloList.js');
  const a = { key: 'a', unreadReply: 'r1' }, b = { key: 'b', unreadReply: 'r2' };
  const rows = [{ key: 'seen' }, { key: 'old', archived: true, unreadReply: 'ro' }, a, { key: 'room', channel: {}, unreadReply: 'rc' }, b];
  assert.equal(nextUnreadReply(rows, null), a);
  assert.equal(nextUnreadReply(rows, { key: 'a', id: 'r1' }), b);
  assert.equal(nextUnreadReply(rows, { key: 'b', id: 'r2' }), a);
  assert.equal(nextUnreadReply([a], { key: 'a', id: 'r1' }), a);
  assert.equal(nextUnreadReply([{ ...b, unreadReply: null }], null), null);
});

test('세션 상태: 내 차례 > 일하는 중 > 실패 > 끝남 하나만, 말풍선 글은 기다리는 종류·오류 까닭 한 줄', async () => {
  const { forgetFailed, failNote, sessionStatus, waitKind, waitingSessions } = await import('../src/lib/soloList.js');
  assert.equal(waitKind({ choice: {} }), 'question');
  assert.equal(waitKind({ kind: 'plan' }), 'plan');
  assert.equal(waitKind({ tool: 'ExitPlanMode' }), 'plan');
  assert.equal(waitKind({ form: {} }), 'form');
  assert.equal(waitKind({ tool: 'Bash' }), 'approval');
  // 폰으로 온 요청은 종류가 kind 에 있어요(remoteAi.mjs). 질문 카드가 떠 있는 작업이 폰 목록에 '승인 기다림'으로 보였어요
  assert.deepEqual(['choice', 'form', 'plan', 'tool', 'flowForeign'].map((kind) => waitKind({ kind })), ['question', 'form', 'plan', 'approval', 'approval']);
  // 홈 세션(문자열 키)만, 세션마다 먼저 온 요청의 종류. 채널(숫자 roomId)은 뺌
  const waiting = waitingSessions([{ roomId: 'solo:claude:a', tool: 'Bash' }, { roomId: 'solo:claude:a', choice: {} }, { roomId: 'solo:codex:b', choice: {} }, { roomId: 7 }]);
  assert.deepEqual([...waiting], [['solo:claude:a', 'approval'], ['solo:codex:b', 'question']]);
  assert.deepEqual(sessionStatus({ wait: 'plan', busy: true, failed: 'x', unread: true }), { state: 'turn', tip: '계획 확인을 기다려요' });
  assert.deepEqual(sessionStatus({ wait: 'question' }), { state: 'turn', tip: '질문에 답을 기다려요' });
  assert.deepEqual(sessionStatus({ wait: 'approval' }), { state: 'turn', tip: '승인을 기다려요' });
  assert.deepEqual(sessionStatus({ busy: true, failed: 'x', unread: true }), { state: 'busy', tip: '일하는 중' });
  assert.deepEqual(sessionStatus({ failed: '작업을 끝내지 못했어요. 네트워크가 끊겼어요.\n자세한 내용', unread: true }), { state: 'failed', tip: '멈췄어요: 네트워크가 끊겼어요.' });
  assert.deepEqual(sessionStatus({ unread: true }), { state: 'done', tip: '새 답변' });
  assert.deepEqual(sessionStatus({ busy: true, working: true, queued: true, unread: true }), { state: 'queued', tip: '다른 작업이 끝난 뒤 시작해요' });
  assert.deepEqual(sessionStatus({}), { state: '', tip: '' });
  assert.equal(failNote('가'.repeat(120)).length, 80);
  assert.equal(failNote(''), '');
  // 실패 표시 지우기: 지울 것이 없으면 같은 객체(다시 그리지 않음)
  const failed = { a: '오류', b: '오류' };
  assert.equal(forgetFailed(failed, ['c']), failed);
  assert.deepEqual(forgetFailed(failed, ['a', 'c']), { b: '오류' });
  assert.deepEqual(forgetFailed(failed, 'b'), { a: '오류' });
});

// 말씨 기준(docs/glossary.md): 에이전트 대화의 답 알림은 '홈에서 내 AI가 답했어요.' 대신 에이전트 이름과 대화 이름으로 알려요.
test('에이전트 대화 알림: 에이전트 이름·대화 이름, 받침에 맞는 조사, 이름을 모르면 "에이전트가"', () => {
  assert.equal(agentAnsweredText('cursor', '로그인 버그 고치기'), 'Cursor가 ‘로그인 버그 고치기’에 답했어요.');
  assert.equal(agentAnsweredText('copilot', ''), 'GitHub Copilot이 답했어요.');
  assert.equal(agentAnsweredText(undefined, ''), '에이전트가 답했어요.');
  // 에이전트 대화의 주어는 설정 › 에이전트 연결과 같은 이름(최종 디자인 검토 B4·G10: 두 앱 "Claude Code")
  assert.equal(agentSubject('claude'), 'Claude Code가');
  assert.deepEqual(['Codex', 'Devin', 'Grok', 'OpenCode 2', '기획', '프론트', 'v3'].map(subjectJosa), ['가', '이', '이', '가', '이', '가', '이']);
});

// 2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 연결한 플랫폼만 고를 수 있어요(예전: 끊겼어도 지난 대화가 남은 에이전트를 흐리게 남김).
test('에이전트 고르기 항목: 연결된(쓸 수 있는) 에이전트만, 끊긴 것은 지난 대화가 있어도·고른 값이어도 빠짐', async () => {
  const { agentChoices } = await import('../src/lib/soloList.js');
  const check = {
    claude: { connected: true, available: true },
    codex: { connected: true, available: true, login: 'needed' }, // 로그인 필요는 쓸 수 없음
    cursor: { connected: true, available: false }, // 설치 필요
    gemini: { connected: false, available: true }, // 연결 끊김
    kiro: { connected: true, available: true, login: 'unknown' }, // 로그인 확인 불가는 쓸 수 있음
  };
  const rows = [{ key: 'a', ai: 'gemini' }, { key: 'b', ai: 'codex' }, { key: 'c', ai: 'claude' }];
  assert.deepEqual(agentChoices(check, rows), [{ id: 'claude' }, { id: 'kiro' }]);
  assert.deepEqual(agentChoices(check, [], 'cursor').map((x) => x.id), ['claude', 'kiro']);
  assert.deepEqual(agentChoices(null, []), []);
  // 고른 필터가 끊긴 에이전트면 '전체'로 봐요(연결 상태를 받기 전에는 그대로)
  const { readFileSync } = await import('node:fs');
  const home = readFileSync(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /const agent = !agentPicked \|\| !check \|\| agentChoices\(check\)\.some\(\(c\) => c\.id === agentPicked\) \? agentPicked : '';/);
});

test('에이전트 고르기 메뉴: 항목마다 플랫폼 아이콘(공용 Select 의 선택 기능)', async () => {
  const { readFileSync } = await import('node:fs');
  const home = readKoSource(new URL('../src/components/Home.jsx', import.meta.url), 'utf8');
  const ui = readKoSource(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  assert.match(home, /chips\.map\(\(\{ id \}\) => \(\{ value: id, label: agentName\(id\), icon: <AgentIcon icon=\{agentIconOf\(id\)\} label=\{agentName\(id\)\} size=\{14\} \/> \}\)\)/);
  assert.match(home, /const chips = useMemo\(\(\) => agentChoices\(check\), \[check\]\);/);
  // icon·muted 는 선택: 주지 않은 다른 Select 는 예전 그대로
  assert.match(ui, /<MenuItem checked=\{o\.value === value\} disabled=\{o\.disabled\} hint=\{o\.hint\} icon=\{o\.icon\} muted=\{o\.muted\} onClick=\{\(\) => pick\(o\)\}>/);
  assert.match(ui, /\{\(icon \|\| current\?\.icon\) && <span className="select-icon" aria-hidden="true">\{icon \|\| current\.icon\}<\/span>\}/);
  assert.match(ui, /className=\{`menu-item\$\{danger \? ' danger' : ''\}\$\{muted \? ' muted' : ''\}`\}/);
});

test('목록 꼬리 listTail(Mac·폰 같은 말): 기다림은 승인·답 기다림, 진행 중은 시작부터 지난 시간(분), 모르면 없음', async () => {
  const { listTail, shortElapsed } = await import('../src/lib/soloList.js');
  const { setLocale } = await import('../core/i18n/index.mjs');
  setLocale('ko');
  const now = 10 * 3600e3;
  assert.deepEqual(listTail({ wait: 'approval', busy: true, since: now - 5 * 60e3, now }), { kind: 'wait', text: '승인 기다림', label: '승인 기다림' }, '기다림이 진행 중보다 먼저');
  assert.equal(listTail({ wait: 'plan' }).text, '승인 기다림');
  assert.deepEqual(listTail({ failed: true }), { kind: 'failed', text: '실패', label: '실패' });
  assert.equal(listTail({ failed: true, wait: 'approval' }).kind, 'wait', '기다림이 먼저');
  assert.equal(listTail({ failed: true, busy: true }), null, '다시 도는 중이면 실패를 보이지 않음');
  assert.equal(listTail({ wait: 'form' }).text, '승인 기다림');
  assert.equal(listTail({ wait: 'question' }).text, '답 기다림');
  assert.deepEqual(listTail({ busy: true, since: now - 3 * 60e3 - 59e3, now }), { kind: 'busy', text: '3분', label: '진행 중 3분' });
  assert.equal(listTail({ busy: true, since: now - 20e3, now }).text, '1분 미만');
  assert.equal(listTail({ busy: true, since: now - 65 * 60e3, now }).text, '1시간 5분');
  assert.equal(listTail({ busy: true, since: now - 120 * 60e3, now }).text, '2시간');
  assert.equal(listTail({ busy: true, now }), null, '시작 시각을 모르면 스피너만');
  assert.equal(listTail({ busy: false, since: now - 60e3, now }), null);
  assert.equal(listTail(), null);
  assert.deepEqual(listTail({ busy: true, queued: true, since: now - 20e3, now }), { kind: 'queued', text: '차례 기다림', label: '다른 작업이 끝난 뒤 시작해요' }, '아직 시작하지 않은 작업은 시간을 세지 않음');
  assert.equal(listTail({ wait: 'approval', queued: true }).kind, 'wait');
  assert.equal(shortElapsed(-5), '1분 미만');
  setLocale('en');
  assert.equal(listTail({ wait: 'question' }).text, 'Needs answer');
  assert.equal(listTail({ busy: true, since: now - 65 * 60e3, now }).label, 'Working 1h 5m');
  setLocale('ko');
});

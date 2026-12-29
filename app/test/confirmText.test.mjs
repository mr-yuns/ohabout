// 확인 창 글 나누기(src/lib/confirmText.js): "?" 로 끝나는 첫 문장은 질문, 나머지는 보조 글.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { viewAskText, folderConfirmText } from '../electron/dialogText.mjs';

// 예전 규칙(줄바꿈이 없으면 "? " 에서 한 번만 나눔)
const old = (title) => {
  const cut = title.includes('\n') ? -1 : title.indexOf('? ');
  return { q: cut > 0 ? title.slice(0, cut + 1) : title, sub: cut > 0 ? title.slice(cut + 2).trim() : '' };
};

// 앱 안의 확인 창 문구(App.jsx·SpaceDialogs·Settings·FeedbackAdmin·main.mjs·dialogText.mjs)
const ONE_LINE = [
  '1.2.3 버전으로 업데이트할까요?',
  '이 메시지를 지울까요? 되돌릴 수 없어요.',
  '‘기획 문서’ 링크를 지울까요? 원본 파일은 그대로 있어요.',
  '‘인프라 점검’ 채널을 보관할까요? 모두 읽기만 할 수 있어요. 언제든 되돌릴 수 있어요.',
  '보관을 풀까요?',
  '‘방’에서 나갈까요? 다시 초대받아야 들어올 수 있고, 이번 업데이트 전에 받은 메시지는 이 Mac에서 지워져 되살릴 수 없어요. 내 판정을 기다리는 요청은 닫혀요.',
  '가온 님을 이 공간에서 뺄까요? 이 공간의 방에서도 함께 빠져요.',
  '‘공간’ 공간을 지울까요? 구성원 모두가 이 공간과 그 안의 방을 볼 수 없게 돼요.',
  '방이 남아 있어요. 그래도 지울까요? 방 3개가 있어요.',
  '가입 승인을 끌까요? @example.com 메일이면 확인 없이 누구나 바로 들어와요.',
  '가온님의 가입 신청을 거절할까요?',
  '가온님의 사용을 중지할까요? 바로 로그아웃돼요.',
  '‘개선 요청’ 요청을 지울까요? 첨부 파일도 함께 지워지고 되돌릴 수 없어요.',
  '이 Mac에 받아 둔 대화와 내 AI 기록을 지울까요? 이번 업데이트 전에 받은 메시지와 내 AI 기록은 이 Mac에만 있어 되살릴 수 없어요.',
  '이 방에서 내 AI의 답을 확인 없이 바로 올리게 바꿀까요?',
  '‘run.sh’ 파일은 열면 프로그램이 실행될 수 있는 종류(.sh)예요. 저장할까요?',
  '보호를 낮추는 설정으로 바꿀까요? 질문 조사에 내 설정이 실려요.',
  viewAskText({ name: '가온', places: [{ id: '1', target: '방', kind: 'room' }] }),
  folderConfirmText('/Users/a/work', { level: 'warn', reason: '개인 폴더예요.' }).message,
];

test('줄바꿈이 없는 기존 문구는 예전과 똑같이 나뉜다', () => {
  for (const t of ONE_LINE) assert.deepEqual(splitConfirmTitle(t), old(t), t);
});

test('첫 "?" 문장만 질문이고 보조 글의 "?" 는 그대로 보조 글이다', () => {
  assert.deepEqual(splitConfirmTitle('지울까요? 정말이에요? 되돌릴 수 없어요.'), { q: '지울까요?', sub: '정말이에요? 되돌릴 수 없어요.' });
});

test('줄바꿈이 있어도 질문과 보조 글로 나뉜다', () => {
  assert.deepEqual(splitConfirmTitle('이 주소로 바꿀까요?\nhttps://a.example\nhttp 주소라 로그인 정보가 노출될 수 있어요.'), { q: '이 주소로 바꿀까요?', sub: 'https://a.example\nhttp 주소라 로그인 정보가 노출될 수 있어요.' });
  assert.deepEqual(splitConfirmTitle('터미널에서 아래 줄로 1.0 버전을 설치할까요?\nnpm i -g ohabout'), { q: '터미널에서 아래 줄로 1.0 버전을 설치할까요?', sub: 'npm i -g ohabout' });
});

test('주소 안의 "?" 는 문장 끝이 아니고, "?" 가 없으면 전체가 질문이다', () => {
  assert.deepEqual(splitConfirmTitle('https://a.example/x?y=1 로 바꿀까요?'), { q: 'https://a.example/x?y=1 로 바꿀까요?', sub: '' });
  assert.deepEqual(splitConfirmTitle('저장해요'), { q: '저장해요', sub: '' });
  assert.deepEqual(splitConfirmTitle(''), { q: '', sub: '' });
});

test('닫는 따옴표·괄호는 질문에 붙는다', () => {
  assert.deepEqual(splitConfirmTitle('“지울까요?” 되돌릴 수 없어요.'), { q: '“지울까요?”', sub: '되돌릴 수 없어요.' });
});

test('앱 안의 확인 창 단추는 질문의 동사에서 이름과 위험 표시를 정함(지우거나 사람을 내보내고 사용을 중지하는 동작만 빨강)', async () => {
  const { confirmAction } = await import('../src/lib/confirmText.js');
  assert.deepEqual(confirmAction('이 메시지를 삭제할까요? 되돌릴 수 없어요.'), { label: '삭제', danger: true });
  // 빨강은 지우기·내보내기(사람)·빼기·덮어쓰기(U-007)와 사람의 사용 중지: 나가기·거절·재설정과 그 밖의 중지는 강조색
  assert.deepEqual(confirmAction('‘주문’ 채팅에서 나갈까요?'), { label: '나가기', danger: false });
  assert.deepEqual(confirmAction('가온님의 사용을 중지할까요?\n바로 로그아웃돼요.'), { label: '중지', danger: true });
  assert.deepEqual(confirmAction('하던 작업을 중지할까요?'), { label: '중지', danger: false });
  assert.deepEqual(confirmAction('이 요청을 거절할까요?'), { label: '거절', danger: false });
  assert.deepEqual(confirmAction('가온님의 비밀번호를 재설정할까요?'), { label: '재설정', danger: false });
  assert.deepEqual(confirmAction('이 글을 목록에서 뺄까요?'), { label: '빼기', danger: true });
  assert.deepEqual(confirmAction('‘기본’ 방식을 덮어쓸까요?'), { label: '덮어쓰기', danger: true });
  assert.deepEqual(confirmAction('가온 님을 이 워크스페이스에서 내보낼까요? 채널에서도 함께 나가요.'), { label: '내보내기', danger: true });
  assert.deepEqual(confirmAction('판정 기록을 내보낼까요?'), { label: '내보내기', danger: false }); // 파일로 내보내기는 지우는 동작이 아님
  assert.deepEqual(confirmAction('‘인프라 점검’ 채널을 보관할까요? 모두 읽기만 할 수 있어요. 언제든 되돌릴 수 있어요.'), { label: '보관', danger: false });
  assert.deepEqual(confirmAction('보관을 해제할까요?'), { label: '해제', danger: false });
  assert.deepEqual(confirmAction('1.2.0 버전으로 업데이트할까요?'), { label: '업데이트', danger: false });
  // 이름에 "? "가 들어 있어도 동사를 찾음
  assert.deepEqual(confirmAction('‘왜 안 돼? 확인’ 대화를 삭제할까요? 되돌릴 수 없어요.'), { label: '삭제', danger: true });
  // 질문 뒤 보조 글의 동사보다 질문의 동사가 먼저
  assert.deepEqual(confirmAction('새 세션으로 시작할까요?\n지금 기록은 삭제할까요? 같은 말이 뒤에 있어도'), { label: '시작', danger: false });
  assert.deepEqual(confirmAction('이대로 진행해요'), { label: '확인', danger: false });
});

test('메인 프로세스가 내 동작을 한 번 더 묻는 확인도 [취소] [동작 이름]으로 보임', async () => {
  const { confirmAction } = await import('../src/lib/confirmText.js');
  assert.deepEqual(confirmAction('Jira MCP 서버에 연결할까요?\nhttps://mcp.example.com'), { label: '연결', danger: false });
  assert.deepEqual(confirmAction('내 AI가 일하는 중이에요. 로그아웃하면 멈춰요. 로그아웃할까요?'), { label: '로그아웃', danger: false });
  assert.deepEqual(confirmAction('로그아웃해도 이 Mac에 남는 대화와 내 AI 기록을 삭제할까요? 내 AI 기록은 되살릴 수 없어요.'), { label: '삭제', danger: true });
  assert.deepEqual(confirmAction('Claude의 모든 권한 확인을 건너뛸까요?\n이 Mac 전체에서 묻지 않고 실행해요.'), { label: '건너뛰기', danger: false });
});

test('남이 묻는 물음(닫을 수 있고 단추 이름이 없는 창)만 [거절] [승인], 내 동작 확인은 질문의 동사로 단추를 정함(⌘↵ 는 내 동작 확인에만)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = (await import('./koSource.mjs')).koSource(await readFile(new URL('../src/ConfirmHost.jsx', import.meta.url), 'utf8'));
  assert.match(src, /const own = req\.dismissable && !req\.approve \? null : confirmAction\(req\.message\);/);
  assert.match(src, /rejectLabel: req\.reject \|\| '취소', approveLabel: own\.label, danger: own\.danger/);
  assert.match(src, /keys=\{!!own\}/);
});

test('단추는 이름이 아니라 화면 언어로 가려요: 영어 화면은 이름이 요·다로 끝나도 영어 동사, 한국어 화면은 영어 이름으로 시작해도 한국어 동사', async (t) => {
  const { confirmAction } = await import('../src/lib/confirmText.js');
  const { createI18n, setLocale } = await import('../core/i18n/index.mjs');
  assert.deepEqual(confirmAction('Delete 봇에게 물어볼까요?'), { label: '확인', danger: false });
  t.after(() => setLocale('ko'));
  setLocale('en');
  const en = createI18n('en').t;
  for (const name of ['Ann', '박서준', '이바다', '김가요', '삭제할까요?']) {
    assert.deepEqual(confirmAction(en('settings.users.askDisable', { name })), { label: 'Deactivate', danger: true }, name);
    assert.deepEqual(confirmAction(en('ai.permit.title.remove', { name })), { label: 'Delete', danger: true }, name);
    assert.equal(confirmAction(en('workspace.panel.askClear', { name })).danger, true, name);
    assert.deepEqual(confirmAction(`Leave "${name}"?`), { label: 'Leave', danger: false }, name);
  }
  assert.equal(confirmAction('Stop the task?').danger, false);
});

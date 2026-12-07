// 개선 요청: 종류별 기본 틀 전환, 보낼 수 있는지, 첨부 확인(화면 쪽 규칙과 메인 프로세스 검증)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEEDBACK_BODY_MAX, FEEDBACK_FILE_MAX, FEEDBACK_KINDS, FEEDBACK_TEMPLATES, FEEDBACK_TITLE_MAX,
  bodyAfterKindChange, checkFeedbackFile, envNote, feedbackFileKind, feedbackProblem, kindLabel, statusLabel, templateOf,
} from '../src/lib/feedback.js';
import { feedbackFile, feedbackFileName, FEEDBACK_FILE_MAX as GUARD_MAX } from '../electron/ipcGuard.mjs';

test('기본 틀: 요청 사항과 이슈의 틀이 정해진 문구', () => {
  assert.equal(templateOf('request'), '원하는 것:\n\n필요한 이유:\n\n참고(화면·예시):\n');
  assert.equal(templateOf('issue'), '어떤 일이 있었나요:\n\n다시 해 보는 순서:\n1. \n2. \n\n기대한 결과:\n\n실제 결과:\n');
  assert.equal(templateOf('nope'), '');
  assert.deepEqual(FEEDBACK_KINDS.map((k) => k.label), ['요청 사항', '이슈']);
  assert.equal(kindLabel('issue'), '이슈');
  assert.equal(statusLabel('seen'), '확인함');
});

test('종류 바꾸기: 손대지 않았으면 틀도 바뀌고, 한 글자라도 고쳤으면 그대로', () => {
  assert.equal(bodyAfterKindChange(FEEDBACK_TEMPLATES.request, 'request', 'issue'), FEEDBACK_TEMPLATES.issue);
  assert.equal(bodyAfterKindChange(FEEDBACK_TEMPLATES.issue, 'issue', 'request'), FEEDBACK_TEMPLATES.request);
  const edited = `${FEEDBACK_TEMPLATES.request}가`;
  assert.equal(bodyAfterKindChange(edited, 'request', 'issue'), edited);
  assert.equal(bodyAfterKindChange('', 'request', 'issue'), '', '다 지운 내용은 고친 것');
  // 한 번 바꿨다가 되돌려도 틀 그대로면 계속 따라 바뀜
  const once = bodyAfterKindChange(FEEDBACK_TEMPLATES.request, 'request', 'issue');
  assert.equal(bodyAfterKindChange(once, 'issue', 'request'), FEEDBACK_TEMPLATES.request);
  assert.equal(bodyAfterKindChange(edited, 'request', 'request'), edited);
});

test('보낼 수 있는지: 제목·내용이 비었거나 틀만 있으면 막고, 한도를 넘으면 막음', () => {
  const ok = { kind: 'request', title: '다크 모드', body: `${FEEDBACK_TEMPLATES.request}\n밤에 눈이 아파요.` };
  assert.equal(feedbackProblem(ok), '');
  assert.match(feedbackProblem({ ...ok, kind: 'x' }), /종류/);
  assert.match(feedbackProblem({ ...ok, title: '  ' }), /제목/);
  assert.match(feedbackProblem({ ...ok, title: 'ㅇ'.repeat(FEEDBACK_TITLE_MAX + 1) }), /제목/);
  assert.equal(feedbackProblem({ ...ok, title: 'ㅇ'.repeat(FEEDBACK_TITLE_MAX) }), '');
  assert.match(feedbackProblem({ ...ok, body: '' }), /내용/);
  assert.match(feedbackProblem({ ...ok, body: FEEDBACK_TEMPLATES.request }), /내용/, '틀만 있으면 적지 않은 것');
  assert.match(feedbackProblem({ ...ok, kind: 'issue', body: FEEDBACK_TEMPLATES.issue }), /내용/);
  assert.match(feedbackProblem({ ...ok, body: 'ㅇ'.repeat(FEEDBACK_BODY_MAX + 1) }), /5,000자/);
  assert.equal(feedbackProblem({ ...ok, body: 'ㅇ'.repeat(FEEDBACK_BODY_MAX) }), '');
});

test('첨부 확인: 이미지·동영상 형식만, 하나에 100MB 까지', () => {
  for (const name of ['a.png', 'a.JPG', 'a.jpeg', 'a.gif', 'a.webp', 'a.mp4', 'a.MOV', 'a.webm']) assert.equal(checkFeedbackFile({ name, size: 10 }), '', name);
  assert.equal(feedbackFileKind('a.png'), 'image');
  assert.equal(feedbackFileKind('a.mov'), 'video');
  assert.equal(feedbackFileKind('a.pdf'), null);
  assert.match(checkFeedbackFile({ name: 'a.pdf', size: 10 }), /첨부할 수 없어요/);
  assert.match(checkFeedbackFile({ name: 'noext', size: 10 }), /첨부할 수 없어요/);
  assert.match(checkFeedbackFile({ name: 'a.png', size: 0 }), /비어/);
  assert.equal(checkFeedbackFile({ name: 'a.mp4', size: FEEDBACK_FILE_MAX }), '');
  assert.match(checkFeedbackFile({ name: 'a.mp4', size: FEEDBACK_FILE_MAX + 1 }), /100MB/);
  assert.equal(FEEDBACK_FILE_MAX, GUARD_MAX, '화면과 메인 프로세스의 한도가 같음');
});

test('개선 요청의 앱 정보 안내에 함께 보내는 앱과 macOS 버전을 표시한다', () => {
  assert.equal(envNote({ appVersion: '0.5.3', os: 'macOS 15.1' }), '앱 버전 0.5.3 및 macOS 15.1 정보를 함께 보내요.');
  assert.equal(envNote({ appVersion: '0.5.3' }), '앱 버전 0.5.3 정보를 함께 보내요.');
  assert.equal(envNote({ os: 'macOS 15.1' }), 'macOS 15.1 정보를 함께 보내요.');
  assert.equal(envNote(null), '');
});

test('메인 프로세스 검증: 허용 형식·크기만 받고 이름의 경로 조각을 지움', () => {
  const ok = feedbackFile({ name: '../../화면 캡처.PNG', bytes: new Uint8Array([1, 2, 3]).buffer });
  assert.equal(ok.name, '화면 캡처.PNG');
  assert.equal(ok.ext, 'png');
  assert.deepEqual([...ok.bytes], [1, 2, 3]);
  assert.equal(feedbackFile({ name: 'a.mp4', bytes: new Uint8Array(4) }).ext, 'mp4');
  for (const bad of [
    null, 'x', {}, { name: 'a.png' }, { name: 'a.png', bytes: 'abc' },
    { name: 'a.exe', bytes: new Uint8Array(1) }, { name: 'a.svg', bytes: new Uint8Array(1) }, { name: 'a', bytes: new Uint8Array(1) }, { name: '.png', bytes: new Uint8Array(1) },
    { name: 'a.png', bytes: new Uint8Array(0) },
  ]) assert.throws(() => feedbackFile(bad), (e) => e.code === 'bad_input', JSON.stringify(bad)?.slice(0, 40));
  // 100MB 를 넘으면 거절(경계: 100MB 는 받고 1바이트 더는 거절. 복사 없이 같은 메모리를 가리킴)
  assert.equal(feedbackFile({ name: 'edge.mp4', bytes: new Uint8Array(GUARD_MAX) }).bytes.length, GUARD_MAX);
  assert.throws(() => feedbackFile({ name: 'big.mp4', bytes: new Uint8Array(GUARD_MAX + 1) }), /100MB/);
});

test('이름 정리: 경로·제어 문자·글자 방향 문자를 지우고 120자로 자름', () => {
  assert.equal(feedbackFileName('a/b\\c.png'), 'c.png');
  assert.equal(feedbackFileName('..hidden.png'), 'hidden.png');
  assert.equal(feedbackFileName('a\u0000\nb.png'), 'a b.png');
  assert.ok(!feedbackFileName('a‮gnp.png').includes('‮'));
  const long = feedbackFileName(`${'ㅇ'.repeat(300)}.mp4`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.mp4'));
});

test('최근 로그 붙이기: 진단 묶음(앱·macOS·AI 판·최근 기록)을 내용 뒤에 붙이고, 한도를 넘으면 오래된 줄부터 뺌', async () => {
  const { diagnosticsBlock, bodyWithDiagnostics, FEEDBACK_BODY_MAX: MAX } = await import('../src/lib/feedback.js');
  const env = { appVersion: '0.5.38', os: 'macOS 26.1', ai: { sdk: '0.3.322', claude: '2.1.0 (Claude Code)', codex: 'codex-cli 0.80.0' } };
  const log = Array.from({ length: 200 }, (_, i) => `2026-11-15T09:00:${String(i % 60).padStart(2, '0')}.000+09:00 WARN  [codex] 줄 ${i}`).join('\n');
  const body = '앱이 멈췄어요.';
  const room = MAX - body.length - 1;
  const block = diagnosticsBlock(env, log, room);
  const out = bodyWithDiagnostics(body, block);
  assert.ok(out.length <= MAX);
  assert.ok(out.startsWith('앱이 멈췄어요.\n\n---\n진단 정보\n앱 0.5.38 · macOS 26.1\nClaude SDK 0.3.322 · claude 2.1.0 (Claude Code) · codex codex-cli 0.80.0\n최근 로그\n'));
  assert.match(out, /줄 199$/); // 가장 새 줄은 남김
  assert.ok(!out.includes('줄 0\n')); // 오래된 줄부터 뺌
  assert.equal(bodyWithDiagnostics(body, ''), body);
  assert.match(diagnosticsBlock({ appVersion: '1.0.0' }, ''), /최근 로그\n\(남은 기록이 없어요\)$/);
});

test('전송하지 않은 첨부도 클립보드 원본 바이트로 다른 이름으로 저장할 수 있다', async () => {
  const { feedbackFiles } = await import('../src/lib/fileSource.js');
  const saved = [];
  const source = feedbackFiles(payload => saved.push(payload));
  const original = new File([Uint8Array.of(137, 80, 78, 71, 23)], '붙여넣기.png', { type: 'image/png' });
  const attachment = await source.upload({ name: original.name, file: original });

  await source.save(attachment);
  assert.equal(source.saveText, '다른 이름으로 저장');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, original.name);
  assert.deepEqual(new Uint8Array(saved[0].bytes), new Uint8Array(await original.arrayBuffer()));
  source.discard(attachment);
  await assert.rejects(source.save(attachment), /다시 첨부/);
});

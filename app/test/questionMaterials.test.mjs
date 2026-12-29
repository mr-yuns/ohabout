import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, startApp } from './support/flowHarness.mjs';

const attachment = { id: 'notice', name: '안내.md', mime: 'text/markdown', size: 80 };
const link = 'https://docs.example.test/rules.md';
const answer = '[제목] 안내 일정\n[공유] 신청 마감은 금요일입니다.\n[조사한 곳] 안내.md\n[메모] 기획 문서와 기준 대조';

function scenario(t, ai, files, reply = answer) {
  const server = new FakeServer({
    stages: [{ id: 'review', label: '정책 검토', roles: ['준법'] }],
    flow: false,
    link,
    members: [
      { userId: 1, name: '상담', role: '고객지원' },
      { userId: 2, name: '정책', role: '준법', ai },
    ],
  });
  const question = server.post(1, { kind: 'question', body: '신청 마감은 언제인가요?', targetUserId: 2 }).messages[0];
  server.messages[0].meta.files = files;
  const prompts = [];
  const root = mkdtempSync(join(tmpdir(), 'ohabout-materials-'));
  const disk = fakeDisk({ folder: root, room: { autoAnswer: true } });
  const app = startApp(server, { id: 2, name: '정책' }, {
    disk,
    ai: call => {
      prompts.push(call.prompt);
      if (files.some(file => file.id === 'notice')) {
        assert.match(readFileSync(join(call.readDirs[0], '01-안내.md'), 'utf8'), /금요일/);
      }
      return reply;
    },
  });
  app.orch.roomAi.set(1, ai);
  app.orch.attachRoot = join(root, 'attachments');
  app.conn.download = async path => {
    if (path.endsWith('/missing')) throw new Error('다운로드 실패');
    return { bytes: Buffer.from(path.endsWith('/notice') ? '# 신청\n마감은 금요일입니다.' : '그림용 시험 데이터') };
  };
  app.orch.readDocument = async url => ({ url, text: '공휴일에는 다음 영업일에 접수합니다.' });
  t.after(() => {
    app.quit();
    rmSync(root, { recursive: true, force: true });
  });
  const run = () => app.orch.answerQuestion(1, question.id, {
    signal: new AbortController().signal, onlyIfUnanswered: true, automatic: true,
  });
  return { app, server, prompts, run };
}

const postedAnswers = server => server.messages.filter(message => message.kind === 'ai_draft');

// API 키로 연결한 모델(llm)을 없애 Claude·Codex 담당자만 시험합니다. 그 모델만의 시험(그림과 함께 받은 Markdown·출처 읽기 기록·폴더 없는 자동 답변)은 뺐어요.
for (const ai of ['claude', 'codex']) {
  test(ai + ' 담당자는 Markdown 첨부와 링크를 받고 정상 답을 추가 검토 없이 공유한다', async t => {
    const { run, server, prompts } = scenario(t, ai, [attachment]);
    await run();
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /공휴일에는 다음 영업일/);
    assert.match(prompts[0], /마감은 금요일/);
    assert.equal(postedAnswers(server).length, 1);
  });
  test(ai + ' 담당자가 질문 첨부 한 개를 못 읽으면 자동 게시 전에 한 번 검토한다', async t => {
    const { run, app, server, prompts } = scenario(t, ai, [attachment, { ...attachment, id: 'missing', name: '예외.md' }]);
    await run();
    assert.equal(postedAnswers(server).length, 0);
    const [draft] = app.state().answers;
    assert.match(draft.reason, /예외.md/);
    assert.match(prompts[0], /예외.md/);
    await app.orch.resolveReview(1, draft.id, 'share', { share: '예외 조항은 확인 중입니다.' });
    assert.deepEqual(postedAnswers(server).map(message => message.body), ['예외 조항은 확인 중입니다.']);
  });
}

test('질문에 명시된 채널 링크의 본문을 확인하지 못하면 공유 전 검토한다', async t => {
  const { app, server, run } = scenario(t, 'claude', []);
  server.messages[0].body = '이 [접수 기준](' + link + ')에 따르면 마감은 언제인가요?';
  app.orch.readDocument = async () => null;
  await run();
  assert.equal(postedAnswers(server).length, 0);
  assert.match(app.state().answers[0].reason, /질문.*링크/);
});

test('관련 없는 채널 링크가 열리지 않아도 별개의 질문은 자동으로 답한다', async t => {
  const { app, server, run } = scenario(t, 'claude', []);
  server.messages[0].body = link + '.old 문서는 무시하고 담당자가 알려준 일정을 확인해 주세요.';
  app.orch.readDocument = async () => null;
  await run();
  assert.equal(app.state().answers.length, 0);
  assert.equal(postedAnswers(server).length, 1);
});

test('새 서버에서 모르는 제공자 이름을 받으면 다른 AI로 자료를 보내지 않는다', async t => {
  const { app, run, prompts } = scenario(t, 'future-provider', []);
  await assert.rejects(run, /지원하지 않는 플랫폼/);
  assert.equal(prompts.length, 0);
  assert.match(app.orch.notReadyReason(1, 'future-provider'), /지원하지 않는 플랫폼/);
});

// 2b 검토 1: 조사 답도 방에 올라가요. 내보내기 검사(runAi)에서 가렸으면 바로 올리지 않고 내가 확인하고, 가리지 못하면 쓰지 않아요.
const OAT = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOp';
test('검토 1: 조사 답에 비밀값 모양이 있으면 가린 답을 확인 대기로 두고, 가리지 못하면 쓰지 않아요', async t => {
  const masked = scenario(t, 'claude', [], `[제목] 키 안내\n[공유] 키는 ${OAT} 예요.\n[조사한 곳] 안내.md\n[메모] 없음`);
  await masked.run();
  assert.equal(postedAnswers(masked.server).length, 0, '바로 올리지 않아요');
  const [draft] = masked.app.state().answers;
  assert.match(draft.reason, /비밀값처럼 보이는 것.*가렸어요/);
  assert.ok(!draft.share.includes('sk-ant-oat01-AbCd') && /\[가림/.test(draft.share), draft.share);
  const held = scenario(t, 'claude', [], `[제목] 키 안내\n[공유] 키:\n${OAT.match(/.{1,8}/g).join('\n')}\n[조사한 곳] 안내.md\n[메모] 없음`);
  await assert.rejects(held.run, /다 가리지 못해 올리지 않았어요/);
  assert.equal(postedAnswers(held.server).length, 0);
  assert.equal(held.app.state().answers.length, 0, '확인 대기로도 남기지 않아요');
});

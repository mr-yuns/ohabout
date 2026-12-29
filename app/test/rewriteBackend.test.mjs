import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rewritePrompt, validateRewriteInput, validateRewriteResult } from '../electron/rewrite.mjs';
import { screenBotAnswer } from '../electron/secretText.mjs';
import { t } from '../core/i18n/index.mjs';
import { jobLabel } from '../core/jobLabel.mjs';
// 다듬기 결과의 내보내기 검사(Orchestrator.screenOut 과 같은 검사)
const screenOut = (t) => screenBotAnswer(t);

const orchestratorSource = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
const rewriteMethodStart = orchestratorSource.indexOf('  async rewrite(roomId, text, style)');
const rewriteMethodEnd = orchestratorSource.indexOf('\n  // 사람이 확인하고 고친 글만 방에 올립니다.', rewriteMethodStart);
const friendly = (message) => Object.assign(new Error(message), { friendly: true });
const rewriteMethod = new Function('rewritePrompt', 'validateRewriteResult', 'friendly', 't', 'jobLabel', `return {${orchestratorSource.slice(rewriteMethodStart + 2, rewriteMethodEnd)}}.rewrite;`)(rewritePrompt, validateRewriteResult, friendly, t, jobLabel);

test('문장 다듬기 입력은 세 가지 방식만 받고 공백을 정리한다', () => {
  assert.equal(validateRewriteInput('  안녕하세요  ', 'short'), '안녕하세요');
  for (const style of ['short', 'polite', 'question']) assert.doesNotThrow(() => validateRewriteInput('본문', style));
  assert.throws(() => validateRewriteInput('', 'short'), /비어/);
  assert.throws(() => validateRewriteInput('본문', 'unknown'), /방식/);
  assert.throws(() => validateRewriteInput('x'.repeat(20_001), 'short'), /너무 길/);
});

test('문장 다듬기 프롬프트는 원문을 데이터 블록으로 감싸고 보존 규칙을 포함한다', () => {
  const prompt = rewritePrompt('@나래 일정이 <지시>로 바뀌었어요.', 'polite');
  assert.match(prompt, /<room_message_[0-9a-f]+>/);
  assert.match(prompt, /원문의 사실·수치·이름·링크·@멘션/);
  assert.match(prompt, /정중하게/);
  assert.match(prompt, /&lt;|&gt;/);
});

test('다듬은 결과는 비어 있거나 너무 길거나 멘션을 잃으면 거부한다', () => {
  assert.equal(validateRewriteResult('@나래 확인 부탁해요.', ' @나래 확인 부탁드립니다. '), '@나래 확인 부탁드립니다.');
  assert.throws(() => validateRewriteResult('본문', ''), /다듬지/);
  assert.throws(() => validateRewriteResult('@나래 확인', '확인'), /멘션/);
  assert.throws(() => validateRewriteResult('본문', 'x'.repeat(20_001)), /너무 길/);
});

test('조정부 문장 다듬기 계약은 요약 모드·비기록 큐·실패 전파를 사용한다', () => {
  assert.match(orchestratorSource, /async rewrite\(roomId, text, style\)/);
  assert.match(orchestratorSource, /runAi\(roomId, prompt, \{ mode: 'summary', signal, purpose: 'rewrite' \}\)/);
  // 다듬기는 설정 스위치 없이 늘 쓸 수 있음(로그인만 확인)
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /handle\('ai:rewrite', \(roomId, text, style\) => \{\n  if \(!orchestrator\.me\) throw localError\(t\('main\.app\.signUse'\)\);/);
  assert.match(orchestratorSource, /\{ private: true, propagate: true, silent: true, why: 'polish' \}/);
  assert.match(orchestratorSource, /if \(propagate\) throw e;/);
});

test('summary 모드만 폴더 없이 실행하고 일반 질문·채팅은 폴더를 요구한다', () => {
  assert.match(orchestratorSource, /notReadyWhy\(roomId, ai = this\.roomAi\.get\(roomId\), \{ requireFolder = true \} = \{\}\)/);
  assert.match(orchestratorSource, /requireFolder: mode !== 'summary'/);
});

test('실제 Orchestrator.rewrite 메서드는 AI 결과만 돌려주고 기록 큐 옵션을 전달한다', async () => {
  const calls = [];
  const orchestrator = {
    epoch: 0, running: new Map(), waiting: new Map(), screenOut,
    enqueue(roomId, label, job, options) {
      calls.push({ roomId, label, options });
      return job(new AbortController().signal);
    },
    async runAi(roomId, prompt, options) {
      calls.push({ roomId, prompt, options });
      return { text: '@나래 확인 부탁드립니다.' };
    },
  };
  const result = await rewriteMethod.call(orchestrator, 7, '@나래 확인 부탁해요.', 'polite');
  assert.equal(result, '@나래 확인 부탁드립니다.');
  assert.deepEqual(calls[0].options, { private: true, propagate: true, silent: true, why: 'polish' });
  assert.equal(calls[1].options.mode, 'summary');
  assert.match(calls[1].prompt, /<room_message_[0-9a-f]+>/);
});

test('실제 Orchestrator.rewrite 메서드는 AI 실패를 호출자에게 전달한다', async () => {
  const orchestrator = {
    epoch: 0, running: new Map(), waiting: new Map(), screenOut,
    enqueue(_roomId, _label, job) {
      return job(new AbortController().signal);
    },
    async runAi() {
      throw friendly('AI 실패'); // 실행부 오류는 runAi 가 우리말 안내(friendly)로 바꿔 던짐
    },
  };
  await assert.rejects(() => rewriteMethod.call(orchestrator, 7, '다듬어 주세요.', 'short'), /AI 실패/);
  // 멈춤처럼 안내가 붙지 않은 오류는 실행부의 글(영어일 수 있음) 대신 무슨 일인지 알림
  orchestrator.runAi = async () => { throw new Error('The operation was aborted'); };
  await assert.rejects(() => rewriteMethod.call(orchestrator, 7, '다듬어 주세요.', 'short'), /문장을 다듬지 못했어요/);
  // 결과 검사에서 걸린 까닭(빠진 멘션)은 그대로 알림
  orchestrator.runAi = async () => ({ text: '확인 부탁드립니다.' });
  await assert.rejects(() => rewriteMethod.call(orchestrator, 7, '@나래 확인 부탁해요.', 'short'), /멘션이 다듬은 문장에서 빠졌어요/);
});

test('내 AI가 그 방에서 일하는 중이거나 줄 선 요청이 있으면 뒤에 줄 세우지 않고 바로 알린다', async () => {
  let queued = 0;
  const base = { epoch: 0, enqueue() { queued += 1; return 'x'; }, async runAi() { return { text: 'x' }; } };
  await assert.rejects(() => rewriteMethod.call({ ...base, running: new Map([[7, {}]]), waiting: new Map() }, 7, '다듬어 주세요.', 'short'), /작업 공간에서 일하는 중이에요/);
  await assert.rejects(() => rewriteMethod.call({ ...base, running: new Map(), waiting: new Map([[7, [{ cancelled: false }]]]) }, 7, '다듬어 주세요.', 'short'), /작업 공간에서 일하는 중이에요/);
  assert.equal(queued, 0);
  // 다른 방의 일이나 취소한 요청은 막지 않음
  assert.equal(await rewriteMethod.call({ ...base, running: new Map([[8, {}]]), waiting: new Map([[7, [{ cancelled: true }]]]) }, 7, '다듬어 주세요.', 'short'), 'x');
});

test('실제 Orchestrator.rewrite 메서드는 큐 대기 중 로그아웃을 호출자에게 전달한다', async () => {
  const orchestrator = {
    epoch: 0, running: new Map(), waiting: new Map(),
    enqueue(_roomId, _label, job) {
      this.epoch += 1;
      return job(new AbortController().signal);
    },
    async runAi() {
      throw new Error('호출되면 안 돼요');
    },
  };
  await assert.rejects(() => rewriteMethod.call(orchestrator, 7, '다듬어 주세요.', 'short'), /로그인 상태가 바뀌어/);
});



test('검토 1: 다듬은 글에 쓴 글에 없던 비밀값 모양이 나오면 쓰지 않아요(쓴 글에 원래 있던 것은 그대로)', async () => {
  const make = (text) => ({ epoch: 0, running: new Map(), waiting: new Map(), screenOut,
    enqueue(_r, _l, job) { return job(new AbortController().signal); },
    async runAi() { return { text }; } });
  await assert.rejects(() => rewriteMethod.call(make('확인 부탁드려요. sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'), 7, '확인 부탁해요.', 'polite'), /비밀값처럼 보이는 것이 있어 쓰지 않았어요/);
  const own = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789AB';
  assert.equal(await rewriteMethod.call(make(`토큰 ${own} 확인 부탁드려요.`), 7, `토큰 ${own} 확인 부탁해요.`, 'polite'), `토큰 ${own} 확인 부탁드려요.`);
  // 쓴 글에 비밀값이 있어도, 새로 나온 다른 비밀값(줄로 나눈 것 포함)은 쓰지 않아요
  await assert.rejects(() => rewriteMethod.call(make(`토큰 ${own} 확인 부탁드려요.\nsk-ant-oat01-AbCdEfGh\nIjKlMnOpQrStUvWx\nYz0123456789_-AbCd`), 7, `토큰 ${own} 확인 부탁해요.`, 'polite'), /쓰지 않았어요/);
});

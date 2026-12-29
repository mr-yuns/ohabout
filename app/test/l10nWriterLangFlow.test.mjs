// Task 8.3b (area A): flow/orchestrator shared text is stored in the writer's (this Mac's) language.
// ko writers stay byte-identical; English-stored items are still recognised by the readers; AI-facing text stays Korean.
import test from 'node:test';
import assert from 'node:assert/strict';
import './support/flowHarness.mjs';
import { createI18n, getLocale, koT, setLocale } from '../core/i18n/index.mjs';
import { l10nMatches } from '../core/l10n.mjs';
import { doneBody, doneNote, parsePlan, resolveQuestions } from '../electron/flow.mjs';
import { COMPLETION_BODY_MAX, TASK_TITLE_MAX, TEXT_MAX } from '../core/content.mjs';
import { LOCALES } from '../core/i18n/packs.mjs';
import { shellContext } from '../electron/ai/shell.mjs';
import { flowDoneNote, heldLineText } from '../src/lib/flow.js';

const { limitNote } = await import('../electron/orchestrator.mjs');

const original = getLocale();
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const HANGUL = /[가-힣]/;
const PLAN_HELD = '[판단]\n있음\n[할 일]\n없음\n[보류]\n- 운영 DB 비밀번호 제공 | 담당자\n';

test('doneNote: en writer stores English with lang en; ko viewer re-renders Korean; ko writer is byte-identical', () => {
  const params = { title: 'Specs', summary: 'Wrote it up.', handoff: true };
  try {
    setLocale('en');
    const n = doneNote('Specs', 'Wrote it up.', true);
    assert.equal(n.text, en('notes.flow.done', params));
    assert.equal(n.l10n.lang, 'en');
    assert.equal(l10nMatches(n.l10n, n.text), true);
    assert.equal(ko(n.l10n.key, n.l10n.params), koT('notes.flow.done', params));
    assert.deepEqual(flowDoneNote(n.text, n.l10n), { title: 'Specs', summary: `Wrote it up.\n\n${en('notes.flow.handoffPointer')}` });
    assert.doesNotMatch(doneBody('Specs', 'Wrote it up.', true), HANGUL);
    setLocale('ko');
    const k = doneNote('Specs', 'Wrote it up.', true);
    assert.equal(k.text, koT('notes.flow.done', params));
    assert.deepEqual(k.l10n, { key: 'notes.flow.done', params, lang: 'ko' });
  } finally { setLocale(original); }
});

test('doneBody compares in the language the note was posted in (flowRunner confirm)', () => {
  try {
    setLocale('ko');
    assert.equal(doneBody('Specs', 'Done.', false, 'en'), en('notes.flow.done', { title: 'Specs', summary: 'Done.', handoff: false }));
    setLocale('en');
    assert.equal(doneBody('Specs', 'Done.', false, 'ko'), koT('notes.flow.done', { title: 'Specs', summary: 'Done.', handoff: false }));
  } finally { setLocale(original); }
});

test('completion body limit fits a max-length title and summary in every pack', () => {
  const title = 'x'.repeat(TASK_TITLE_MAX);
  const summary = 'y'.repeat(TEXT_MAX);
  for (const lang of LOCALES) {
    const body = doneBody(title, summary, true, lang).trim();
    assert.ok(body.length <= COMPLETION_BODY_MAX, `${lang}: ${body.length} > ${COMPLETION_BODY_MAX}`);
  }
});

test('orchestrator room notes (limitNote): writer language with lang; ko byte-identical', () => {
  try {
    setLocale('en');
    const n = limitNote('Dana', 'Kim');
    assert.deepEqual(n.l10n, { key: 'notes.question.limit', params: { name: 'Dana', asker: 'Kim' }, lang: 'en' });
    assert.equal(n.text, en('notes.question.limit', { name: 'Dana', asker: 'Kim' }));
    assert.equal(l10nMatches(n.l10n, n.text), true);
    setLocale('ko');
    assert.equal(limitNote('Dana', 'Kim').text, koT('notes.question.limit', { name: 'Dana', asker: 'Kim' }));
    assert.equal(limitNote('Dana', 'Kim').l10n.lang, 'ko');
  } finally { setLocale(original); }
});

test('held lines and return-reason notes: stored in the writer language; English-stored and old Korean lines are both recognised', () => {
  try {
    setLocale('en');
    const held = parsePlan(PLAN_HELD).held;
    assert.deepEqual(held, [en('notes.local.flow.heldCredential')]);
    const notes = resolveQuestions([], [{ userId: 1, name: 'Me' }, { userId: 2, name: 'Dana' }], 1, ['line']).notes;
    assert.deepEqual(notes, [en('notes.local.flow.askUnknown', { text: 'line' })]);
    // a Korean viewer recognises the English-stored lines
    setLocale('ko');
    assert.equal(heldLineText(held[0]), ko('notes.local.flow.heldCredential').replace(' | ', ' · '));
    assert.equal(heldLineText(`Login | ${en('notes.local.flowRun.heldDecision')}`), `Login · ${ko('notes.local.flowRun.heldDecision')}`);
    assert.equal(heldLineText(`Login | ${en('notes.local.flowRun.heldEnv')}`), `Login · ${ko('notes.local.flowRun.heldEnv')}`);
    assert.equal(heldLineText(`Login | ${en('notes.local.flowRun.heldUnread')}`), `Login · ${ko('notes.local.flowRun.heldUnread')}`);
    // ko writer: byte-identical to before
    assert.deepEqual(parsePlan(PLAN_HELD).held, [koT('notes.local.flow.heldCredential')]);
    // old Korean lines on an English screen
    setLocale('en');
    assert.equal(heldLineText(koT('notes.local.flow.heldCredential')), en('notes.local.flow.heldCredential').replace(' | ', ' · '));
    assert.equal(heldLineText(`로그인 | ${koT('notes.local.flowRun.heldEnv')}`), `로그인 · ${en('notes.local.flowRun.heldEnv')}`);
    assert.equal(heldLineText('AI line | as written'), 'AI line · as written');
  } finally { setLocale(original); }
});

test('AI-facing text stays Korean under an English writer', () => {
  try {
    setLocale('en');
    const ctx = shellContext([{ command: 'ls', output: 'a', exitCode: 1 }]);
    assert.match(ctx, /담당자\(나\)가 이 대화의 작업 폴더에서 직접 실행한 셸 명령 1개/);
    assert.equal(koT('notes.local.orch.asker', { name: 'Dana' }), ko('notes.local.orch.asker', { name: 'Dana' }));
  } finally { setLocale(original); }
});

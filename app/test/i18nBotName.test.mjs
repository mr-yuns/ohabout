// core/botName.mjs 의 화면 글을 보는 사람의 언어로(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어는 옛 글 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import {
  BOT_CHAIN_HELP, BOT_CONTINUE, BOT_HELD, BOT_HELD_BUDGET, BOT_MEMORY_ALL, BOT_MEMORY_EMPTY, BOT_MEMORY_HELP, BOT_OTHERS_HELP, BOT_OTHERS_MOVED, BOT_REMEMBERED,
  BOT_CHAIN, BOT_CHAIN_LIVE, BOT_CHAIN_STOP, BOT_SKIPPED, FOLLOW_DEFAULT, LEGACY_SERVICE_BOT, SERVICE_BOT, WORKSPACE, ASK_BOT,
  aliasProblem, authorLabelOf, botCallStateText, botFailureText, botHeldText, botMemoryName, botMemoryRestored, botNameOf, botOthersHere, botPlatformHere,
  botSkippedText, defaultBotName, mentionLabelOf, messageAlert, requestByLabel, senderName,
} from '../core/botName.mjs';

const en = createI18n('en').t;
const ko = createI18n('ko').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const noHangul = (s, what) => assert.ok(!HANGUL.test(s), `${what}: ${s}`);

test('영어: 기본 봇 이름은 push 와 같은 글, 이름이 없으면 Someone', () => {
  assert.equal(defaultBotName('Dana', en), "Dana's bot");
  assert.equal(defaultBotName('', en), "Someone's bot");
  assert.equal(botNameOf({ name: 'Dana' }, en), "Dana's bot");
  assert.equal(botNameOf({ name: 'Dana', botAlias: 'Helper' }, en), 'Helper');
  assert.equal(authorLabelOf({ authorName: 'Dana', authorIsAi: true }, null, en), "Dana's bot");
  assert.equal(authorLabelOf({ authorIsAi: false }, null, en), 'Unknown');
  assert.deepEqual(mentionLabelOf({ name: 'Dana', botAlias: 'Helper' }, { bot: true }, en), { name: 'Helper', tail: "Dana's bot" });
  assert.equal(requestByLabel('', en), "Another member's request");
});

test('영어: 방 종류 글·상태·실패 까닭', () => {
  assert.equal(botOthersHere(false, en), 'Let others call my bot in this channel');
  assert.equal(botPlatformHere(true, en), 'Bot platform for this direct message');
  assert.equal(botMemoryName(true, en), 'Direct message memory');
  assert.equal(botMemoryName(null, en), 'Bot memory');
  assert.equal(botHeldText({ botHeldWhy: 'budget' }, en), 'This bot-to-bot conversation went past 8 bot calls. Continue?');
  assert.equal(botCallStateText('waiting', { owner: { name: 'Dana' } }, en), "Waiting for Dana's confirmation");
  assert.equal(botSkippedText('fanout', en), 'Not called because one bot message can call at most 2 bots.');
  assert.equal(botFailureText('owner_busy', { owner: { name: 'Dana' } }, en), 'Dana has many requests waiting for confirmation. Please call again after the earlier ones are done.');
  assert.equal(botFailureText('nope', {}, en), '');
  assert.equal(aliasProblem('a@b', en), "That nickname can't be used. Please enter a different one.");
  assert.equal(messageAlert({ kind: 'mention', from: 'Ann', body: 'x' }, en).title, 'Ann · Mentioned you');
  assert.equal(senderName('Helper', true, false, en), 'Helper (bot)');
});

test('영어 글에는 한글이 없다', () => {
  for (const reason of ['owner_declined', 'owner_timeout', 'owner_busy', 'secret_withheld', 'isolation_failed', 'acp_others_off']) {
    for (const mine of [true, false]) noHangul(botFailureText(reason, { owner: { name: 'Dana' }, mine }, en), `${reason} ${mine}`);
  }
  for (const s of ['working', 'review', 'waiting', 'declined', 'failed', 'held', 'stopped']) noHangul(botCallStateText(s, {}, en), s);
  for (const k of Object.keys(BOT_SKIPPED)) noHangul(botSkippedText(k, en), k);
  for (const x of [true, false, null]) { noHangul(botMemoryName(x, en), 'memory'); noHangul(botMemoryRestored(x, en), 'restored'); noHangul(botOthersHere(x, en), 'others'); noHangul(botPlatformHere(x, en), 'platform'); }
  for (const key of ['bots.core.othersMoved', 'bots.core.followDefault', 'bots.core.chainHelp', 'bots.core.chainLive', 'bots.core.chainStop', 'bots.core.continue', 'bots.core.remembered', 'bots.core.legacyServiceBot', 'mobile.me.othersHelp', 'settings.bot.cMemoryHelp', 'misc.msg.askBot']) noHangul(en(key), key);
});

test('한국어: 사전의 글이 옛 상수·함수의 글과 글자 하나까지 같다', () => {
  assert.equal(ko('bots.core.othersMoved'), BOT_OTHERS_MOVED);
  assert.equal(ko('mobile.me.othersHelp'), BOT_OTHERS_HELP);
  assert.equal(ko('bots.core.followDefault'), FOLLOW_DEFAULT);
  assert.equal(ko('settings.bot.chain'), BOT_CHAIN);
  assert.equal(ko('bots.core.chainHelp'), BOT_CHAIN_HELP);
  assert.equal(ko('bots.core.chainLive'), BOT_CHAIN_LIVE);
  assert.equal(ko('bots.core.chainStop'), BOT_CHAIN_STOP);
  assert.equal(ko('bots.core.continue'), BOT_CONTINUE);
  assert.equal(ko('bots.core.remembered'), BOT_REMEMBERED);
  assert.equal(ko('bots.core.legacyServiceBot'), LEGACY_SERVICE_BOT);
  assert.equal(ko('bots.serviceBot'), SERVICE_BOT);
  assert.equal(ko('workspace.name'), WORKSPACE);
  assert.equal(ko('settings.bot.cMemory'), BOT_MEMORY_ALL);
  assert.equal(ko('settings.bot.cMemoryHelp'), BOT_MEMORY_HELP);
  assert.equal(ko('ai.memory.empty'), BOT_MEMORY_EMPTY);
  assert.equal(ko('misc.msg.askBot'), ASK_BOT);
  assert.equal(ko('bots.core.held'), BOT_HELD);
  assert.equal(ko('bots.core.heldBudget'), BOT_HELD_BUDGET);
  for (const k of Object.keys(BOT_SKIPPED)) assert.equal(ko(`bots.core.skipped.${k}`), BOT_SKIPPED[k], k);
  assert.equal(botSkippedText('offline'), BOT_SKIPPED.offline);
});

test('한국어: t 를 주지 않은 호출과 한국어 t 를 준 호출이 같고 옛 글과 같다', () => {
  assert.equal(defaultBotName('박밥'), '박밥님의 봇');
  assert.equal(defaultBotName(''), '알 수 없음님의 봇');
  assert.equal(defaultBotName('박밥', ko), defaultBotName('박밥'));
  assert.equal(authorLabelOf({ authorIsAi: true }), '알 수 없음님의 봇');
  assert.equal(botOthersHere(false), '이 채널에서 다른 사람이 내 봇 부르기');
  assert.equal(botPlatformHere(true), '이 다이렉트 메시지의 봇 플랫폼');
  assert.equal(botMemoryName(false), '채널 기억');
  assert.equal(botMemoryName(null), '봇 기억');
  assert.equal(botMemoryRestored(true), '서버의 다이렉트 메시지 기억이 예전 상태로 돌아가 있어 이 기기에 있던 기억으로 다시 맞췄어요. 다이렉트 메시지 기억을 확인해 주세요.');
  assert.equal(botCallStateText('waiting', { owner: { name: '박밥' } }), '박밥님의 확인을 기다려요');
  assert.equal(botCallStateText('waiting', { mine: true }), '내 확인을 기다려요');
  assert.equal(botCallStateText('working'), '답변 준비 중');
  assert.equal(botFailureText('isolation_failed', { owner: { name: '박밥' }, platform: 'Claude' }), '박밥님의 봇이 Claude를 안전 실행으로 돌리지 못해 답하지 못했어요.');
  assert.equal(botFailureText('acp_others_off', { owner: { name: '박밥' } }), '박밥님의 봇이 예전 판의 이 플랫폼 설정 때문에 답하지 못했어요. 박밥님이 앱을 업데이트하면 답할 수 있어요.');
  assert.equal(botHeldText({}), BOT_HELD);
  assert.equal(aliasProblem('가'.repeat(21)), '별칭은 20자까지 정할 수 있어요.');
  assert.equal(aliasProblem('철수님의 봇 도우미'), '별칭에는 ‘님의 봇’을 넣을 수 없어요. 다른 별칭을 입력해 주세요.');
});

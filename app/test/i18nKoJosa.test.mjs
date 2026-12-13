// 봇·플랫폼 이름 뒤 조사는 옛 botName.withJosa 와 같아야 한다(한글이 아닌 끝 글자는 받침 없음: 가·를).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { withJosa } from '../core/botName.mjs';
import { josa as roomJosa } from '../core/roomTerms.mjs';

const ko = createI18n('ko');
test('ko 사전의 봇 이름 조사가 withJosa 와 같다(Latin 이름)', () => {
  for (const name of ['GitHub Copilot', 'Grok', 'Cline', 'Devin', 'Charm', 'Claude', '도우미', '봇']) {
    assert.equal(ko.t('chat.choice.desc', { room: 'R', ai: name }), `‘R’에서 ${withJosa(name, '이가')} 내 요청을 처리하는 중이에요.`);
    assert.equal(ko.t('chat.form.desc', { room: 'R', ai: name }), `‘R’에서 ${withJosa(name, '이가')} 사용하는 도구가 물어요.`);
    assert.equal(ko.t('chat.fmt.notFound', { name }), `${withJosa(name, '을를')} 찾지 못했어요. 설치하고 로그인한 뒤 ‘다시 확인’을 눌러 주세요.`);
    const orig = (n) => { const j = roomJosa(n, '을/를'); return `이 Mac에서 ${n}${j.includes('(') ? '을' : j} 사용할 수 없어 `; }; // 옛 format.js cantUseText
    assert.equal(ko.t('chat.fmt.cantUseWs', { name }), `${orig(name)}지금은 작업 공간에 물을 수 없어요.`);
    assert.equal(ko.t('chat.fmt.cantUseBot', { name }), `${orig(name)}내 봇이 질문에 답하지 않아요.`);
  }
  assert.equal(ko.t('chat.choice.desc', { room: 'R', ai: 'Grok' }), '‘R’에서 Grok가 내 요청을 처리하는 중이에요.');
  assert.ok(ko.t('chat.fmt.notFound', { name: 'Grok' }).startsWith('Grok를 찾지'));
});

test('설정 봇 탭: 이름·플랫폼 바꾼 알림의 조사가 옛 글과 같다(Latin 이름)', () => {
  for (const name of ['Grok', 'Cline', 'Devin', 'Charm', 'Claude', 'GitHub Copilot', '도우미', '봇']) {
    const to = withJosa(name, '으로로');
    assert.equal(ko.t('settings.bot.renamed', { to, alias: name }), `봇 이름을 ${withJosa(name, '으로로')} 정했어요.`);
    assert.equal(ko.t('settings.bot.platformSet', { to, name, rooms: 0 }), `기본 플랫폼을 ${withJosa(name, '으로로')} 바꿨어요.`);
    assert.equal(ko.t('settings.bot.platformSet', { to, name, rooms: 3 }), `기본 플랫폼을 ${withJosa(name, '으로로')} 바꿨어요. 고정하지 않은 채널·다이렉트 메시지 3개도 바뀌었어요.`);
  }
  assert.equal(ko.t('settings.bot.renamed', { to: withJosa('Grok', '으로로'), alias: 'Grok' }), '봇 이름을 Grok로 정했어요.');
});

test('설정 봇 탭: 사전의 한국어 글이 core/botName.mjs 상수와 같다(상수가 사전으로 옮겨질 때까지 어긋남 방지)', async () => {
  const b = await import('../core/botName.mjs');
  const eq = (key, want, p) => assert.equal(ko.t(key, p), want, key);
  eq('settings.bot.cAlias', b.BOT_ALIAS);
  eq('settings.bot.aliasDesc', `${b.BOT_ALIAS_HELP} 기본 이름은 ‘Z’이에요.`, { name: 'Z' });
  eq('settings.bot.cPlatform', b.BOT_PLATFORM);
  eq('settings.bot.platformDesc', `${b.BOT_PLATFORM_HELP} 채널과 다이렉트 메시지마다 머리글의 내 봇에서 고정할 수 있어요.`);
  eq('settings.bot.cOthers', b.BOT_OTHERS);
  eq('settings.bot.othersDesc', `${b.BOT_OTHERS_HELP} 채널과 다이렉트 메시지마다 머리글의 내 봇에서 따로 정할 수 있어요.`);
  eq('settings.bot.cUsage', b.BOT_USAGE);
  eq('settings.bot.cUsageHelp', b.BOT_USAGE_HELP);
  eq('settings.bot.cChainUsage', b.BOT_CHAIN_USAGE);
  eq('settings.bot.cMemory', b.BOT_MEMORY_ALL);
  eq('settings.bot.cMemoryHelp', b.BOT_MEMORY_HELP);
  eq('settings.isolation.title', b.ISOLATION_TITLE);
  eq('settings.isolation.help', b.ISOLATION_HELP);
  eq('settings.isolation.missing', b.ISOLATION_MISSING);
  const L = b.ISOLATION_LABEL;
  eq('settings.isolation.stateOk', L.ok); eq('settings.isolation.stateStale', L.stale); eq('settings.isolation.stateFailed', L.failed);
  eq('settings.isolation.stateUnknown', L.unknown); eq('settings.isolation.stateChecking', L.checking);
  eq('settings.adminOnlyNote', '관리자에게만 보여요.');
});

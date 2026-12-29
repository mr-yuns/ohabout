// 봇·플랫폼 이름 뒤 조사는 withJosa 와 같아야 한다(한글이 아닌 끝 글자는 읽는 소리로: Grok이·Copilot을).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { withJosa } from '../core/botName.mjs';
import { josa as roomJosa } from '../core/roomTerms.mjs';

const ko = createI18n('ko');
test('ko 사전의 봇 이름 조사가 withJosa 와 같다(Latin 이름)', () => {
  for (const name of ['GitHub Copilot', 'Grok', 'Cline', 'Devin', 'Charm', 'Claude', '도우미', '봇']) {
    assert.equal(ko.t('chat.fmt.notFound', { name }), `${withJosa(name, '을를')} 설치하고 로그인해 주세요.`);
    const orig = (n) => { const j = roomJosa(n, '을/를'); return `이 Mac에서 ${n}${j.includes('(') ? '을' : j} 사용할 수 없어 `; }; // 옛 format.js cantUseText
    assert.equal(ko.t('chat.fmt.cantUseWs', { name }), `${orig(name)}지금은 작업 공간에 물을 수 없어요.`);
    assert.equal(ko.t('chat.fmt.cantUseBot', { name }), `${orig(name)}내 봇이 질문에 답하지 않아요.`);
  }
  assert.ok(ko.t('chat.fmt.notFound', { name: 'Grok' }).startsWith('Grok을 설치'));
});

test('설정 봇 탭: 사전의 한국어 글이 core/botName.mjs 상수와 같다(상수가 사전으로 옮겨질 때까지 어긋남 방지)', async () => {
  const b = await import('../core/botName.mjs');
  const eq = (key, want, p) => assert.equal(ko.t(key, p), want, key);
  eq('settings.bot.cAlias', b.BOT_ALIAS);
  eq('settings.bot.cPlatform', b.BOT_PLATFORM);
  eq('settings.bot.cUsage', b.BOT_USAGE);
  eq('settings.bot.cChainUsage', b.BOT_CHAIN_USAGE);
  eq('settings.bot.cMemory', b.BOT_MEMORY_ALL);
  eq('settings.isolation.title', b.ISOLATION_TITLE);
  const L = b.ISOLATION_LABEL;
  eq('settings.isolation.stateOk', L.ok); eq('settings.isolation.stateStale', L.stale); eq('settings.isolation.stateFailed', L.failed);
  eq('settings.isolation.stateUnknown', L.unknown); eq('settings.isolation.stateChecking', L.checking);
});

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

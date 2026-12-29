// 폰의 errorText: 코어가 열쇠(key·params)를 실어 던진 오류는 보는 사람의 언어로, 열쇠가 없으면 message, 그것도 없으면 대신할 글
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = fileURLToPath(new URL('..', import.meta.url));

test('errorText: 열쇠 → 지금 언어, 모르는 열쇠·열쇠 없음 → message, 없으면 대신할 글', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { errorText } = await server.ssrLoadModule('/src/ui/parts.jsx');
    const { setLocale } = await server.ssrLoadModule('@core/i18n/index.mjs');
    const err = Object.assign(new Error('메모는 10,000자까지 쓸 수 있어요.'), { key: 'core.memo.tooLong', params: { max: 10000 } });
    setLocale('ko');
    assert.equal(errorText(err), '메모는 10,000자까지 쓸 수 있어요.');
    assert.equal(errorText({ key: 'nav.app.saveFailed' }), '설정을 저장하지 못했어요.', '설정을 올리지도 이 폰에 적지도 못함(sharedSettings.js)');
    setLocale('en');
    assert.equal(errorText(err), 'A note can be up to 10,000 characters.');
    assert.equal(errorText({ key: 'nav.app.saveFailed' }), "Couldn't save the setting.");
    assert.equal(errorText(Object.assign(new Error('원문'), { key: 'no.such.key' })), '원문');
    assert.equal(errorText(new Error('서버 글')), '서버 글');
    assert.equal(errorText({}, 'fallback'), 'fallback');
    setLocale('ko');
  } finally { await server.close(); }
});

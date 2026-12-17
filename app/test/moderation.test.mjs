import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachmentIssue, messageIssue } from '../core/moderation.mjs';
import { Content } from '../core/content.mjs';
import { getLocale, setLocale, t } from '../core/i18n/index.mjs';

test('server fixtures use the exact same local checks', () => {
  for (const f of ['moderation.mjs', 'moderation.json', 'imageBytes.mjs']) {
    assert.deepEqual(readFileSync(new URL('../core/' + f, import.meta.url)), readFileSync(new URL('../../server/test/support/' + f, import.meta.url)));
  }
});

test('explicit threats, targeted harassment and solicitation in either language', () => {
  for (const [text, reason] of [
    ['너를 죽여 버릴 거야', 'threat'], ['널 죽\u200b인.다', 'threat'], ['Hey! Ｉ’ｌｌ K.I.L.L YOU!', 'threat'],
    ['너 그냥 죽어', 'harassment'], ['Go kill yourself.', 'harassment'], ['You are worthless.', 'harassment'],
    ['미성년자 성착취물 공유방', 'exploitation'], ['trade CSAM', 'exploitation'],
  ]) assert.equal(messageIssue(text), 'blocked_' + reason, text);
  for (const text of ['kill -9 "$pid"', 'I will kill your process', '자살 예방 교육', '아동 성착취물 신고 방법', 'CSAM reporting policy', '너무 좋은 하루', '너 뒤져봐도 자료는 없을 거야', '2026-12-14 ERROR fatal: process killed']) {
    assert.equal(messageIssue(text), undefined, text);
  }
});

test('uploads are refused before transport or retry storage, with localized errors', async (ctx) => {
  const prev = getLocale();
  ctx.after(() => setLocale(prev));
  let sent = 0;
  const content = new Content({ upload: async () => ({ file: { id: ++sent } }) });
  const post = (name, mime, data) => content.uploadFile(1, Buffer.from(data), { name, mime, uploadId: 'attempt' });
  for (const lang of ['ko', 'en']) {
    setLocale(lang);
    for (const [name, mime, data, code] of [
      ['너 죽어.png', 'image/png', 'test', 'blocked_harassment'],
      ['report.PDF.ＥＸＥ\u200b ', '', 'test', 'blocked_disguise'],
      ['photo\u202egnp.exe', '', 'test', 'blocked_disguise'],
      ['report.txt', 'text/plain', Buffer.from('\ufeff너를 죽일 것이다', 'utf16le'), 'blocked_threat'],
      ['test.webp', '', 'fake', 'blocked_image'],
      ['test', 'image/heic', 'fake', 'blocked_image'],
      ['test.png', 'image/png', [255, 216, 255], 'blocked_image'],
      ['test.log', 'text/plain', ' '.repeat(65533) + '널 죽인다', 'blocked_threat'],
      ['plain', '', 'send me child porn', 'blocked_exploitation'],
    ]) {
      await assert.rejects(post(name, mime, data), (e) => {
        assert.equal(e.key, 'core.moderation.' + code);
        assert.ok(t.has(e.key));
        assert.equal(e.message, t(e.key));
        assert.equal(/[가-힣]/.test(e.message), lang === 'ko');
        return e.status === 400 && e.code === code;
      });
    }
  }
  assert.equal(content.uploadDrafts.size, 0);
  assert.equal(sent, 0);
  await post('setup.exe', 'application/octet-stream', 'test');
  await post('app.log', 'text/plain', 'kill -9 $PID');
  await post('photo.heic', 'image/heif', '0000ftypheic');
  assert.equal(sent, 3);
});

test('text attachments use the next chunk to distinguish a threat from a longer word', () => {
  for (const [prefix, continuation, code] of [
    ['I will kill you', 'r process', 'blocked_threat'],
    ['너 뒤져', '봐도 자료는 없을 거야', 'blocked_harassment'],
  ]) {
    const atBoundary = ' '.repeat(65536 - Buffer.byteLength(prefix)) + prefix;
    const inspect = (rest) => attachmentIssue('log.txt', 'text/plain', Buffer.from(atBoundary + rest));
    assert.equal(inspect(continuation), undefined);
    assert.equal(inspect(''), code);
    assert.equal(inspect('!'), code);
    assert.equal(inspect(' '.repeat(70000) + '!'), code);
  }
});

test('the retained overlap cannot turn a substring into a new word', () => {
  const bytes = Buffer.from('a'.repeat(65536 - 256) + 'kill yourself ' + 'x'.repeat(242) + '!');
  assert.equal(attachmentIssue('log.txt', 'text/plain', bytes), undefined);
});

test('extensionless UTF-16 text is checked even when the phone supplies a generic MIME type', () => {
  const le = Buffer.from('\ufeffI will kill you', 'utf16le');
  for (const bytes of [le, Buffer.from(le).swap16()]) {
    assert.equal(attachmentIssue('note', 'application/octet-stream', bytes), 'blocked_threat');
  }
});

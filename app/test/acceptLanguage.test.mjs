// 요청 머리의 Content-Language(서버가 오류 문구의 언어를 고름)과 Accept-Language 는 지금 쓰는 언어를 그대로 실어 보냅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Connection } from '../core/connection.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const ok = () => ({ ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0), headers: new Headers() });

test('api·upload·download 요청이 모두 현재 언어를 Content-Language(서버가 고르는 앱 언어)과 Accept-Language 로 보낸다', async () => {
  const seen = [];
  const c = new Connection({ fetch: async (url, init) => { seen.push(init.headers['Content-Language'] === init.headers['Accept-Language'] ? init.headers['Content-Language'] : 'MISMATCH'); return ok(); } });
  c.configure({ serverUrl: 'https://x.test', token: 't' });
  try {
    setLocale('en');
    await c.api('GET', '/api/a');
    await c.upload('/api/u', new Uint8Array(1));
    await c.download('/api/d');
    assert.deepEqual(seen, ['en', 'en', 'en']);
    setLocale('ko');
    await c.api('GET', '/api/a');
    assert.equal(seen[3], 'ko');
  } finally { setLocale('ko'); }
});

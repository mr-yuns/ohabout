// 폰 웹뷰는 Authorization 때문에 모든 요청이 미리 묻기(CORS preflight)를 거칩니다. 앱이 보내는 머리는
// CORS 안전 목록이거나 서버의 CORS_ALLOW_HEADERS 에 있어야 하고, 아니면 폰의 모든 API 호출이 막힙니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SAFE = ['accept', 'accept-language', 'content-language', 'content-type'];
const allowed = /const CORS_ALLOW_HEADERS = '([^']+)'/.exec(read('../../server/src/server.js'))[1].split(',').map((h) => h.trim().toLowerCase());

for (const file of ['../core/connection.mjs', '../../mobile/src/bridge/session.js']) {
  test(`${file.split('/').pop()}: 보내는 머리는 모두 안전 목록이거나 서버가 허용함`, () => {
    const src = read(file);
    const names = new Set();
    for (const m of src.matchAll(/headers: \{([^}]*)\}/g)) for (const n of m[1].matchAll(/'([A-Za-z][\w-]*)'\s*:/g)) names.add(n[1].toLowerCase());
    assert.ok(names.has('x-room-proto') && names.has('content-language'), [...names].join(','));
    for (const n of names) assert.ok(SAFE.includes(n) || allowed.includes(n), `${n} 은 CORS 허용 목록에 없어요`);
  });
}

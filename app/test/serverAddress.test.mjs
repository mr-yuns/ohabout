import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainHttp, serverAddress } from '../electron/serverAddress.mjs';

test('서버 주소를 입력할 때 프로토콜 생략과 IPv6 루프백을 저장할 때와 같게 판정한다', () => {
  for (const address of ['http://[::1]:4610', '[::1]:4610', 'localhost:4610', '127.0.0.1', 'https://rooms.example', '']) {
    assert.equal(plainHttp(address), false, address);
  }
  for (const address of ['http://rooms.example', 'rooms.example:4610', 'http://[2001:db8::1]']) {
    assert.equal(plainHttp(address), true, address);
  }
});

test('다른 프로토콜은 HTTP 주소로 바꾸어 접속하지 않는다', () => {
  assert.equal(plainHttp('ftp://archive.example.invalid'), false);
  assert.throws(() => serverAddress('ftp://archive.example.invalid'), /HTTP.*HTTPS/);
  assert.throws(() => serverAddress('https://user@rooms.example'), /서버 주소/);
  assert.equal(serverAddress(' rooms.example:4610/api/ '), 'http://rooms.example:4610/api');
  assert.equal(serverAddress('https://rooms.example'), 'https://rooms.example');
});

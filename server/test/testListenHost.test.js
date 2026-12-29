// 시험 서버는 127.0.0.1 에만 들어요. 모든 주소(와일드카드)로 0번 포트를 들으면 macOS 에서 다른 프로세스가 같은 포트를 127.0.0.1 로 다시 묶어
// 127.0.0.1 로 가는 요청을 가로챌 수 있어요(여럿이 함께 시험을 돌릴 때 gamesFixes ⑦ 이 빈 응답·501 로 잇달아 실패하던 까닭).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('시험 파일의 listen(0, …)은 모두 127.0.0.1 을 줘요', () => {
  const dir = new URL('./', import.meta.url);
  const bad = readdirSync(dir).filter((f) => /\.test\.js$/.test(f)).flatMap((f) => readFileSync(new URL(f, dir), 'utf8').split('\n')
    .filter((l) => /\.listen\(\s*0\s*(,|\))/.test(l) && !/\.listen\(\s*0\s*,\s*'127\.0\.0\.1'/.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(bad, []);
});

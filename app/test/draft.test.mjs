import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnswer, tidySources, shortTitle, looksSensitive } from '../electron/draft.mjs';

test('공유·메모·제목·조사한 곳을 나눕니다', () => {
  const r = parseAnswer('[제목] 발송 이력 조회\n[공유]\n조회 API를 추가하면 가능합니다.\n- 기록은 채널별로 남습니다.\n[조사한 곳] a.js\nb.js\n[메모]\n상세 조사 기록 전체');
  assert.equal(r.title, '발송 이력 조회');
  assert.equal(r.share, '조회 API를 추가하면 가능합니다.\n- 기록은 채널별로 남습니다.');
  assert.equal(r.sources, 'a.js, b.js');
  assert.equal(r.memo, '상세 조사 기록 전체');
  assert.equal(r.needsReview, false);
});

test('제목 표기가 달라도(## [공유], **공유:**) 메모가 공유에 섞이지 않습니다', () => {
  const a = parseAnswer('## [제목] 발송 이력\n## [공유]\n가능합니다.\n## [메모]\nDB 비밀번호는 x, 담당자 사적 메모');
  assert.equal(a.share, '가능합니다.');
  assert.ok(!a.share.includes('비밀번호'));
  const b = parseAnswer('**제목:** 발송\n**공유:** 가능합니다.\n**메모:** 사적 메모');
  assert.equal(b.share, '가능합니다.');
});

test('메모 표지가 달라도(## 메모, **메모**, [상세 메모]) 공유에 섞이지 않고, 메모 구획이 없으면 확인 대기', () => {
  for (const mark of ['## 메모', '**메모**', '[상세 메모]', '메모:']) {
    const r = parseAnswer(`[제목] 주제\n[공유]\n가능합니다.\n${mark}\n사적인 상세 내용`);
    assert.equal(r.share, '가능합니다.', mark);
    assert.equal(r.needsReview, false, mark);
  }
  const noMemo = parseAnswer('[제목] 주제\n[공유]\n가능합니다.\n그리고 이건 사실 메모인데 표지가 없음');
  assert.equal(noMemo.needsReview, true);
  // 본문 안의 낱말은 구획으로 보지 않음
  const body = parseAnswer('[공유]\n공유 폴더는 그대로 둡니다.\n메모 기능은 없습니다.\n[메모]\nx');
  assert.equal(body.share, '공유 폴더는 그대로 둡니다.\n메모 기능은 없습니다.');
});

test('제목·조사한 곳의 비밀값, 변수 이름 꼴 비밀값도 잡습니다', () => {
  assert.equal(parseAnswer('[제목] x\n[공유]\n괜찮은 답\n[조사한 곳] .env (DB_PASSWORD=hunter2222)\n[메모]\nm').needsReview, true);
  for (const t of ['API_TOKEN=abcd1234', 'CLIENT_SECRET: zzzz9999', 'aws_secret_access_key = AbCdEf123456', 'Authorization: Bearer abcdefghijklmnop1234', 'postgres://user:pw1234@db.llm/app']) {
    assert.equal(looksSensitive(t), true, t);
  }
  assert.equal(looksSensitive('토큰 만료 시간은 30일입니다'), false);
  assert.equal(looksSensitive('https://example.com/a/b'), false);
});

test('공유 부분이 없으면 자동으로 올리지 않고 확인 대기로', () => {
  const r = parseAnswer('[제목] X\n[메모] 비밀 상세');
  assert.equal(r.formatOk, false);
  assert.equal(r.needsReview, true);
  const r2 = parseAnswer('조사를 마쳤습니다.\n가능합니다.');
  assert.equal(r2.needsReview, true);
});

test('비밀값처럼 보이면 확인 대기로', () => {
  assert.equal(parseAnswer('[공유]\n키는 AKIAABCDEFGHIJKLMNOP 입니다').needsReview, true);
  assert.equal(parseAnswer('[공유]\n-----BEGIN OPENSSH PRIVATE KEY-----').needsReview, true);
  assert.equal(looksSensitive('password: hunter22'), true);
  assert.equal(looksSensitive('비밀번호 정책은 8자 이상입니다'), false);
});

test('공유는 짧게 자릅니다', () => {
  const long = Array.from({ length: 60 }, (_, i) => `- 근거 ${i} `.padEnd(30, '가')).join('\n');
  const r = parseAnswer(`[공유]\n${long}\n[메모]\nx`);
  assert.ok(r.share.length <= 905);
  assert.ok(r.share.endsWith('…'));
});

test('짧은 제목', () => {
  assert.equal(shortTitle('@윤백엔드 방 서버 상태를 볼 수 있나요? 없다면 알려 주세요.'), '방 서버 상태를 볼 수 있나요?');
});

test('조사한 곳의 마크다운 링크와 절대 경로를 상대 경로로 줄입니다', () => {
  const root = '/Users/someone/work/api';
  const raw = '[A.java](/Users/someone/work/api/src/main/A.java:21), Loki 점검 서비스, `workspace/4.0.0` 검색, /Users/someone/notes/plan.md, [설계안](https://example.com/d)';
  assert.equal(tidySources(raw, root), 'src/main/A.java:21, Loki 점검 서비스, workspace/4.0.0 검색, plan.md, 설계안 https://example.com/d');
  assert.equal(tidySources('a.js, b.js'), 'a.js, b.js');
  assert.equal(parseAnswer(`[공유]\n답\n[조사한 곳] ${raw}\n[메모]\nm`, { root }).sources.startsWith('src/main/A.java:21, '), true);
});

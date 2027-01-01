import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceItems } from '../src/lib/sources.js';
import { liveFeed } from '../electron/ai/feed.mjs';
import { refOf } from '../electron/ai/claude.mjs';
import { parseAnswer, sourcesFromRefs } from '../electron/draft.mjs';

test('참고 자료 칩: "조사한 곳" 글을 웹 주소·파일·그 밖의 글로 나누고, 주소는 짧게 보여 줌', () => {
  assert.deepEqual(sourceItems('src/main/A.java:21, Loki 점검 서비스, https://docs.example.com/guide/install/?a=1, plan.md, src/main/A.java:21'), [
    { kind: 'file', text: 'src/main/A.java:21', label: 'src/main/A.java:21' },
    { kind: 'note', text: 'Loki 점검 서비스', label: 'Loki 점검 서비스' },
    { kind: 'url', text: 'https://docs.example.com/guide/install/?a=1', label: 'docs.example.com/guide/install' },
    { kind: 'file', text: 'plan.md', label: 'plan.md' },
  ]);
  assert.deepEqual(sourceItems(''), []);
  assert.deepEqual(sourceItems(undefined), []);
  // 긴 서브도메인으로 진짜 도메인을 가리지 못하게, 호스트는 끝까지 보여 주고 경로만 줄입니다.
  const long = sourceItems('https://github.com.team-ohabout-docs-mirror-signin.example/a/very/long/path/that/goes/on')[0];
  assert.ok(long.label.startsWith('github.com.team-ohabout-docs-mirror-signin.example'));
  assert.equal(sourceItems('https://docs.example.com/' + 'a'.repeat(80))[0].label, `docs.example.com/${'a'.repeat(30)}…`);
  // 스크립트 주소처럼 http(s) 가 아닌 것은 링크로 만들지 않습니다.
  assert.equal(sourceItems('javascript:alert(1)')[0].kind, 'note');
});

test('참고 자료 칩: 앱이 모은 목록은 종류를 그대로 쓰고, 찾아본 말은 링크가 아님', () => {
  assert.deepEqual(sourceItems([{ kind: 'file', text: 'README' }, { kind: 'search', text: 'node sqlite wal' }, { kind: 'url', text: 'https://a.example/' }, { kind: 'file', text: '' }]), [
    { kind: 'file', text: 'README', label: 'README' },
    { kind: 'search', text: 'node sqlite wal', label: 'node sqlite wal' },
    { kind: 'url', text: 'https://a.example/', label: 'a.example' },
  ]);
  // 찾아본 말이 주소 모양이어도 누를 수 있는 링크가 되지 않습니다(검색어는 방 글의 지시로 정해질 수 있음).
  assert.equal(sourceItems([{ kind: 'search', text: 'https://evil.example/x' }])[0].kind, 'search');
});

test('참고 자료 모으기: 읽은 파일은 작업 폴더 기준 경로로(폴더 밖이면 이름만), 같은 것은 한 번만', () => {
  assert.deepEqual(refOf('Read', { file_path: '/w/api/src/A.java' }, '/w/api'), ['file', 'src/A.java']);
  assert.deepEqual(refOf('Read', { file_path: '/Users/me/notes/plan.md' }, '/w/api'), ['file', 'plan.md']);
  // 붙인 파일은 붙인 이름으로(앱이 앞에 단 순번은 빼고). 내 폴더의 번호 붙은 이름은 그대로
  const batch = '/Users/me/Library/Application Support/ohabout/solo-files/k/1/9/0f0e0d0c-1111-4222-8333-444455556666';
  assert.deepEqual(refOf('Read', { file_path: `${batch}/01-README.md` }, '/w/api'), ['file', 'README.md']);
  assert.deepEqual(refOf('Read', { file_path: '/Users/me/notes/01-README.md' }, '/w/api'), ['file', '01-README.md']);
  assert.deepEqual(refOf('WebFetch', { url: 'https://a.example/x' }), ['url', 'https://a.example/x']);
  assert.equal(refOf('WebFetch', { url: 'file:///etc/passwd' }), null);
  assert.deepEqual(refOf('WebSearch', { query: 'sqlite wal' }), ['search', 'sqlite wal']);
  assert.equal(refOf('Grep', { pattern: 'x' }), null);
  const feed = liveFeed();
  feed.ref('file', 'src/A.java');
  feed.ref('file', 'src/A.java');
  feed.ref('url', 'https://a.example/x');
  feed.ref('file', '');
  assert.deepEqual(feed.refs(), [{ kind: 'file', text: 'src/A.java' }, { kind: 'url', text: 'https://a.example/x' }]);
});

test('조사한 곳: AI 가 비워 두면 실제로 읽은 파일과 웹 페이지로 채우고, AI 가 적었으면 그것을 씀', () => {
  const refs = [{ kind: 'file', text: 'src/A.java' }, { kind: 'search', text: 'sqlite wal' }, { kind: 'url', text: 'https://a.example/x' }];
  assert.equal(sourcesFromRefs(refs), 'src/A.java, https://a.example/x');
  assert.equal(sourcesFromRefs([{ kind: 'url', text: 'https://s3.example/f.pdf?X-Amz-Signature=abc&token=t#p' }]), 'https://s3.example/f.pdf');
  assert.equal(parseAnswer('[공유]\n답\n[메모]\nm', { refs }).sources, 'src/A.java, https://a.example/x');
  assert.equal(parseAnswer('[공유]\n답\n[조사한 곳] README\n[메모]\nm', { refs }).sources, 'README');
  // 채운 주소는 ? 뒤를 빼고 올리므로 쿼리에 든 비밀값이 방에 가지 않습니다.
  assert.equal(parseAnswer('[공유]\n답\n[메모]\nm', { refs: [{ kind: 'url', text: 'https://a.example/x?password=hunter2222' }] }).sources, 'https://a.example/x');
  // 경로에 든 비밀값은 그대로 비밀값 검사를 거칩니다.
  assert.equal(parseAnswer('[공유]\n답\n[메모]\nm', { refs: [{ kind: 'url', text: 'https://a.example/password=hunter2222' }] }).needsReview, true);
});

test('참고한 글의 수는 보는 사람의 언어로(옛 답의 댓글도 답글로)', async () => {
  const { contextCounts, sourceItems } = await import('../src/lib/sources.js');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const last = sourceItems('src/a.js, 채널의 최근 글 10개·댓글 1개 참고').at(-1);
  assert.deepEqual(last.context, { posts: 10, replies: 1 });
  assert.deepEqual(contextCounts('답글 2개 참고'), { posts: 0, replies: 2 });
  for (const text of ['참고', '문서 3개 참고', '채널의 최근 글', '']) assert.equal(contextCounts(text), null, text);
  assert.equal(createI18n('ko').t('misc.sources.context', last.context), '채널의 최근 글 10개·답글 1개');
  assert.equal(createI18n('en').t('misc.sources.context', last.context), '10 recent channel messages and 1 reply');
});

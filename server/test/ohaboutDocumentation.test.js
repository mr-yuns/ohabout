import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../src/server.js';
import { OHABOUT_SITE_ORIGIN } from '../src/ohabout-site/site-origin.mjs';
import { documentationRoutes } from '../src/ohabout-site/routes.mjs';

async function listen(t) {
  const room = createRoomServer({ backupDir: '', officialSite: 'on' });
  await new Promise(resolve => room.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await room.close(); room.db.close(); });
  return `http://127.0.0.1:${room.server.address().port}`;
}

test('공식 문서에서 의미 있는 양국어 경로와 현재 항목을 안내한다', async t => {
  const base = await listen(t);
  const pages = [
    ['/docs', 'Oh! About이란?', 'What is Oh! About?'],
    ['/docs/getting-started', '설치와 첫 시작', 'Install and get started'],
    ['/docs/home-and-notifications', '홈과 알림', 'Home and notifications'],
    ['/docs/workspaces', '워크스페이스', 'Workspaces'],
    ['/docs/channels-and-dms', '채널', 'Channels'],
    ['/docs/direct-messages', '다이렉트 메시지', 'Direct messages'],
    ['/docs/threads-files-and-search', '스레드, 파일과 검색', 'Threads, files, and search'],
    ['/docs/chat-with-bots', '메시지에서 봇 활용하기', 'Use bots in chat'],
    ['/docs/agents', '에이전트 연결', 'Connect an agent'],
    ['/docs/personal-bots', '개인 봇', 'Personal bots'],
    ['/docs/service-bots', '서비스 봇', 'Service bots'],
    ['/docs/games-and-polls', '게임과 투표', 'Games and polls'],
    ['/docs/games', '게임', 'Games'],
    ['/docs/polls', '투표', 'Polls'],
    ['/docs/agent-workspace', '에이전트 작업 공간', 'Agent workspaces'],
    ['/docs/sharing', '요청 이어받기와 결과 공유', 'Take over requests and share results'],
    ['/docs/privacy', '개인정보와 작업 범위', 'Privacy and access'],
    ['/docs/troubleshooting', '문제 해결', 'Troubleshooting'],
    ['/docs/contact', '문의하기', 'Contact us'],
  ];
  const documentationPaths = documentationRoutes.map(([, path]) => path);
  assert.deepEqual(pages.map(([path]) => path).sort(), documentationPaths.toSorted());
  for (const [path, ko, en] of pages) {
    for (const [prefix, lang, heading] of [['', 'en', en], ['/ko', 'ko', ko]]) {
      const response = await fetch(base + prefix + path);
      assert.equal(response.status, 200, prefix + path);
      assert.equal(response.headers.get('content-language'), lang);
      const html = await response.text();
      assert.ok(html.includes(`<h1>${heading}</h1>`), prefix + path);
      assert.ok(html.includes(`rel="canonical" href="${OHABOUT_SITE_ORIGIN}${prefix}${path}"`));
      assert.ok(html.includes(`hreflang="en" href="${OHABOUT_SITE_ORIGIN}${path}"`));
      assert.ok(html.includes(`hreflang="ko" href="${OHABOUT_SITE_ORIGIN}/ko${path}"`));
      assert.ok(html.includes(`hreflang="x-default" href="${OHABOUT_SITE_ORIGIN}${path}"`));
      assert.ok(html.includes(`href="${prefix}${path}" aria-current="page"`));
      assert.ok(html.includes('href="/ohabout-assets/docs.css"'));
      const article = html.match(/class="documentation-article"[\s\S]+?<\/article>/)?.[0];
      assert.ok(article);
      assert.doesNotMatch(article, />undefined</);
      assert.doesNotMatch(article, /영업팀|연구팀|고객 미팅|샘플|sales team|research team|client meeting|proposal channel|samples/i);
      assert.doesNotMatch(html, /href="#(?!content")[^"]+"/);
      if (path === '/docs') {
        assert.match(article, /Start with a conversation\. Take it further together\./);
        assert.match(article, /class="documentation-search" role="search" aria-label="[^"]+" hidden/);
        assert.match(article, /<input id="documentation-search-field" type="search"/);
        assert.match(article, /<p role="status" aria-atomic="true"/);
        assert.match(html, /<script defer src="\/ohabout-assets\/docs-search\.js"><\/script>/);
        const directory = article.match(/class="documentation-index-directory"[\s\S]+?<\/nav>/)?.[0];
        assert.match(directory, /ACP Agent Client Protocol"[^>]*><a href="(?:\/ko)?\/docs\/agents"/);
        assert.match(directory, / DM"[^>]*><a href="(?:\/ko)?\/docs\/direct-messages"/);
        for (const destination of documentationPaths.slice(1)) {
          assert.ok(directory?.includes(`href="${prefix}${destination}"`), destination);
        }
        assert.doesNotMatch(html, /<aside class="documentation-sidebar"|class="documentation-pagination"/);
      } else {
        assert.doesNotMatch(html, /docs-search\.js|id="documentation-search-field"/);
        const details = html.match(/class="documentation-sidebar-compact"[\s\S]+?<\/details>/)?.[0];
        for (const destination of documentationPaths) assert.ok(details?.includes(`href="${prefix}${destination}"`), destination);
        assert.ok(details?.includes(`class="documentation-current">${heading}</span>`));
        if (['/docs/getting-started', '/docs/games', '/docs/polls'].includes(path)) {
          assert.match(article, /<ol class="documentation-steps"><li/);
        }
        if (path === '/docs/sharing') {
          assert.match(article, /class="documentation-example"/);
          const preview = prefix ? 'agents' : 'agents-en';
          assert.ok(article.includes(`srcset="/ohabout-assets/media/${preview}-dark.webp"`));
          assert.ok(article.includes(`<img src="/ohabout-assets/media/${preview}.webp"`));
        }
      }
    }
  }
  for (const old of ['/guides/channel', '/ko/guides/workspace', '/features/share']) {
    assert.equal((await fetch(base + old)).status, 200);
  }
  assert.equal((await fetch(base + '/docs/unknown')).status, 404);
  const stylesheet = await fetch(base + '/ohabout-assets/docs.css');
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get('content-type'), /^text\/css/);
  assert.match(await stylesheet.text(), /\.documentation-sidebar-compact/);
  const searchScript = await fetch(base + '/ohabout-assets/docs-search.js');
  assert.equal(searchScript.status, 200);
  assert.match(searchScript.headers.get('content-type'), /^(?:application|text)\/javascript/);
});

test('서비스 봇 문서는 기능 제공 조건, 배치와 호출 권한, 폰에서 가능한 일, 이전 메시지를 양국어로 안내한다', async t => {
  const base = await listen(t);
  for (const [prefix, expected] of [
    ['/ko', ['기본적으로 꺼져', '별도로 활성화', '주인만 부를 수', '선택한 사람', '폰의 에이전트 탭', '옛 서비스 봇']],
    ['', ['off by default', 'separate server setting', 'Only you can call', 'selected people', 'On your phone', 'legacy service bot badge']],
  ]) {
    const html = await (await fetch(base + prefix + '/docs/service-bots')).text();
    for (const term of expected) assert.ok(html.includes(term), term);
    assert.doesNotMatch(html, /토큰 복사를 누르고|Copy the token to|Choose a bot type/);
  }
});

test('변경 내역은 확인된 Mac 릴리스만 최신 시간순으로 양국어 페이지에 표시한다', async t => {
  const base = await listen(t);
  for (const [path, language, title, latest] of [
    ['/ko/changelog', 'ko', '변경 내역', '새 이름과 앱 아이콘'],
    ['/changelog', 'en', 'Changelog', 'A new name and app icon'],
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-language'), language);
    const html = await response.text();
    assert.ok(html.includes(`<h1>${title}</h1>`));
    assert.ok(html.includes(`<h2>${latest}</h2>`));
    assert.deepEqual(
      [...html.matchAll(/id="version-(\d+\.\d+\.\d+)"/g)].map(match => match[1]),
      ['1.0.45', '1.0.44', '1.0.43', '1.0.41'],
    );
    assert.match(html, /datetime="2026-12-03"/);
    assert.ok(html.includes('href="https://github.com/mr-yuns/ohabout/releases/latest"'));
  }
});

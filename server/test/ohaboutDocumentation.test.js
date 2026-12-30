import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRoomServer } from '../src/server.js';
import { OHABOUT_SITE_ORIGIN } from '../src/ohabout-site/site-origin.mjs';
import { documentationRoutes } from '../src/ohabout-site/routes.mjs';
import { escapeHtml } from '../src/ohabout-site/standalone.mjs';
import { releaseHistory, releaseWords } from '../../app/src/lib/whatsNew.js';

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
    ['/ko', ['기본적으로 꺼져', '별도로 활성화', '주인만 부를 수', '선택한 사람', '폰의 에이전트 탭', '옛 서비스 봇', '처음 켤 때는 봇이 사용할 에이전트에 자료를 보내도 되는지 물어요', '허용을 철회하면 자동 실행도 멈춰요']],
    ['', ['off by default', 'separate server setting', 'Only you can call', 'selected people', 'On your phone', '“Old service bot” badge', 'asks whether the bot can send data', 'automations stop too']],
  ]) {
    const html = await (await fetch(base + prefix + '/docs/service-bots')).text();
    for (const term of expected) assert.ok(html.includes(term), term);
    assert.doesNotMatch(html, /관리 화면이 없어요|no service bot management screen/);
    assert.doesNotMatch(html, /토큰 복사를 누르고|Copy the token to|Choose a bot type/);
  }
});

test('채널·작업 공간·계정 문서는 지금 앱의 이름과 동작을 양국어로 안내한다', async t => {
  const base = await listen(t);
  for (const [path, right, wrong] of [
    ['/ko/docs/channels-and-dms', ['공개 채널은 워크스페이스의 누구나', '채널 둘러보기'], /새 채널은 비공개예요/],
    ['/docs/channels-and-dms', ['Anyone in the workspace can find a public channel'], /New channels created on Mac are private/],
    ['/ko/docs/home-and-notifications', ['iPhone에서 찾고 확인하기', '에이전트 사용 한도 보기'], /undefined/],
    ['/docs/home-and-notifications', ['Search and check notifications on iPhone', 'Check your agent usage limits'], /undefined/],
    ['/ko/docs/threads-files-and-search', ['쓴 차례대로 저절로 보내요'], /undefined/],
    ['/docs/threads-files-and-search', ['in the order you wrote them'], /undefined/],
    ['/ko/docs/agents', ['마지막으로 선택한 값으로 시작하고'], /줄을 펼치면 기본 모델/],
    ['/docs/agents', ['starts with your last choices'], /Expand the connected agent’s row/],
    ['/ko/docs/agent-workspace', ['채널 내용 먼저 살펴보기', '결정 목록에도 남기기', '/로 스킬과 명령 찾기'], /이 답으로 결정|진행 현황/],
    ['/docs/agent-workspace', ['Review the channel first', 'Also save as a decision', 'Find skills and commands with /'], /your agent starts work/],
    ['/ko/docs/privacy', ['참여하던 채널과 다이렉트 메시지를 다시 볼 수 있어요', 'Mac의 설정 › 계정'], /iPhone의 설정에서 내 프로필을 누른 뒤/],
    ['/docs/privacy', ['you can see the channels and direct messages you were in again', 'Settings › Account on Mac'], /open Settings on iPhone, tap/],
    ['/ko/docs/games', ['조작 없는지 확인'], /공정성 확인/],
    ['/docs/games', ['Check the result is fair'], /Fairness check/],
    ['/ko/docs/troubleshooting', ['iPhone에서 보낸 작업이 시작되지 않아요', '나중에 저절로 실행되지 않아요', '에이전트의 로그인 문제'], /다시 켜지면 저절로 실행/],
    ['/docs/troubleshooting', ['A task I sent from iPhone does not start', 'does not run later by itself', 'the agent needs attention, not the connection'], /runs automatically once/],
  ]) {
    const html = await (await fetch(base + path)).text();
    for (const term of right) assert.ok(html.includes(term), `${path}: ${term}`);
    assert.doesNotMatch(html, wrong, path);
  }
});

test('변경 내역은 앱의 릴리스 노트(app/src/whats-new.md)와 같은 글을 최신순으로 양국어 페이지에 표시한다', async t => {
  const notes = releaseHistory(await readFile(new URL('../../app/src/whats-new.md', import.meta.url), 'utf8'));
  assert.ok(notes.length > 0);
  const base = await listen(t);
  for (const [path, language, title] of [['/ko/changelog', 'ko', '변경 내역'], ['/changelog', 'en', 'Changelog']]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-language'), language);
    const html = await response.text();
    assert.ok(html.includes(`<h1>${title}</h1>`));
    assert.deepEqual([...html.matchAll(/id="version-(\d+\.\d+\.\d+)"/g)].map(match => match[1]), notes.map(note => note.id));
    assert.deepEqual([...html.matchAll(/datetime="([^"]+)"/g)].map(match => match[1]), notes.map(note => note.date));
    const text = html.match(/<ol class="changelog-entries"[\s\S]+?<\/ol>/)[0].replace(/<[^>]+>/g, '');
    for (const note of notes) {
      const { intro, groups } = releaseWords(note, language);
      for (const words of [intro, ...groups.flatMap(({ title: group, items }) => [group, ...items.flatMap(item => [item.name, item.text])])].filter(Boolean)) {
        assert.ok(text.includes(escapeHtml(words)), `${path}: ${words} (whats-new.md 를 고쳤으면 node app/scripts/release-notes.mjs --site)`);
      }
    }
    assert.doesNotMatch(html, /1\.0\.(?:4[1-9]|[5-9]\d)\b/, '번호를 새로 시작하기 전의 버전은 싣지 않음');
    assert.ok(html.includes('href="https://github.com/mr-yuns/ohabout/releases/latest"'));
  }
});

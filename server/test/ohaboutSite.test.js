import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { OHABOUT_SITE_ORIGIN } from '../src/ohabout-site/site-origin.mjs';

async function site(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-website-'));
  const ohabout = createRoomServer({ dbPath: join(dir, 'rooms.db'), downloadDir: dir, backupDir: '', officialSite: 'on', ...options });
  await new Promise((resolve) => ohabout.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await ohabout.close(); ohabout.db.close(); await rm(dir, { recursive: true, force: true }); });
  return { base: `http://127.0.0.1:${ohabout.server.address().port}`, dir };
}

test('한영 제품·활용·가이드·설치 페이지는 공개 GET 및 HEAD에 해당 언어와 CSP로 응답한다', async (t) => {
  const { base } = await site(t);
  const paths = ['', '/features', '/features/channel', '/features/workspace', '/features/share',
    '/use-cases', '/use-cases/conversation', '/use-cases/planning', '/use-cases/personal', '/use-cases/sharing',
    '/guides', '/guides/channel', '/guides/workspace', '/guides/share', '/install'];
  for (const [prefix, lang] of [['', 'en'], ['/ko', 'ko']]) {
    const headings = new Set();
    for (const path of paths) {
      const url = base + prefix + path;
      const res = await fetch(url);
      assert.equal(res.status, 200, url);
      assert.equal(res.headers.get('content-language'), lang);
      assert.match(res.headers.get('content-security-policy'), /script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'/);
      assert.match(res.headers.get('content-type'), /^text\/html/);
      const html = await res.text();
      assert.match(html, new RegExp(`<html[^>]+lang="${lang}"`));
      const pageUrl = OHABOUT_SITE_ORIGIN + (prefix + path || '/');
      assert.ok(html.includes(`rel="canonical" href="${pageUrl}"`), pageUrl);
      for (const code of ['en', 'ko']) {
        const altPath = (code === 'ko' ? '/ko' : '') + path || '/';
        assert.ok(html.includes(`hreflang="${code}" href="${OHABOUT_SITE_ORIGIN}${altPath}"`), pageUrl);
      }
      assert.ok(html.includes(`hreflang="x-default" href="${OHABOUT_SITE_ORIGIN}${path || '/'}"`), pageUrl + ' x-default 는 영어(기본) 주소');
      const title = html.match(/<h1\b[^>]*>([\s\S]+?)<\/h1>/i)?.[1];
      assert.ok(title, url);
      assert.match(html, /<title>[^<]+ · Oh! About<\/title>/, url);
      assert.ok(html.includes('<meta property="og:site_name" content="Oh! About">'), url);
      assert.ok(html.includes('ohabout'), url);
      headings.add(title);
      assert.doesNotMatch(html, /href="[^"]*(?:#features|\?feature=|\?case=)/, url);
      if (!path) {
        const header = html.match(/<header class="nav"[\s\S]*?<\/header>/)[0];
        assert.doesNotMatch(header, /\/(docs|changelog)"/);
        assert.ok(header.includes('aria-label="GitHub"') && header.includes('hreflang='));
        assert.ok(html.includes('href="https://github.com/mr-yuns/ohabout/releases"'));
        assert.doesNotMatch(html, /가입 승인 필요|Account approval required/);
        for (const link of ['/docs', '/install', '/support', '/privacy', '/terms']) {
          assert.ok(html.includes(`href="${prefix}${link}"`), url + ' → ' + link);
        }
      }
      const head = await fetch(url, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get('content-language'), lang);
      assert.equal(await head.text(), '');
    }
    assert.equal(headings.size, paths.length, '서로 다른 경로가 같은 화면으로 연결되지 않아야 합니다.');
  }
  assert.equal((await fetch(base + '/ko/')).headers.get('content-language'), 'ko');
  assert.equal((await fetch(base + '/guides/unknown')).status, 404);
  assert.equal((await fetch(base + '/features/unknown')).status, 404);
  assert.equal((await fetch(base + '/ko/use-cases/constructor')).status, 404);
  assert.equal((await fetch(base + '/en/use-cases/constructor', { redirect: 'manual' })).status, 404, '없는 주소는 옮기지 않고 404');
});

test('한영 홈의 탭과 각 장면이 밝게·어둡게 그림과 해당 동작의 사용 문서에 연결된다', async (t) => {
  const { base } = await site(t);
  const chapters = {
    agents: { 'team-review': 'agent-workspace', 'team-flow': 'agent-workspace', agents: 'sharing', workspace: 'agent-workspace', share: 'agent-workspace' },
    bots: { channel: 'chat-with-bots', 'personal-bot': 'personal-bots', 'service-bots': 'service-bots' },
    channel: { poll: 'polls', game: 'games', dm: 'direct-messages', 'find-files': 'threads-files-and-search', 'dm-thread': 'threads-files-and-search' },
    home: { 'first-steps': 'getting-started', 'team-workspace': 'workspaces', 'home-next': 'channels-and-dms', 'channel-create': 'channels-and-dms', 'connect-agent': 'agents' },
    iphone: { home: 'home-and-notifications', 'phone-thread': 'threads-files-and-search', 'orbit-phone-task': 'agent-workspace' },
  };
  for (const prefix of ['', '/ko']) {
    const html = await (await fetch(base + prefix)).text();
    assert.ok(html.includes(prefix ? '각자의 AI로,' : 'Your AI agents.'));
    const hero = html.match(/<figure class="show"[\s\S]+?<\/figure>/)[0];
    assert.ok(hero.includes(`data-light="/ohabout-assets/media/team-review${prefix ? '' : '-en'}.mp4"`));
    assert.deepEqual([...hero.matchAll(/data-chapter="(\d+)"/g)].map(m => Number(m[1])), [0, 23, 40]);
    assert.ok(hero.includes('Sophia') && hero.includes('Daniel') && hero.includes('data-narration-line'));
    assert.doesNotMatch(html, /산책로|주말 모임|weekend plans|walking route|meetup guide/i);
    assert.ok(html.includes('Claude Code') && html.includes('Codex'));
    assert.ok(html.includes('href="#tour"') && html.includes('id="tour"'));
    assert.ok(html.includes(`href="${prefix}/docs/agent-workspace"`));
    assert.ok(html.includes(prefix ? 'CONTRIBUTING.ko.md' : 'CONTRIBUTING.md'));
    assert.ok(html.includes('data-watch') && html.includes('id="faq"'));
    assert.doesNotMatch(html, /media\/(?:orbit-hero|service-setup|orbit-phone-home)/);
    assert.match(html.match(/<footer[\s\S]+?<\/footer>/)[0], /<span lang="en">Oh! About us\.<\/span>/);
    assert.ok(html.includes('property="og:image" content="https://www.ohabout.com/ohabout-assets/media/social.jpg"'));
    assert.ok(html.includes('id="iphone"'));
    const catalog = new Set(Object.values(chapters).flatMap(group => Object.keys(group)));
    assert.deepEqual(new Set([...html.matchAll(/data-scene="([^"]+)"/g)].map(m => m[1])), catalog);
    for (const [id, clips] of Object.entries(chapters)) {
      if (id !== 'iphone') {
        assert.match(html, new RegExp(`<button class="feat" type="button" data-tab="${id}" aria-pressed="${id === 'agents'}">`));
      }
      const stage = id === 'iphone' ? html.split('<section id="iphone"')[1].split('</section>')[0]
        : html.split(`<div class="stage" data-panel="${id}"`)[1].split('<div class="stage"')[0].split('</section>')[0];
      for (const [clip, path] of Object.entries(clips)) {
        assert.ok(stage.includes(`data-tab="${clip}"`) || Object.keys(clips).length === 1, clip);
        const figure = stage.split(`<figure class="shot" data-panel="${clip}"`)[1].split('</figure>')[0];
        assert.ok(figure.includes(`href="${prefix}/docs/${path}"`), clip);
        const stem = prefix ? clip : `${clip}-en`;
        assert.ok(figure.includes(`src="/ohabout-assets/media/${stem}.webp"`));
        assert.ok(figure.includes(`data-light="/ohabout-assets/media/${stem}.mp4"`));
        assert.ok(figure.includes(`data-dark="/ohabout-assets/media/${stem}-dark.mp4"`));
        assert.ok(figure.includes(`srcset="/ohabout-assets/media/${stem}-dark.webp"`));
        assert.equal((await fetch(`${base}${prefix}/docs/${path}`)).status, 200);
        for (const name of [stem, stem + '-dark']) {
          const film = await fetch(`${base}/ohabout-assets/media/${name}.mp4`, { method: 'HEAD' });
          assert.equal(film.status, 200, name);
          assert.equal(film.headers.get('content-type'), 'video/mp4');
          assert.equal(film.headers.get('accept-ranges'), 'bytes');
          assert.ok(Number(film.headers.get('content-length')) > 1024);
          const result = await fetch(`${base}/ohabout-assets/media/${name}.webp`, { method: 'HEAD' });
          assert.equal(result.status, 200, name);
          assert.ok(Number(result.headers.get('content-length')) > 0);
          assert.ok(Number(result.headers.get('content-length')) <= 400 * 1024, name + ' 은 400KB 이하여야 합니다.');
        }
      }
    }
    for (const route of ['/features/workspace', '/guides/share', '/use-cases/planning', '/docs/agent-workspace', '/docs/sharing']) {
      const detail = await (await fetch(base + prefix + route)).text();
      assert.match(detail, /data-enlarge/, route);
      assert.match(detail, /<dialog class="zoom-dialog"/, route);
      if (route.endsWith('planning') || route.endsWith('agent-workspace')) assert.ok(detail.includes('media/team-review'), route);
    }
    assert.doesNotMatch(html, /<track\b|data-preview|data-conversation-flow|section-\d+/i);
  }
});

test('이전 기능·사례 주소는 자바스크립트 없이도 요청한 독립 페이지로 이동한다', async (t) => {
  const { base } = await site(t);
  for (const [path, target] of [
    ['/?feature=workspace', '/features/workspace'], ['/?feature=overview', '/features'],
    ['/ko?feature=share', '/ko/features/share'], ['/ko/use-cases?case=research', '/ko/use-cases/personal'],
    ['/use-cases/sales', '/use-cases/conversation'],
  ]) {
    const redirect = await fetch(base + path, { redirect: 'manual' });
    assert.equal(redirect.status, 302, path);
    assert.equal(redirect.headers.get('location'), target, path);
    const page = await fetch(base + path);
    assert.equal(page.url, base + target);
    assert.equal(page.status, 200);
    const html = await page.text();
    const escaped = target.replaceAll('/', '\\/');
    assert.match(html, new RegExp(`class="tab" href="${escaped}"[^>]*aria-current="true"`), path);
  }
  for (const path of ['/?feature=constructor', '/ko/use-cases?case=unknown']) {
    assert.equal((await fetch(base + path, { redirect: 'manual' })).status, 200);
  }
});

test('한영 안내는 공식 주소를 표시하고 설치 파일과 스크립트는 현재 배포 서버에서 받는다', async (t) => {
  const publicUrl = 'https://new.example.test';
  const { base, dir } = await site(t, { publicUrl });
  const headers = { host: 'another.example.test', 'x-forwarded-proto': 'untrusted' };
  const pkg = 'ohabout-1.2.3-arm64.zip';
  const homeAction = async (prefix) => {
    const html = await (await fetch(base + prefix + '/')).text();
    assert.ok(html.includes(prefix ? '>App Store · 출시 예정<' : '>App Store · Coming soon<'));
    assert.ok(html.includes('href="https://github.com/mr-yuns/ohabout">GitHub</a>'));
    return html.match(/<div class="acts">\s*<a class="btn pri" href="([^"]+)"><svg[\s\S]*?<\/svg>([^<]+)<\/a>/)?.slice(1);
  };
  assert.deepEqual(await homeAction(''), ['/install', 'Mac install guide']);
  assert.deepEqual(await homeAction('/ko'), ['/ko/install', 'Mac 설치 안내']);
  for (const path of ['/install', '/ko/install']) {
    assert.ok(!(await (await fetch(base + path, { headers })).text()).includes('/download/' + pkg));
  }
  await writeFile(join(dir, pkg), 'test zip');
  await writeFile(join(dir, 'version.json'), JSON.stringify({ version: '1.2.3', arch: 'arm64', file: pkg, sha256: 'aa' }));
  assert.deepEqual(await homeAction(''), ['/download/' + pkg, 'Download for Mac']);
  assert.deepEqual(await homeAction('/ko'), ['/download/' + pkg, 'Mac 다운로드']);
  for (const path of ['/install', '/ko/install']) {
    const html = await (await fetch(base + path, { headers })).text();
    // 두 안내 모두 ?lang= 으로 그 언어의 스크립트를 받아요. zsh 에서 ? 가 글로가 되지 않게 주소를 따옴표로 묶어요.
    const code = path === '/install' ? 'en' : 'ko';
    assert.ok(html.includes(`curl -fsSL &quot;${OHABOUT_SITE_ORIGIN}/install.sh?lang=${code}&quot; | bash`), path);
    assert.ok(html.includes(`href="/install.sh?lang=${code}"`), path);
    assert.ok(html.includes(code === 'en' ? 'Open Anyway' : '그래도 열기'), path);
    assert.ok(html.includes(code === 'en' ? 'drag OhAbout into your Applications folder' : '응용 프로그램 폴더로 끌어다 놓은 뒤'), path);
    assert.ok(html.includes(code === 'en' ? 'press ⌘ and Space to open Spotlight and search for OhAbout' : 'Spotlight를 열고 OhAbout을 검색해도 돼요'), path);
    assert.ok(html.includes(code === 'en' ? 'The installed app is named OhAbout.' : '설치된 앱 이름은 OhAbout이에요.'), path);
    assert.ok(html.includes(code === 'en' ? 'href="/docs/agents"' : 'href="/ko/docs/agents"'), path);
    assert.ok(html.includes(code === 'en' ? 'first company administrator' : '첫 회사 관리자'), path);
    assert.ok(html.includes(code === 'en' ? 'automatic signup' : '바로 가입'), path);
    assert.ok(html.includes('/download/' + pkg), path);
    assert.ok(html.indexOf('/download/' + pkg) < html.indexOf('install-terminal'), path);
    assert.ok(!html.includes(publicUrl));
    assert.ok(!html.includes('another.example.test'));
  }
  assert.ok((await (await fetch(base + '/install.sh', { headers })).text()).includes(`SERVER="${publicUrl}"`));
  assert.equal(await (await fetch(base + '/download/' + pkg)).text(), 'test zip');
});

test('설치 화면은 ohabout 배포본의 내려받기 링크를 보이고 리브랜딩 안내는 두지 않는다', async (t) => {
  const { base, dir } = await site(t);
  const file = 'ohabout-1.0.45-arm64.zip';
  await writeFile(join(dir, file), 'test');
  await writeFile(join(dir, 'version.json'), JSON.stringify({ file, version: '1.0.45', arch: 'arm64' }));
  for (const [path, notice] of [['/ko/install', '리브랜딩 이전 배포본'], ['/install', 'an earlier release']]) {
    const html = await (await fetch(base + path)).text();
    assert.equal(html.includes(notice), false);
    assert.ok(html.includes('href="/download/' + file + '"'));
  }
});

test('허용된 공개 에셋에 올바른 MIME·HEAD를 제공하며 미등록 파일은 노출하지 않는다', async (t) => {
  const { base } = await site(t);
  const assets = [
    ['site.js', 'text/javascript'], ['site.css', 'text/css'], ['tokens.css', 'text/css'], ['docs.css', 'text/css'],
    ['docs-search.js', 'text/javascript'], ['favicon.svg', 'image/svg+xml'], ['apple-touch-icon.png', 'image/png'], ['mail-logo.png', 'image/png'],
    ['mark.svg', 'image/svg+xml'], ['lockup.svg', 'image/svg+xml'], ['site-lockup.svg', 'image/svg+xml'],
    ['media/team-review.webp', 'image/webp'], ['media/team-review-dark.webp', 'image/webp'],
    ['media/social.jpg', 'image/jpeg'], ['media/valley.webp', 'image/webp'], ['media/agents.webp', 'image/webp'], ['media/home-dark.webp', 'image/webp'],
  ];
  for (const name of ['channel', 'workspace', 'share']) assets.push([`media/${name}.webp`, 'image/webp'], [`media/${name}-dark.webp`, 'image/webp']);
  for (const [path, type] of assets) {
    const head = await fetch(`${base}/ohabout-assets/${path}?v=1`, { method: 'HEAD' });
    assert.equal(head.status, 200, path);
    assert.equal(head.headers.get('content-type').split(';')[0], type);
    assert.equal(head.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Number(head.headers.get('content-length')) > 0, path);
    assert.equal(await head.text(), '');
  }
  // 바뀌지 않은 파일은 다시 받지 않게: ETag·Last-Modified 로 다시 물으면 304(본문 없음)
  const first = await fetch(`${base}/ohabout-assets/media/agents.webp`);
  const etag = first.headers.get('etag');
  const lastModified = first.headers.get('last-modified');
  assert.match(etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
  assert.ok(lastModified);
  await first.arrayBuffer();
  const again = await fetch(`${base}/ohabout-assets/media/agents.webp`, { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  assert.equal((await fetch(`${base}/ohabout-assets/media/agents.webp`, { headers: { 'If-Modified-Since': lastModified } })).status, 304);
  const changed = await fetch(`${base}/ohabout-assets/media/agents.webp`, { headers: { 'If-None-Match': 'W/"0-0"' } });
  assert.equal(changed.status, 200, '다른 ETag 면 새로 받아요');
  await changed.arrayBuffer();
  // 앱 미리보기 영상: 등록돼 있고(404 아님), HEAD 와 Range(206·416)·Accept-Ranges 를 지원해요(Safari 는 Range 가 없으면 재생하지 못해요).
  for (const name of ['team-review', 'channel', 'poll', 'phone-thread']) {
    for (const file of [`${name}.mp4`, `${name}-dark.mp4`, `${name}-en.mp4`, `${name}-en-dark.mp4`]) {
      const url = `${base}/ohabout-assets/media/${file}`;
      const head = await fetch(url, { method: 'HEAD' });
      assert.equal(head.status, 200, file);
      assert.equal(head.headers.get('content-type'), 'video/mp4');
      assert.equal(head.headers.get('accept-ranges'), 'bytes');
      assert.equal(await head.text(), '');
      const size = Number(head.headers.get('content-length'));
      assert.ok(size > 0, file);
      const whole = Buffer.from(await (await fetch(url)).arrayBuffer());
      assert.equal(whole.length, size);
      const part = await fetch(url, { headers: { Range: 'bytes=0-99' } });
      assert.equal(part.status, 206);
      assert.equal(part.headers.get('content-range'), `bytes 0-99/${size}`);
      assert.equal(part.headers.get('content-length'), '100');
      assert.equal(part.headers.get('accept-ranges'), 'bytes');
      assert.deepEqual(Buffer.from(await part.arrayBuffer()), whole.subarray(0, 100));
      const open = await fetch(url, { headers: { Range: `bytes=${size - 10}-` } });
      assert.equal(open.status, 206);
      assert.equal(open.headers.get('content-range'), `bytes ${size - 10}-${size - 1}/${size}`);
      assert.deepEqual(Buffer.from(await open.arrayBuffer()), whole.subarray(size - 10));
      const tail = await fetch(url, { headers: { Range: 'bytes=-25' } });
      assert.equal(tail.status, 206);
      assert.deepEqual(Buffer.from(await tail.arrayBuffer()), whole.subarray(size - 25));
      const clamped = await fetch(url, { headers: { Range: `bytes=${size - 5}-${size + 999}` } });
      assert.equal(clamped.status, 206);
      assert.equal(clamped.headers.get('content-range'), `bytes ${size - 5}-${size - 1}/${size}`);
      await clamped.arrayBuffer();
      for (const bad of [`bytes=${size}-`, `bytes=${size + 5}-${size + 9}`, 'bytes=-0', 'bytes=9-3']) {
        const rejected = await fetch(url, { headers: { Range: bad } });
        assert.equal(rejected.status, 416, bad);
        assert.equal(rejected.headers.get('content-range'), `bytes */${size}`);
        await rejected.arrayBuffer();
      }
      const ignored = await fetch(url, { headers: { Range: 'items=0-5' } });
      assert.equal(ignored.status, 200, '모르는 단위는 전체 파일로 답해요');
      await ignored.arrayBuffer();
      const etagged = (await fetch(url)).headers.get('etag');
      const cached = await fetch(url, { headers: { 'If-None-Match': etagged } });
      assert.equal(cached.status, 304);
      assert.equal(cached.headers.get('accept-ranges'), 'bytes');
      const stale = await fetch(url, { headers: { Range: 'bytes=0-9', 'If-Range': 'W/"0-0"' } });
      assert.equal(stale.status, 200, 'If-Range 가 다르면 전체 파일');
      await stale.arrayBuffer();
    }
  }
  // 옛 영상·자막과 코드·DB 같은 등록하지 않은 파일은 내주지 않습니다.
  for (const name of ['page.mjs', '__proto__', 'media/nope.mp4', 'media/nope-dark.mp4', 'media/phone-home.mp4', 'media/channel.ko.vtt', 'info.css', 'footer.css', '%2e%2e%2fserver.js']) {
    assert.equal((await fetch(`${base}/ohabout-assets/${name}`)).status, 404, name);
  }
});

test('쪽 머리에서 새 파비콘과 스타일·스크립트를 불러오고 인라인 스타일을 쓰지 않는다', async (t) => {
  const { base } = await site(t);
  for (const path of ['/', '/features', '/docs', '/install', '/ko/changelog']) {
    const html = await (await fetch(base + path)).text();
    assert.ok(html.includes('rel="icon" href="/ohabout-assets/favicon.svg" type="image/svg+xml"'), path);
    assert.ok(html.includes('rel="apple-touch-icon" href="/ohabout-assets/apple-touch-icon.png"'), path);
    assert.ok(html.includes('href="/ohabout-assets/tokens.css"') && html.includes('href="/ohabout-assets/site.css"'), path);
    assert.ok(html.includes('<script src="/ohabout-assets/site.js"></script>'), path);
    assert.doesNotMatch(html, /<style\b|\sstyle="|<script(?![^>]*\ssrc=)/, path + ': CSP(style-src·script-src self)를 지켜야 합니다.');
    assert.match(html, /<header class="nav" data-nav>[\s\S]*data-theme-toggle[\s\S]*<\/header>/, path);
  }
  const favicon = await (await fetch(base + '/ohabout-assets/favicon.svg')).text();
  assert.match(favicon, /prefers-color-scheme: dark/);
});

test('the site separates the complete in-app and terminal catalogs, and never advertises a retired phone bot screen', async () => {
  const { AGENT_PLATFORMS } = await import('../../app/electron/agentPlatforms.mjs');
  const { inAppPlatforms, terminalPlatforms } = await import('../src/ohabout-site/platforms.mjs');
  const { renderOhaboutPage } = await import('../src/ohabout-site/page.mjs');
  const { clipIds } = await import('../src/ohabout-site/scenes.mjs');
  for (const [group, terminal] of [[inAppPlatforms, false], [terminalPlatforms, true]]) {
    assert.deepEqual(group, AGENT_PLATFORMS.filter(p => (p.connect === 'terminal') === terminal).map(p => p.label));
  }
  for (const lang of ['ko', 'en']) {
    const html = renderOhaboutPage({ lang });
    for (const name of [...inAppPlatforms, ...terminalPlatforms]) assert.ok(html.includes(`<li>${name}</li>`));
    assert.ok(html.includes('data-scene="phone-thread"'));
    assert.equal((html.match(/<video /g) || []).length, (html.match(/preload="none"/g) || []).length);
    assert.doesNotMatch(html, /<video[^>]*\ssrc=|service-setup|orbit-service-bot/);
    for (const id of clipIds) assert.ok(html.includes(`data-scene="${id}"`));
  }
});

test('사이트 표지는 앱 아이콘과 같은 그림과 기본 색을 쓴다', async () => {
  const { MARK_PATHS, appIcon } = await import('../../app/core/appIcon.mjs');
  const { tile } = await import('../src/ohabout-site/brand.mjs');
  assert.deepEqual(Array.from(tile.matchAll(/<path [^>]*d="([^"]+)"/g), ([, d]) => d), [...MARK_PATHS]);
  const tokens = await readFile(new URL('../src/ohabout-site/tokens.css', import.meta.url), 'utf8');
  for (let i = 0; i < 4; i++) assert.equal(tokens.toLowerCase().split(`--mk-${i + 1}: ${appIcon().light[i].toLowerCase()};`).length, 5, '네 밝기 묶음 모두');
});

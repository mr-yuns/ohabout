import test from 'node:test';
import assert from 'node:assert/strict';
import { open, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { OHABOUT_SITE_ORIGIN } from '../src/ohabout-site/site-origin.mjs';

async function site(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-website-'));
  const ohabout = createRoomServer({ dbPath: join(dir, 'rooms.db'), downloadDir: dir, backupDir: '', ...options });
  await new Promise((resolve) => ohabout.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await ohabout.close(); ohabout.db.close(); await rm(dir, { recursive: true, force: true }); });
  return { base: `http://127.0.0.1:${ohabout.server.address().port}`, dir };
}

test('한영 제품·활용·가이드·설치 페이지는 공개 GET 및 HEAD에 해당 언어와 CSP로 응답한다', async (t) => {
  const { base } = await site(t);
  const paths = ['', '/features', '/features/channel', '/features/workspace', '/features/share',
    '/use-cases', '/use-cases/conversation', '/use-cases/planning', '/use-cases/personal', '/use-cases/sharing',
    '/guides', '/guides/channel', '/guides/workspace', '/guides/share', '/install'];
  for (const [prefix, lang] of [['', 'ko'], ['/en', 'en']]) {
    const headings = new Set();
    for (const path of paths) {
      const url = base + prefix + path;
      const res = await fetch(url);
      assert.equal(res.status, 200, url);
      assert.equal(res.headers.get('content-language'), lang);
      assert.match(res.headers.get('content-security-policy'), /media-src 'self'/);
      assert.match(res.headers.get('content-type'), /^text\/html/);
      const html = await res.text();
      assert.match(html, new RegExp(`<html[^>]+lang="${lang}"`));
      const pageUrl = OHABOUT_SITE_ORIGIN + (prefix + path || '/');
      assert.ok(html.includes(`rel="canonical" href="${pageUrl}"`), pageUrl);
      for (const code of ['ko', 'en']) {
        const altPath = (code === 'en' ? '/en' : '') + path || '/';
        assert.ok(html.includes(`hreflang="${code}" href="${OHABOUT_SITE_ORIGIN}${altPath}"`), pageUrl);
      }
      const title = html.match(/<h1\b[^>]*>([\s\S]+?)<\/h1>/i)?.[1];
      assert.ok(title, url);
      assert.match(html, /<title>[^<]+ · ohabout<\/title>/, url);
      assert.ok(html.includes('<meta property="og:site_name" content="ohabout">'), url);
      assert.ok(html.includes('ohabout'), url);
      headings.add(title);
      assert.doesNotMatch(html, /href="[^"]*(?:#features|\?feature=|\?case=)/, url);
      if (!path) {
        for (const link of ['/docs', '/changelog', '/install', '/support', '/privacy', '/terms']) {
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
  assert.equal((await fetch(base + '/en/')).headers.get('content-language'), 'en');
  assert.equal((await fetch(base + '/guides/unknown')).status, 404);
  assert.equal((await fetch(base + '/features/unknown')).status, 404);
  assert.equal((await fetch(base + '/en/use-cases/constructor')).status, 404);
});

test('한영 홈의 탭과 각 장면이 실제 영상·포스터와 해당 동작의 사용 문서에 연결된다', async (t) => {
  const { base } = await site(t);
  const chapters = {
    home: { home: 'home-and-notifications', 'first-steps': 'getting-started', 'team-workspace': 'workspaces', 'home-next': 'home-and-notifications' },
    channel: { channel: 'chat-with-bots', 'channel-create': 'channels-and-dms', poll: 'polls', game: 'games', 'personal-bot': 'personal-bots' },
    dm: { dm: 'direct-messages', 'find-files': 'threads-files-and-search', 'dm-thread': 'threads-files-and-search' },
    agents: { agents: 'sharing', workspace: 'agent-workspace', 'connect-agent': 'agents' },
    'service-bots': { 'service-bots': 'service-bots', 'service-setup': 'service-bots' },
  };
  for (const prefix of ['', '/en']) {
    const html = await (await fetch(base + prefix)).text();
    assert.match(html, /Start with a conversation\. Take it further together\./);
    for (const [id, clips] of Object.entries(chapters)) {
      assert.ok(html.includes(`href="${prefix}/docs/${Object.values(clips)[0]}" data-preview-tab="${id}"`));
      const panel = html.split(`data-preview-panel="${id}"`)[1].split('class="scene-screen"')[0];
      assert.ok(panel.startsWith(id === 'home' ? '>' : ' hidden>'));
      for (const [clip, path] of Object.entries(clips)) {
        assert.match(panel, new RegExp(`data-clip="${clip}"[^>]+data-guide="${prefix}/docs/${path}"`));
        assert.equal((await fetch(`${base}${prefix}/docs/${path}`)).status, 200);
        for (const ext of ['mp4', 'webp']) {
          const result = await fetch(`${base}/ohabout-assets/media/${clip}.${ext}`, { method: 'HEAD' });
          assert.equal(result.status, 200, clip + '.' + ext);
          assert.ok(Number(result.headers.get('content-length')) > 0);
        }
      }
    }
    assert.doesNotMatch(html, /<video[^>]+\bcontrols\b|<track\b|data-conversation-flow|section-\d+/i);
    assert.doesNotMatch(html.match(/<footer[\s\S]+?<\/footer>/)[0], /data-preview-motion/);
  }
});

test('이전 기능·사례 주소는 자바스크립트 없이도 요청한 독립 페이지로 이동한다', async (t) => {
  const { base } = await site(t);
  for (const [path, target] of [
    ['/?feature=workspace', '/features/workspace'], ['/?feature=overview', '/features'],
    ['/en?feature=share', '/en/features/share'], ['/en/use-cases?case=research', '/en/use-cases/personal'],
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
  for (const path of ['/?feature=constructor', '/en/use-cases?case=unknown']) {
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
    assert.ok(html.includes(prefix ? '>App Store · Coming soon<' : '>App Store · 출시 예정<'));
    assert.ok(html.includes(prefix ? '>GitHub · Coming soon<' : '>GitHub · 공개 예정<'));
    return html.match(/<div class="actions">\s*<a class="btn" href="([^"]+)"><svg[\s\S]*?<\/svg>([^<]+)<\/a>/)?.slice(1);
  };
  assert.deepEqual(await homeAction(''), ['/install', 'Mac 설치 안내']);
  assert.deepEqual(await homeAction('/en'), ['/en/install', 'Mac install guide']);
  for (const path of ['/install', '/en/install']) {
    assert.ok(!(await (await fetch(base + path, { headers })).text()).includes('/download/' + pkg));
  }
  await writeFile(join(dir, pkg), 'test zip');
  await writeFile(join(dir, 'version.json'), JSON.stringify({ version: '1.2.3', arch: 'arm64', file: pkg, sha256: 'aa' }));
  assert.deepEqual(await homeAction(''), ['/download/' + pkg, 'Mac 다운로드']);
  assert.deepEqual(await homeAction('/en'), ['/download/' + pkg, 'Download for Mac']);
  for (const path of ['/install', '/en/install']) {
    const html = await (await fetch(base + path, { headers })).text();
    assert.ok(html.includes(`curl -fsSL ${OHABOUT_SITE_ORIGIN}/install.sh | bash`));
    assert.ok(html.includes('href="/install.sh"'), path);
    assert.ok(html.includes('/download/' + pkg), path);
    assert.ok(html.indexOf('/download/' + pkg) < html.indexOf('class="install-terminal"'), path);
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
  for (const [path, notice] of [['/install', '리브랜딩 이전 배포본'], ['/en/install', 'an earlier release']]) {
    const html = await (await fetch(base + path)).text();
    assert.equal(html.includes(notice), false);
    assert.ok(html.includes('href="/download/' + file + '"'));
  }
});

test('허용된 공개 에셋에 올바른 MIME·HEAD를 제공하며 미등록 파일은 노출하지 않는다', async (t) => {
  const { base } = await site(t);
  const assets = [
    ['site.js', 'text/javascript'], ['site.css', 'text/css'], ['mark.svg', 'image/svg+xml'],
    ['lockup.svg', 'image/svg+xml'], ['site-lockup.svg', 'image/svg+xml'], ['media/overview.webp', 'image/webp'],
  ];
  for (const name of ['channel', 'workspace', 'share']) {
    assets.push([`media/${name}.mp4`, 'video/mp4'], [`media/${name}.webp`, 'image/webp']);
    for (const lang of ['ko', 'en']) assets.push([`media/${name}.${lang}.vtt`, 'text/vtt']);
  }
  for (const [path, type] of assets) {
    const head = await fetch(`${base}/ohabout-assets/${path}?v=1`, { method: 'HEAD' });
    assert.equal(head.status, 200, path);
    assert.equal(head.headers.get('content-type').split(';')[0], type);
    assert.equal(head.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Number(head.headers.get('content-length')) > 0, path);
    assert.equal(await head.text(), '');
  }
  for (const name of ['page.mjs', '__proto__', 'media/channel.fr.vtt', '%2e%2e%2fserver.js']) {
    assert.equal((await fetch(`${base}/ohabout-assets/${name}`)).status, 404, name);
  }
});

test('동영상 첫 구간·마지막 구간·열린 끝·범위 초과 응답이 실제 파일 바이트와 일치한다', async (t) => {
  const { base } = await site(t);
  const path = 'media/channel.mp4';
  const file = await open(new URL('../src/ohabout-site/' + path, import.meta.url));
  t.after(() => file.close());
  const { size } = await file.stat();
  const url = `${base}/ohabout-assets/${path}`;
  for (const [range, start, end] of [['bytes=0-127', 0, 127], ['bytes=-64', size - 64, size - 1],
    [`bytes=${size - 9}-`, size - 9, size - 1], [`bytes=${size - 8}-${size + 5}`, size - 8, size - 1]]) {
    const res = await fetch(url, { headers: { range } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('accept-ranges'), 'bytes');
    assert.equal(res.headers.get('content-range'), `bytes ${start}-${end}/${size}`);
    assert.equal(Number(res.headers.get('content-length')), end - start + 1);
    const expected = Buffer.alloc(end - start + 1);
    await file.read(expected, 0, expected.length, start);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), expected);
  }
  for (const range of [`bytes=${size}-`, 'bytes=2-1', 'bytes=-0']) {
    const res = await fetch(url, { headers: { range } });
    assert.equal(res.status, 416);
    assert.equal(res.headers.get('content-range'), `bytes */${size}`);
    assert.equal(await res.text(), '');
  }
});

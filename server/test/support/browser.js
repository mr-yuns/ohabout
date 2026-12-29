// 시험용 브라우저: 리다이렉트를 따라가고(공개 주소는 시험 서버로 바꿔), 호스트마다 쿠키를 기억해요.
// 서비스 봇 브라우저 왕복의 시작 쪽(/o/<공급자>/start/:state, 보안 검토 2번)이 "어느 ohabout 계정에 잇는지"를 보여 주면 사람처럼 [계속](id="go")을 눌러요.
//   createBrowser([[공개 주소, 시험 서버 주소]], { lang = 'ko' }) (lang: 이 브라우저의 언어, Accept-Language) → { browse(url, init?, { confirm = true }), jar, pages }
//   pages: 지나온 화면(쿠키를 심는 시작 쪽 화면을 확인할 때)
const unhtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function createBrowser(map = [], { lang = 'ko' } = {}) {
  const jar = new Map(); // 호스트 → Map(이름 → 값)
  const pages = [];
  const rewrite = (u) => { let out = String(u); for (const [from, to] of map) out = out.replace(from(), to()); return out; };
  const cookieHeader = (u) => { const c = jar.get(new URL(u).host); return c && c.size ? [...c].map(([k, v]) => `${k}=${v}`).join('; ') : ''; };
  function keep(u, res) {
    const host = new URL(u).host;
    for (const line of res.headers.getSetCookie?.() || []) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      if (i <= 0) continue;
      const name = pair.slice(0, i).trim();
      const c = jar.get(host) || jar.set(host, new Map()).get(host);
      if (/;\s*max-age=0/i.test(line)) c.delete(name); else c.set(name, pair.slice(i + 1).trim());
    }
  }
  async function browse(url, init = {}, { confirm = true } = {}) {
    let u = rewrite(url);
    let opts = { redirect: 'manual', ...init };
    for (let hop = 0; hop < 10; hop++) {
      const cookie = cookieHeader(u);
      const res = await fetch(u, { ...opts, headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': lang, ...(opts.headers || {}), ...(cookie ? { cookie } : {}) } });
      keep(u, res);
      if (res.status >= 300 && res.status < 400) { u = rewrite(new URL(res.headers.get('location'), u).toString()); opts = { redirect: 'manual' }; continue; }
      const text = await res.text();
      pages.push({ url: u, status: res.status, text });
      const go = confirm && res.status === 200 ? /id="go"[^>]*href="([^"]+)"/.exec(text) : null;
      if (go) { u = rewrite(unhtml(go[1])); opts = { redirect: 'manual' }; continue; }
      return { status: res.status, text, url: u, headers: res.headers };
    }
    throw new Error('리다이렉트가 너무 많아요');
  }
  return { browse, jar, pages };
}

// 도구(마켓플레이스) 시험의 재료: 메모리의 저장소, 잠그는 척하는 보관함, 로컬 MCP 서버(http·SSE·OAuth), 이음에 붙는 작은 클라이언트.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import net from 'node:net';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitError, GitTree } from '../../electron/tools/git.mjs';

export const tempDir = (name = 'tl-') => realpathSync(mkdtempSync(join(tmpdir(), name)));
/** 잠근 척: 파일에 평문이 남지 않는지 볼 수 있게 글자를 뒤집어 둬요 */
export const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() };
const sha = (s) => createHash('sha1').update(s).digest('hex');

/** { 경로: 글 } → 커밋 하나의 GitTree */
export function treeOf(files) {
  const byOid = new Map();
  const rows = new Map(Object.entries(files).map(([p, v]) => { const data = Buffer.isBuffer(v) ? v : Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)); const oid = sha(data); byOid.set(oid, data); return [p, { oid, exec: p.endsWith('.sh') }]; }));
  const trees = new Map();
  for (const p of rows.keys()) for (let d = p.split('/').slice(0, -1); d.length; d.pop()) { const dir = d.join('/'); trees.set(dir, sha([...rows].filter(([f]) => f.startsWith(`${dir}/`)).map(([f, r]) => f + r.oid).join())); }
  return new GitTree({ head: sha([...rows].map(([f, r]) => f + r.oid).join()), files: rows, trees, load: async (oids) => new Map(oids.map((o) => [o, byOid.get(o)])) });
}
/** 주소마다 정해 둔 저장소. repos[url] 이 없으면 없는 저장소, 오류면 그 오류 */
export const memGit = (repos, dir) => ({
  dir: join(dir, 'git'), opened: [],
  async open(id, url) { this.opened.push(url); const r = repos[url]; if (!r) throw new GitError('missing'); if (r instanceof Error) throw r; return treeOf(r); },
  async remoteHead(url) { return treeOf(repos[url]).head; },
});

const bodyOf = (req) => new Promise((ok) => { let s = ''; req.on('data', (d) => { s += d; }); req.on('end', () => ok(s)); });
export const listen = (server) => new Promise((ok) => { server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}`)); });

/**
 * 로컬 MCP 서버. kind: 'http'(세션 있음)·'sse'(옛 방식만). token: () => 지금 받는 토큰('' 이면 로그인 없음). seen: 받은 요청들.
 * oauth: true 면 로그인 서버도 함께(동적 등록·PKCE·갱신), register: false 면 등록을 받지 않음
 */
export async function mcpServer(t, { kind = 'http', oauth = null, header = null, tools = ['look', 'find'] } = {}) {
  const w = { seen: [], sessions: new Set(), tokens: new Set(), codes: new Map(), refresh: new Set(), clients: new Map(), status: 0 };
  const streams = new Map();
  const answer = (m) => (m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'box', version: '1' } }
    : m.method === 'tools/list' ? (m.params?.cursor ? { tools: tools.slice(1).map((name) => ({ name, inputSchema: { type: 'object' } })) } : { tools: [{ name: tools[0], inputSchema: { type: 'object' } }], nextCursor: tools.length > 1 ? 'n' : undefined })
      : m.method === 'tools/call' ? { content: [{ type: 'text', text: `did ${m.params.name}` }] } : null);
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, w.base);
    const text = await bodyOf(req);
    const send = (code, v, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    if (oauth) {
      if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return send(200, { resource: `${w.base}/mcp`, authorization_servers: [w.base] });
      if (u.pathname.startsWith('/.well-known/')) return send(200, { issuer: w.base, authorization_endpoint: `${w.base}/authorize`, token_endpoint: `${w.base}/token`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], ...(oauth.register === false ? {} : { registration_endpoint: `${w.base}/register` }) });
      if (u.pathname === '/register') { const c = { ...JSON.parse(text), client_id: randomUUID() }; w.clients.set(c.client_id, c); return send(201, c); }
      if (u.pathname === '/token') {
        const f = new URLSearchParams(text);
        const code = w.codes.get(f.get('code'));
        const good = f.get('grant_type') === 'refresh_token' ? w.refresh.delete(f.get('refresh_token'))
          : code && createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === code.challenge && f.get('redirect_uri') === code.redirect && w.codes.delete(f.get('code'));
        w.seen.push({ path: '/token', grant: f.get('grant_type'), good: !!good });
        if (!good) return send(400, { error: 'invalid_grant' });
        const [access, refresh] = [`at-${randomUUID()}`, `rt-${randomUUID()}`];
        w.tokens.clear(); w.tokens.add(access); w.refresh.add(refresh);
        return send(200, { access_token: access, token_type: 'Bearer', expires_in: oauth.expires ?? 3600, refresh_token: refresh });
      }
    }
    let msg = null;
    try { msg = JSON.parse(text); } catch { /* 본문 없는 요청 */ }
    w.seen.push({ path: u.pathname, method: req.method, rpc: msg?.method, headers: req.headers });
    if (w.status) return send(w.status, {});
    if (oauth && !w.tokens.has(String(req.headers.authorization || '').replace(/^Bearer /, ''))) return send(401, {}, { 'www-authenticate': `Bearer resource_metadata="${w.base}/.well-known/oauth-protected-resource/mcp"` });
    if (header && req.headers[header[0]] !== header[1]) return send(401, {});
    if (kind === 'sse') {
      if (req.method === 'GET' && u.pathname === '/mcp') { const id = randomUUID(); streams.set(id, res); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`event: endpoint\ndata: /messages?id=${id}\n\n`); return undefined; }
      if (req.method === 'POST' && u.pathname === '/messages') { send(202); const r = answer(msg); if (msg.id !== undefined) streams.get(u.searchParams.get('id'))?.write(`event: message\ndata: ${JSON.stringify(r ? { jsonrpc: '2.0', id: msg.id, result: r } : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no' } })}\n\n`); return undefined; }
      return send(405, {});
    }
    if (u.pathname !== '/mcp') return send(404, {});
    const sid = req.headers['mcp-session-id'];
    if (req.method === 'DELETE') { w.sessions.delete(sid); return send(200, {}); }
    if (req.method !== 'POST') return send(405, {});
    if (msg.method === 'initialize') { const id = randomUUID(); w.sessions.add(id); return send(200, { jsonrpc: '2.0', id: msg.id, result: answer(msg) }, { 'mcp-session-id': id }); }
    if (!w.sessions.has(sid)) return send(404, {});
    if (msg.id === undefined) return send(202);
    const r = answer(msg);
    return send(200, r ? { jsonrpc: '2.0', id: msg.id, result: r } : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no' } });
  });
  w.base = await listen(server);
  w.url = `${w.base}/mcp`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  /** 사람이 브라우저에서 허용한 것처럼: 로그인 주소 → 되돌림 주소로 */
  w.approve = async (url, change = (q) => q) => {
    const a = new URL(url);
    const code = randomUUID();
    w.codes.set(code, { challenge: a.searchParams.get('code_challenge'), redirect: a.searchParams.get('redirect_uri') });
    const back = new URL(a.searchParams.get('redirect_uri'));
    for (const [k, v] of Object.entries(change({ code, state: a.searchParams.get('state') }))) back.searchParams.set(k, v);
    return fetch(back);
  };
  return w;
}

/** 이음의 소켓에 붙는 클라이언트(에이전트가 nc 로 하는 일) */
export function rpc(path) {
  const sock = net.connect(path);
  const waits = new Map();
  let buf = '', n = 0;
  sock.on('error', () => {});
  sock.on('data', (d) => { buf += d; for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waits.get(m.id)?.(m); waits.delete(m.id); } });
  const ended = new Promise((ok) => sock.on('close', ok));
  const ask = (method, params = {}) => new Promise((ok) => { const id = ++n; waits.set(id, ok); ended.then(() => ok({ closed: true })); sock.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  return {
    ask, ended, end: () => sock.end(), tell: (method) => sock.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    async hello() { const r = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }); this.tell('notifications/initialized'); return r; },
  };
}
export const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('until: timeout'); await new Promise((r) => { setTimeout(r, 15); }); } };

/** 스킬 하나·명령 하나·MCP 하나·훅이 든 꾸러미의 파일들 */
export const demoPack = (root = '', { version = '1.0.0', body = 'Say hello.' } = {}) => Object.fromEntries(Object.entries({
  '.claude-plugin/plugin.json': { name: 'demo-kit', version, description: 'A demo kit', author: { name: 'Team' } },
  '.mcp.json': { mcpServers: { orders: { command: '${CLAUDE_PLUGIN_ROOT}/srv.sh', args: ['--at', '${CLAUDE_PLUGIN_ROOT}'] } } },
  'srv.sh': '#!/bin/sh\ncat\n',
  'skills/greet/SKILL.md': `---\nname: greet\ndescription: Greets people\n---\n${body} See \${CLAUDE_PLUGIN_ROOT}/notes.md\n`,
  'commands/sub/deep.md': '---\ndescription: Deep one\nargument-hint: "[name]"\n---\nDo $ARGUMENTS\n',
  'notes.md': 'notes',
  'hooks/hooks.json': { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'touch HOOK_RAN' }] }] } },
}).map(([p, v]) => [root ? `${root}/${p}` : p, v]));

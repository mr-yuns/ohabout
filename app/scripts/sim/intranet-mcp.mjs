#!/usr/bin/env node
// Fake intranet MCP server for simulated scenarios.
// Usage: node intranet-mcp.mjs <scenario folder>
//   <folder>/pages/<id>.md   and   <folder>/issues/<KEY>.md
// File format: first line "# title", optional header lines ("url: ...", "locked: true"),
// a blank line, then the markdown body.
import { readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { fileURLToPath } from 'node:url';

const NO_ACCESS = '이 문서를 볼 권한이 없어요.';
const NOT_FOUND = '문서를 찾지 못했어요.';

export function parseDoc(raw) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  let i = 0;
  if (/^#\s+/.test(lines[0] || '')) { title = lines[0].replace(/^#\s+/, '').trim(); i = 1; }
  const meta = {};
  while (i < lines.length && lines[i].trim() !== '') {
    const m = /^([a-z]+):\s*(.*)$/i.exec(lines[i]);
    if (!m) break;
    meta[m[1].toLowerCase()] = m[2].trim();
    i += 1;
  }
  if (lines[i] !== undefined && lines[i].trim() === '') i += 1;
  return { title, url: meta.url || '', locked: meta.locked === 'true', body: lines.slice(i).join('\n').trim() };
}

function safeName(name) {
  return typeof name === 'string' && name !== '' && name !== '.' && !/[\\/\0]/.test(name) && !name.includes('..');
}

export function createStore(root) {
  const base = resolve(root);
  const read = (sub, name) => {
    if (!safeName(name)) return { bad: true };
    const file = resolve(base, sub, `${name}.md`);
    if (!file.startsWith(join(base, sub) + sep) || !existsSync(file)) return null;
    const real = realpathSync(file);
    if (!real.startsWith(realpathSync(join(base, sub)) + sep)) return { bad: true };
    return { id: name, ...parseDoc(readFileSync(real, 'utf8')) };
  };
  const all = () => {
    const dir = join(base, 'pages');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.md')).sort()
      .map((f) => read('pages', f.slice(0, -3))).filter((d) => d && !d.bad);
  };
  return { page: (id) => read('pages', id), issue: (key) => read('issues', key), all };
}

const fail = (text) => ({ isError: true, content: [{ type: 'text', text }] });
const ok = (text) => ({ content: [{ type: 'text', text }] });
const str = (v) => (typeof v === 'string' ? v : undefined);

const TOOLS = [
  {
    name: 'search_pages',
    description: 'Search intranet pages by title or body. Returns a JSON list of {id,title,url}.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'get_page',
    description: 'Read one intranet page by id or url. Returns markdown including its links.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, url: { type: 'string' } } },
  },
  {
    name: 'get_issue',
    description: 'Read one intranet issue by key. Returns markdown including its links.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  },
];

export function createServer(root) {
  const store = createStore(root);
  const server = new Server({ name: 'intranet', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name } = req.params;
    const args = req.params.arguments && typeof req.params.arguments === 'object' ? req.params.arguments : {};
    if (name === 'search_pages') {
      const q = (str(args.query) || '').trim().toLowerCase();
      // Locked pages match on title only, so their bodies cannot be probed.
      const hits = store.all().filter((p) => !q || p.title.toLowerCase().includes(q)
        || (!p.locked && p.body.toLowerCase().includes(q)));
      return ok(JSON.stringify(hits.map(({ id, title, url }) => ({ id, title, url }))));
    }
    if (name === 'get_page') {
      const id = str(args.id);
      const url = str(args.url);
      let page = null;
      if (id !== undefined) {
        page = store.page(id);
        if (page?.bad) return fail(NOT_FOUND);
      } else if (url) {
        page = store.all().find((p) => p.url && p.url === url) || null;
      }
      if (!page) return fail(NOT_FOUND);
      if (page.locked) return fail(NO_ACCESS);
      return ok(`# ${page.title}\n\n${page.body}`);
    }
    if (name === 'get_issue') {
      const key = str(args.key);
      if (key === undefined) return fail(NOT_FOUND);
      const issue = store.issue(key);
      if (!issue || issue.bad) return fail(NOT_FOUND);
      if (issue.locked) return fail(NO_ACCESS);
      return ok(`# ${issue.title}\n\n${issue.body}`);
    }
    return fail(`Unknown tool: ${name}`);
  });
  return server;
}

function isMain() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch { return false; }
}

if (isMain()) {
  const root = process.argv[2];
  if (!root) { console.error('usage: intranet-mcp.mjs <scenario folder>'); process.exit(2); }
  await createServer(root).connect(new StdioServerTransport());
}

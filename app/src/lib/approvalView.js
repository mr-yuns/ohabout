// 승인 요청 하나를 사람이 읽는 모양으로 나눠요(순수 함수, Mac·폰이 함께 씀).
// 메인이 나눠 준 칸(req.parts, core/askParts.mjs)을 그대로 그려요. 글에서 표식을 찾아 풀지 않아요(명령 글에 가짜 표식을 넣어 다르게 보이게 할 수 있음).
// 칸이 없는 요청(옛 Mac, 봇 확인·답변 공유)은 받은 글 전체를 그대로 보여요. 원문은 raw 로 남겨 [자세히]에서 볼 수 있어요.
import { t } from '../../core/i18n/index.mjs';
import { fileSay, foldBlanks, hasUnseen, plainCommand, showUnseen } from '../../core/askParts.mjs';
import { BROWSER_ACTS, hostText, isControlServer, keysText, namedBrowserAct, openHost } from '../../core/browserUse.mjs';
import { DEST_LABEL } from '../../electron/ai/permissionRules.mjs';

export const FOLD_LINES = 6; // 명령·내용을 처음에 보이는 줄 수
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const isCommand = (r) => r?.tool === 'Bash' || r?.kind === 'command' || r?.act === 'command';
const isFile = (r) => r?.kind === 'file' || r?.act === 'file' || EDIT_TOOLS.has(r?.tool);
const base = (p) => String(p || '').replace(/(?<!\/)\/+$/, '').split('/').pop() || String(p || '');
const hostOf = (u) => { try { return new URL(String(u)).host.replace(/^www\./, ''); } catch { return ''; } };

// ---------- 명령

export { plainCommand };
// 되돌릴 수 없거나 권한을 넘는 명령: 지우기·강제 올리기·관리자 권한·내려받아 바로 실행. 굵게 보일 낱말 자리만 찾아요.
// (?<no>…): 그 명령의 끝까지 위험한 낱말이 없으면 통째로 지나가요(긴 명령에서 git push 마다 끝까지 다시 읽지 않게)
const DANGER = [
  /\brm\s+(?:(?:[^\s;&|]+\s+)*?(?:-(?=[a-zA-Z]*[rRfF])[a-zA-Z]+|--recursive|--force)\b|(?<no>(?:[^\s;&|]+\s+)*))/g,
  /\bsudo\b/g,
  /\bgit\s+push\b(?:[^\n;&|]*?(--force(?:-with-lease)?|\s-f|\s-d|\s\+[\w./-]+|\s:[\w./-]+)(?!\w)|(?<no>[^\n;&|]*))/g,
  /\bgit\s+reset\b(?:[^\n;&|]*?\s--hard\b|(?<no>[^\n;&|]*))/g,
  /\bgit\s+clean\b(?:[^\n;&|]*?\s(?:-(?=[a-zA-Z]*f)[a-zA-Z]+|--force)\b|(?<no>[^\n;&|]*))/g,
  /\bgit\s+(?:checkout|restore)\s+(?:--\s+)?\.(?=\s|$)/g,
  /\bgit\s+branch\b(?:[^\n;&|]*?(\s-D)\b|(?<no>[^\n;&|]*))/g,
  /\bgit\s+stash\s+(?:drop|clear)\b/g,
  /\bfind\b(?:[^\n;&|]*?(\s-delete)\b|(?<no>[^\n;&|]*))/g,
  /\b(?:diskutil\s+(?:erase\w*|partitionDisk)|docker\s+(?:system|volume)\s+prune)\b/gi,
  /\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/g,
  /\bmkfs(?:\.\w+)?/g,
  /\bdd\s+(?!\s)(?:[^\n]*\bof=\S+|(?<no>[^\n]*))/g,
  /\bdrop\s+(?:table|database|schema)\b/gi,
  /\b(?:kubectl\s+delete|terraform\s+destroy)\b/g,
  /(?:^|\s)--delete\b/g,
];
/** 위험한 낱말의 자리 [[처음, 끝], …](겹치면 합침). 없으면 [] */
export function dangerRanges(command) {
  const s = String(command || '');
  const out = [];
  for (const re of DANGER) {
    for (const m of s.matchAll(re)) {
      if (m.groups?.no !== undefined) continue;
      const word = m[1] || m[0];
      const at = m.index + m[0].lastIndexOf(word) + (word.length - word.trimStart().length);
      out.push([at, at + word.trim().length]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.reduce((acc, r) => { const last = acc.at(-1); if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else acc.push([...r]); return acc; }, []);
}

// ---------- 칸

const FIELD = { title: 'title', summary: 'title', subject: 'title', body: 'body', description: 'body', content: 'body', text: 'text', message: 'text', url: 'url', uri: 'url', query: 'query', path: 'path', file_path: 'path', notebook_path: 'path', pattern: 'query', team: 'team', teamid: 'team', team_id: 'team',
  priority: 'priority', app: 'app', prompt: 'prompt', name: 'name', to: 'to', channel: 'channel', cwd: 'cwd', workdir: 'cwd', command: 'command', cmd: 'command', env: 'env', timeout: 'timeout', run_in_background: 'background', dangerouslydisablesandbox: 'unsandboxed', replace_all: 'all', new_source: 'source',
  branch: 'branch', repo: 'repo', repository: 'repo', owner: 'owner', user: 'user', username: 'user', files: 'files', cc: 'cc', bcc: 'bcc', labels: 'labels', assignee: 'assignee', status: 'status', attachments: 'files', due_date: 'due', duedate: 'due', limit: 'limit', host: 'host', filename: 'files' };
const PROSE = new Set(['title', 'body', 'text', 'prompt', 'said', 'note', 'steps']); // 사람이 읽는 글: "rm -rf" 가 적혀 있어도 실행되는 것이 아니에요
/** 줄 하나 [받은 이름, 값, 이름표, 플랫폼이 준 이름] → { id, label, text }. 이름표는 우리가 붙인 것, 없으면 아는 이름만 우리말로 */
function fieldRow([name, value, tag = '', said = '']) {
  const key = String(name ?? '');
  const id = tag || (Object.hasOwn(FIELD, key.toLowerCase()) ? FIELD[key.toLowerCase()] : '');
  const text = String(value ?? '');
  return { name: key, id, label: id ? t(`ai.permit.field.${id}`) : said ? `${showUnseen(said)} (${showUnseen(key)})` : showUnseen(key), text: tag === 'net' ? t('ai.permit.netOn') : text === '' ? t('ai.permit.empty') : showUnseen(text) };
}
/** 이름표가 같은 줄(관련 파일이 여럿)은 한 줄로 모아요 */
function fieldRows(fields) {
  const out = [];
  for (const row of (Array.isArray(fields) ? fields : []).filter(Array.isArray)) {
    const one = fieldRow(row);
    const same = row[2] && out.find((x) => x.tag === row[2]);
    if (same) same.text += `\n${one.text}`; else out.push({ ...one, tag: row[2] || '' });
  }
  return out;
}
// 컴퓨터 사용(Codex): 앱 이름은 카드의 물음이 말하니 줄에서 빼고, 이번에 할 동작은 사람 말로. 모르는 동작은 받은 이름 그대로
const ACTS = new Set(['click', 'drag', 'get_app_state', 'perform_secondary_action', 'set_value', 'type_text', 'paste', 'press_key', 'scroll', 'select_text']);
const isApp = (x) => x.name === 'app' && !x.tag;
const controlRows = (rows, app) => rows.filter((x) => !isApp(x) && (app || x.tag !== 'tool'))
  .map((x) => (x.tag === 'tool' ? { ...x, label: t('ai.permit.field.action'), text: ACTS.has(x.text) ? t(`ai.permit.act.${x.text}`) : x.text } : x));
// 다른 MCP 서버·플랫폼의 browser_… 도구(Playwright MCP 0.0.88)가 받는 칸: 뜻을 아는 이름만 우리말로. element 는 에이전트가 적은 설명이에요
const NAMED_FIELD = { element: 'said', key: 'keys', function: 'script', paths: 'files', values: 'value' };
const namedRows = (rows) => rows.map((x) => (!x.tag && Object.hasOwn(NAMED_FIELD, x.name) ? { ...x, id: NAMED_FIELD[x.name], label: t(`ai.permit.field.${NAMED_FIELD[x.name]}`), text: x.name === 'key' ? keysText(x.text) : x.text } : x));
/** 바뀌는 파일 하나. diff: 줄마다 ' '·'-'·'+' 로 시작하는 비교, text: 새로 쓸 글 */
function fileRow(f, dir) {
  const path = showUnseen(f?.path);
  const diff = typeof f?.diff === 'string';
  const body = showUnseen(diff ? f.diff : f?.text ?? '');
  const rows = body ? body.replace(/\n$/, '').split('\n') : [];
  const count = (mark) => (diff ? rows.filter((l) => l.startsWith(mark)).length : 0);
  const inside = (p) => (dir && p.startsWith(dir) ? p.slice(dir.length) : p); // 작업 폴더 안의 파일은 폴더 아래 자리만(밖의 파일은 전체 경로 그대로 보여 눈에 띄게)
  const to = f?.to ? showUnseen(f.to) : '';
  const say = fileSay(f);
  return { ...(say ? { say } : {}), path, name: base(path), show: inside(path), ...(to ? { to: inside(to) } : {}), change: f?.change || 'edit', all: f?.all === true, diff, text: rows.join('\n'), lines: rows.length, added: count('+'), removed: count('-') };
}

const SERVER = { github: 'GitHub', gitlab: 'GitLab' };
const serverName = (s) => (s === 'computer-use' ? t('agents.look.control') : Object.hasOwn(SERVER, s) ? SERVER[s] : /^[a-z]/.test(String(s || '')) ? s[0].toUpperCase() + s.slice(1) : String(s || ''));
/** 도구 이름만(mcp__linear__create_issue · "linear · create_issue" → create_issue) */
const bareTool = (r) => { const s = String(r?.tool || ''); return r?.server && s.startsWith(`${r.server} · `) ? s.slice(r.server.length + 3) : /^mcp__\S+$/.test(s) ? s.replace(/^mcp__[^_]+(?:_[^_]+)*__/, '') : s; };
const VERB = { create: 'create', add: 'create', new: 'create', update: 'update', edit: 'update', delete: 'remove', remove: 'remove', send: 'send', post: 'send', get: 'read', read: 'read', list: 'read', search: 'find', find: 'find' };
const NOUN = new Set(['issue', 'comment', 'message', 'event', 'page', 'task', 'file', 'document', 'email', 'branch', 'pull_request']);
/** "create_issue" → { verb, noun } (아는 말일 때만) */
export function toolAction(tool) {
  const s = String(tool || '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
  const m = /^([a-z]+)_(.+)$/.exec(s);
  if (!m || !Object.hasOwn(VERB, m[1])) return null;
  const noun = [m[2], m[2].replace(/s$/, '')].find((x) => NOUN.has(x));
  return noun ? { verb: VERB[m[1]], noun } : null;
}

// 주소를 열거나 읽기만 하는 도구(WebFetch·navigate·fetch_page·"Fetching https://…"). 주소를 받아 무언가를 보내는 도구까지 "열까요?"라고 묻지 않게 이름과 함께 온 값으로 가려요.
const OPENS = /^(?:(?:.*[_-])?(?:web_?fetch|fetch(?:_\w+)?|open(?:_(?:url|page|link|tab|browser|website))?|navigate(?:_\w+)?|browse|visit|goto)|(?:fetch|open|read)(?:ing)?\s+https?:.*)$/i;
const onlyOpens = (req, input) => OPENS.test(bareTool(req)) && input.body === undefined && input.data === undefined && /^(?:get|head)?$/i.test(String(input.method ?? ''));
function fileTitle(req, files) {
  const paths = new Set(files.map((f) => f.path));
  const n = paths.size;
  const every = (c) => files.length > 0 && files.every((f) => f.change === c);
  const kind = every('delete') || (!files.length && req.change === 'delete') ? 'remove' : every('move') || (!files.length && req.change === 'move') ? 'move' : every('write') || every('add') || (!files.length && req.tool === 'Write') ? 'write' : 'edit';
  if (n > 1) return t(`ai.permit.title.${kind === 'remove' || kind === 'move' ? kind : 'edit'}Many`, { n });
  return t(`ai.permit.title.${kind}`, { name: files[0]?.name || t('ai.permit.file') });
}
/** 브라우저나 화면을 움직이는 요청인지(모든 플랫폼). 무엇을 누르는지 앱은 보여 줄 수 없어, 에이전트가 적은 설명이 판단의 거의 전부예요 */
const movesScreen = (req, p) => ['browse', 'control'].includes(p.ask) || (!isCommand(req) && !isFile(req) && (isControlServer(req.server) || !!namedBrowserAct(bareTool(req))));
function titleOf(req, v, p) {
  if (p?.ask === 'stdin') return t('ai.permit.title.stdin');
  if (p?.ask === 'control') return v.app ? t('ai.permit.title.control', { app: v.app }) : t('ai.permit.title.record');
  if (p?.ask === 'connect') return t('ai.permit.title.connect', { host: showUnseen(p.host) });
  if (p?.ask === 'mode') return t('ai.permit.title.mode');
  // 브라우저 도구: 하는 일과 사이트. 사이트는 주소로 읽히는 것만(모르면 "브라우저에서")
  if (p?.ask === 'browse') return t('ai.permit.title.browse', { act: BROWSER_ACTS.includes(p.act) ? p.act : 'use', host: hostText(p.site) });
  if (isCommand(req)) return t('ai.permit.title.command');
  if (isFile(req)) return fileTitle(req, v.files);
  const input = Object.fromEntries(v.rows.filter((x) => !x.tag).map((x) => [x.name, x.text]));
  const url = input.url || input.uri;
  if (hostOf(url) && onlyOpens(req, input)) return t('ai.permit.title.open', { host: hostOf(url) });
  if (req.tool === 'WebSearch') return t('ai.permit.title.search');
  if (['Read', 'Glob', 'Grep'].includes(req.tool)) return t(req.outside ? 'ai.permit.title.outside' : 'ai.permit.title.read', { name: base(input.file_path || input.path || '') || t('ai.permit.file') });
  if (req.outside) return t('ai.question.outside');
  // 권한 요청: 인터넷만이면 그 물음, 다른 것이 섞이면 "권한을 더 줄까요?"
  if (req.request === 'permissions' || v.rows.some((x) => ['net', 'write', 'read'].includes(x.tag))) return t(v.rows.length === 1 && v.rows[0].tag === 'net' ? 'ai.permit.title.net' : 'ai.permit.title.perm');
  if (req.server === 'computer-use' && input.app) return t('ai.permit.title.control', { app: input.app });
  const tool = bareTool(req);
  if (isControlServer(req.server) && req.server !== 'computer-use') return t('ai.permit.title.computer');
  if (req.server) {
    // 다른 MCP 서버의 브라우저 도구(Playwright 의 browser_click): 누구의 도구인지와 함께
    const browse = namedBrowserAct(tool);
    if (browse) return t('ai.permit.title.browse', { act: browse, host: browse === 'open' ? openHost(input.url) : '', server: serverName(req.server) });
    const act = toolAction(tool);
    const server = serverName(req.server) || tool;
    return act ? t('ai.permit.title.act', { server, verb: act.verb, noun: act.noun }) : tool && tool !== server ? t('ai.permit.title.mcp', { server, tool }) : t('ai.permit.title.server', { server });
  }
  const browse = namedBrowserAct(tool); // ACP 플랫폼의 브라우저 도구(browser_click)
  if (browse) return t('ai.permit.title.browse', { act: browse, host: browse === 'open' ? openHost(input.url) : '' });
  return tool ? t('ai.permit.title.tool', { tool }) : t('ai.question.tool');
}

const LONG_WHY = 160; // 이보다 길거나 여러 줄인 설명, 긴 명령에 딸린 설명은 위에 두지 않고 줄로 내려요(설명만 보고 넘기거나 명령이 밀려나지 않게)
const LONG_COMMAND = 12;
/** 명령과 함께 온 실행 조건 가운데 사람 말로 옮긴 것(값의 모양까지 확인된 것만 칸에 들어 있어요) */
const runOptions = (run = {}) => [...(run.background === true ? [t('ai.permit.run.background')] : []),
  ...(Number.isFinite(run.timeout) && run.timeout > 0 ? [run.timeout >= 1000 ? t('ai.permit.run.timeout', { sec: Math.round(run.timeout / 1000) }) : `timeout: ${run.timeout}ms`] : [])];

/**
 * 승인 카드에 그릴 것. 있는 칸을 모두 그려요(note → 명령·실행 조건 → 파일 → 줄). note: 하는 일을 말하는 글(parts.lead)이나 칸이 없는 요청의 글 전체.
 * 함께 온 설명(parts.note)은 명령처럼 읽히지 않게 줄로 맨 뒤에 둬요.
 * 에이전트가 적은 설명(parts.why)은 명령이면 명령이 함께 보이니 why 에, 브라우저·컴퓨터 사용이면 said 에 따로 줘요(앱의 말로 읽히지 않게 이름을 붙이고 앱의 경고와 다른 문단에).
 * → { title, why, said, note, command, danger, risky, options, unsandboxed, files, fields: [[이름, 값, 굵게 보일 자리]], raw, about, unsure, unseen, blank, body }
 *   danger: 명령에서 굵게 보일 자리, risky: 되돌리기 어려운 것이 있음(원문 전체에서 찾음), body: 무엇이 중심인지('command' | 'diff' | 'text' | 'fields' | '')
 */
export function approvalView(req = {}) {
  const p = req.parts && typeof req.parts === 'object' && !Array.isArray(req.parts) ? req.parts : null;
  const detail = String(req.detail ?? '');
  const dir = req.cwd ? `${String(req.cwd).replace(/\/$/, '')}/` : '';
  const v = { body: '', command: '', options: [], unsandboxed: false, danger: [], risky: false, files: [], rows: [], fields: [], note: '', raw: '', about: [], unsure: false, blank: false };
  const screen = !!p && movesScreen(req, p);
  const why = [];
  let said = '';
  if (p) {
    const full = typeof p.command === 'string' ? p.command : '';
    v.command = showUnseen(typeof p.script === 'string' && p.script ? p.script : full);
    v.options = runOptions(p.run);
    v.unsandboxed = p.run?.unsandboxed === true;
    v.files = (Array.isArray(p.files) ? p.files : []).map((f) => fileRow(f, dir));
    v.rows = fieldRows(p.fields);
    if (p.ask === 'control') { v.app = v.rows.find(isApp)?.text || ''; v.rows = controlRows(v.rows, v.app); if (v.app && p.risk === 'high') why.push(t('ai.permit.controlRisk')); }
    else if (screen && p.ask !== 'browse' && namedBrowserAct(bareTool(req))) v.rows = namedRows(v.rows);
    v.note = showUnseen(p.lead);
    if (p.note) v.rows.push({ name: '', id: 'note', tag: 'note', label: t('ai.permit.field.note'), text: showUnseen(p.note) }); // 함께 온 설명은 하는 일 뒤에, 이름을 붙여
    v.about = (Array.isArray(p.about) ? p.about : []).filter(Array.isArray).map(([k, x]) => [String(k), showUnseen(x)]);
    v.unsure = p.unsure === true;
    v.blank = nothingToShow(req);
    if (full !== v.command || v.rows.length || v.options.length || v.unsandboxed) v.raw = showUnseen(detail);
    if (screen) said = showUnseen(foldBlanks(p.why)).trim(); else why.push(foldBlanks(p.why));
    if (!req.svcBot) why.push(req.reason);
    v.risky = [full, p.script, ...(p.fields || []).filter((r) => !PROSE.has(fieldRow(r).id)).map((r) => r[1])].some((x) => dangerRanges(x).length > 0);
  } else {
    if (isCommand(req)) v.command = showUnseen(detail); else v.note = showUnseen(detail);
    v.prose = !v.command && (req.kind === 'svcRun' || req.svcBot?.pcWork === true); // 봇의 PC 작업 확인: 봇이 쓴 글이라 꾸며서 보여요(Mac 승인 창과 같게)
    if (!req.svcBot) why.push(req.summary, req.reason);
    v.blank = nothingToShow(req);
    v.risky = isCommand(req) && dangerRanges(detail).length > 0;
  }
  v.danger = dangerRanges(v.command);
  v.unseen = req.unseen === true || [p || detail, req.reason, req.tool].some(hasUnseen);
  // 봇 확인은 화면이 에이전트가 적은 까닭(agentReason)을 따로 보여요: 같은 글을 또 적지 않아요. 화면을 움직이는 요청의 why 는 앱의 경고라 늘 남겨요
  const told = req.svcBot ? String(req.agentReason ?? '') : '';
  if (told.includes(said)) said = '';
  const whys = [...new Set(why.map((x) => showUnseen(x).trim()))].filter((x) => x && (screen || !told.includes(x)));
  const long = (x) => x.length > LONG_WHY || x.split('\n').length > 2 || v.command.split('\n').length > LONG_COMMAND;
  const down = said && (long(said) || said.includes('\n')); // 설명은 한 줄일 때만 위에(둘째 줄이 앱의 말처럼 보이지 않게)
  const low = screen ? [] : whys.filter(long); // 화면을 움직이는 요청의 why 는 앱의 말뿐이에요. 에이전트가 같은 글을 적어도, 길어도 에이전트 설명으로 옮기지 않아요
  v.rows.push(...[...(down ? [said] : []), ...low].map((x) => ({ name: '', id: 'said', tag: 'said', label: t('ai.permit.field.said'), text: x })));
  v.fields = v.rows.map((x) => [x.label, x.text, PROSE.has(x.id) ? [] : dangerRanges(x.text)]);
  v.body = v.command ? 'command' : v.files.some((f) => f.diff && f.text) ? 'diff' : v.files.some((f) => f.text) ? 'text' : v.fields.length ? 'fields' : v.note ? 'text' : '';
  return { ...v, title: titleOf(req, v, p), why: whys.filter((x) => !low.includes(x)).join('\n'), said: down ? '' : said };
}

/** 무엇을 하는지 알려 주지 않은 요청: 볼 것이 없어 승인할 수 없어요 */
export const nothingToShow = (r) => r?.blank === true || r?.parts?.blank === true || (!!r && !r.parts && !['detail', 'summary', 'reason', 'target'].some((k) => String(r[k] ?? '').trim()));

/** 되돌리기 어려운 요청인지: 방패·테두리를 주황으로, 넓게 허락하는 선택은 감춰요 */
export const isDangerous = (req, v = approvalView(req)) => v.risky || v.danger.length > 0 || req?.change === 'delete' || v.files.some((f) => f.change === 'delete');

/**
 * 플랫폼이 "한 번만"을 주지 않은 요청(ACP allow_once 없음)에 할 수 있는 답: 'once'(보통) · 'keep'(계속 허락만 됨, 그 이름을 보고 고름) ·
 * 'none'(거절만: 기억하면 안 되는 자리이거나 되돌리기 어려운 명령, 또는 무엇을 하는지 알려 주지 않은 요청). 넓은 허락을 "이번만"이라는 이름으로 보내지 않아요.
 */
export const onceState = (req, danger = isDangerous(req)) => (nothingToShow(req) ? 'none' : !req?.onceMissing ? 'once' : req.rule && !req.noRemember && !req.outside && !danger ? 'keep' : 'none');

// ---------- [항상 승인 ⌄]: 줄마다 어디까지 묻지 않는지 적어요

const destHint = (req, dest) => (!req.rule?.dests?.length ? req.ai === 'claude' ? t('ai.permit.scope.dest.session') : t(req.rule?.by ? 'ai.permit.scope.byAgent' : 'ai.permit.scope.engine', { ai: req.rule?.by || 'Codex' })
  : t(`ai.permit.scope.dest.${dest}`));
/** 고를 수 있는 범위(좁은 것부터). [{ value, label, hint, wide }] · dests: 저장할 곳 [{ value, label }] */
export function approvalScopes(req, dest = req?.rule?.dest || '', { danger = false } = {}) {
  if (!req || danger || req.truncated || nothingToShow(req) || req.outside || req.onceMissing) return { items: [], dests: [] };
  const items = [];
  const session = (req.rule?.dests || []).join() === 'session'; // 브라우저의 사이트: 이 작업에서만 기억하는 규칙
  if (!req.noRemember && !req.ruleOnly) {
    // 컴퓨터 사용은 도구가 아니라 앱마다 기억해요(tool: 'Calculator 조작')
    items.push(req.parts?.ask === 'control' ? { value: 'room', label: t('ai.permit.scope.sameApp', { what: req.tool }), hint: t(approvalView(req).app ? 'ai.permit.scope.sameAppHint' : 'ai.permit.scope.dest.session') } : req.rememberLabel
      ? { value: 'room', label: t('ai.permit.scope.sameTool'), hint: t('ai.permit.scope.sameToolHint') }
      : { value: 'room', label: t(isCommand(req) ? 'ai.permit.scope.sameCommand' : 'ai.permit.scope.sameRequest', { where: typeof req.roomId === 'number' ? 'room' : 'task' }), hint: t('ai.permit.scope.sameHint') });
  }
  if (req.rule) items.push({ value: `rule:${req.rule.dests?.length ? dest : ''}`, label: session ? t('ai.permit.scope.sameApp', { what: req.rule.label }) : req.rule.label, hint: destHint(req, dest), wide: /^(?:Bash|Edit|Write|WebFetch|mcp__[^_]+)(?:$|,)/.test(String(req.rule.raw || '')) });
  return { items, dests: (req.rule?.dests || []).map((d) => ({ value: d, label: t(`ai.permit.scope.save.${d}`) || DEST_LABEL[d] || d })) };
}

// Claude 도구 호출 한 건을 화면의 한 줄 [무엇을, 대상, 묶음]으로(순수 함수). claude.mjs(진행 조각)와 taskBoard.mjs(백그라운드 작업판의 단계)가 함께 써요.
import { actNameNow, browserAct, browserStep, browserTool, actName, isControlServer, namedBrowserAct, openHost } from '../../core/browserUse.mjs';
import { LOCALES, i18nFor, packsVersion, t } from '../../core/i18n/index.mjs';

// 내 AI 창의 도구 칸 한 줄: [무엇을, 대상, 묶음]. 이 Mac 에서만 보입니다. 같은 묶음이 연달아 나오면 화면이 한 줄로 묶습니다.
export function toolStep(name, input = {}) {
  const base = (p) => String(p || '').split('/').pop();
  if (['Read', 'NotebookRead'].includes(name)) return [t('agents.look.read'), base(input.file_path || input.notebook_path), 'read'];
  if (['Grep', 'Glob', 'LS'].includes(name)) return [t('agents.look.findCode'), input.pattern || input.query || base(input.path), 'search'];
  if (name === 'ToolSearch') return [t('agents.look.findTool'), /^select:/.test(input.query || '') ? '' : input.query, 'other']; // "select:이름"은 도구의 안쪽 이름
  if (['CronCreate', 'ScheduleWakeup'].includes(name)) return [t('agents.look.repeatOn'), /^<</.test(input.prompt || '') ? '' : input.prompt, 'other'];
  if (name === 'CronDelete') return [t('agents.look.repeatOff'), '', 'other'];
  if (name === 'CronList') return [t('agents.look.repeatList'), '', 'other'];
  if (name === 'Bash') return [t('agents.look.execute'), input.description || input.command, 'command'];
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return [t('agents.look.edit'), base(input.file_path || input.notebook_path), 'edit'];
  if (browserTool(name)) return [t('agents.look.browser'), browserStep(browserTool(name), input), 'browser'];
  if (name.startsWith('mcp__')) return mcpStep(name.split('__')[1], name.split('__').slice(2).join('__'), input);
  if (['WebSearch', 'WebFetch'].includes(name)) return [t('agents.look.web'), input.query || input.url, 'web'];
  if (['Task', 'Agent'].includes(name)) return [t('agents.look.subAgent'), input.description || input.subagent_type, 'agent'];
  return [name, '', 'other'];
}
/** 화면에 보일 서버 이름: 플러그인이 넣은 서버(plugin_플러그인_서버)와 claude.ai 커넥터(claude_ai_이름)는 앞에 붙은 안쪽 이름을 떼요 */
export const serverName = (server) => String(server || '').replace(/^plugin_[^_]+_(?=.)/, '').replace(/^claude_ai_(.+)$/, (_, name) => name.replaceAll('_', ' '));

/** MCP 서버의 도구 한 줄(Claude 의 mcp__서버__도구 와 Codex 의 server·tool 이 함께 씀). 브라우저 도구 이름(browser_click)은 하는 일로, 그 밖은 받은 이름 그대로 */
export function mcpStep(server, name, input = {}) {
  if (isControlServer(server)) return [t('agents.look.control'), '', 'control'];
  const act = namedBrowserAct(name);
  return [t('agents.look.mcpTool', { server: serverName(server) }), act ? actName(act, { host: act === 'open' ? openHost(input?.url) : '' }) : name, 'mcp'];
}

const LOOKS = ['read', 'edit', 'delete', 'move', 'search', 'execute', 'fetch', 'think', 'switchMode', 'other', 'hook', 'findCode', 'web', 'subAgent', 'waitSubAgent', 'listFiles', 'viewImage', 'makeImage', 'plan', 'findTool', 'repeatOn', 'repeatOff', 'repeatList', 'browser', 'control'];
let known = null; // 받은 사전들의 도구 이름 → 사전 키, 도구 이름 꼴('{server} 도구')
function knownLooks() {
  if (known?.version === packsVersion()) return known;
  known = { version: packsVersion(), keys: new Map(), mcp: [] };
  for (const { t: at } of LOCALES.map((l) => i18nFor(l))) {
    for (const k of LOOKS) known.keys.set(at(`agents.look.${k}`), k);
    known.mcp.push(at('agents.look.mcpTool', { server: '\n' }).split('\n'));
  }
  return known;
}
/**
 * 도구 칸의 이름을 지금 화면 언어로(순수 함수). 기록에는 그때의 언어로 저장된 글(label)만 있어, 우리 사전의 이름이면 그 키로 되짚어 다시 써요.
 * 에이전트가 지은 이름(ACP 의 제목 등)은 받은 그대로예요.
 */
export function stepLabel({ label = '', tool = '' } = {}) {
  if (browserTool(tool)) return t('agents.look.browser'); // 전에는 'claude-in-chrome 도구'로 남겼어요
  const { keys, mcp } = knownLooks();
  const key = keys.get(label);
  if (key) return t(`agents.look.${key}`);
  if (tool && label === tool) return toolStep(tool)[0]; // 이름표가 없던 때의 기록
  if (tool !== 'mcp' && !tool.startsWith('mcp__')) return label;
  for (const [head, tail] of mcp) if (label.length > head.length + tail.length && label.startsWith(head) && label.endsWith(tail)) return t('agents.look.mcpTool', { server: serverName(label.slice(head.length, tail ? -tail.length : undefined)) });
  return label;
}
/**
 * 도구 칸의 대상을 지금 화면 언어로(순수 함수). 브라우저 도구만 우리 말이라 다시 써요: 받은 입력이 있으면 그것으로, 없으면 사전의 글을 되짚어서.
 * 전의 기록에는 도구 이름('computer')이 그대로 남아 있어, 하는 일을 모르면 비워요. 나머지 도구의 대상은 받은 그대로예요.
 */
// site: 승인할 때 알게 된 사이트(src/lib/askRows.js). 이름에 이미 있으면("localhost:7970 열기") 되풀이하지 않아요
export function stepTarget({ site = '', ...p } = {}) {
  const said = targetOf(p);
  return !site || said.split(' ').includes(site) ? said : [said, site].filter(Boolean).join(' · ');
}
function targetOf({ tool = '', target = '', input = '', group = '' }) {
  if (group === 'control') return target; // 앱 이름은 받은 그대로
  const name = browserTool(tool);
  if (!name && namedBrowserAct(target)) return actName(namedBrowserAct(target)); // 전에 남긴 browser_click 꼴
  const now = name || group === 'browser' || tool === 'mcp' || /^mcp__.+__browser_/.test(tool) ? actNameNow(target) : '';
  if (!name) return now || target;
  let given = null;
  try { given = typeof input === 'string' && input.startsWith('{') ? JSON.parse(input) : null; } catch { /* 잘린 입력 */ }
  if (given) return browserStep(name, given);
  return now || (target && !/^[a-z][a-z_]*$/.test(target) ? target : actName(browserAct(name)));
}
/** 도구 칸 하나를 대상만으로 부를 때의 이름("npm test"). 브라우저·컴퓨터 사용은 무엇의 일인지 함께("브라우저 · 클릭") */
export function stepName(p) {
  const target = stepTarget(p);
  return ['browser', 'control'].includes(p?.group) || browserTool(p?.tool) ? [stepLabel(p), target].filter(Boolean).join(' · ') : target;
}

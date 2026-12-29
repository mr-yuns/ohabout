// 에이전트 플랫폼 목록(설정 › 에이전트 연결·새 대화). 목록 자체는 electron/agentPlatforms.mjs(Orca 와 같은 이름·명령)에 있고, 여기서는 화면용 아이콘을 붙입니다.
//   모두 이 Mac 에 설치·로그인한 CLI 를 그대로 씁니다(cmd 로 설치를 찾음).
//   connect: native(Claude·Codex 대화 화면) · acp(ACP 로 대화 화면) · terminal(그 폴더에서 터미널 탭으로 엶)
import { AGENT_PLATFORMS } from '../../electron/agentPlatforms.mjs';
import { aiLabelOf } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import grok from '../assets/agents/grok.png';
import copilot from '../assets/agents/copilot.png';
import cursor from '../assets/agents/cursor.png';
import opencode from '../assets/agents/opencode.png';
import qwenCode from '../assets/agents/qwen-code.png';
import kimi from '../assets/agents/kimi.png';
import amp from '../assets/agents/amp.png';
import goose from '../assets/agents/goose.png';
import cline from '../assets/agents/cline.png';
import kiro from '../assets/agents/kiro.png';
import droid from '../assets/agents/droid.png';

/** PNG 로 넣어 둔 로고(Claude·OpenAI·Gemini 는 components/AgentIcon.jsx 의 SVG). 없는 플랫폼은 첫 글자로 그립니다. */
export const AGENT_ICON_FILES = { grok, copilot, cursor, opencode, opencode2: opencode, 'qwen-code': qwenCode, kimi, amp, goose, cline, kiro, droid };
const ICON = { claude: 'claude', codex: 'openai', gemini: 'gemini', antigravity: 'gemini' };

export const LOCAL_AGENTS = AGENT_PLATFORMS.map((p) => ({ ...p, icon: ICON[p.id] || p.id, supported: true }));

/** 대화 화면으로 쓰는 플랫폼(Claude·Codex·ACP) */
export const chatAgents = () => LOCAL_AGENTS.filter((a) => a.connect !== 'terminal');
/** 터미널로 여는 플랫폼 */
export const terminalAgents = () => LOCAL_AGENTS.filter((a) => a.connect === 'terminal');
export const supportedLocalAgents = () => LOCAL_AGENTS;
export const localAgentOf = (id) => LOCAL_AGENTS.find((a) => a.id === id) || null;
/**
 * 찾기(설정 찾기·⌘K)에 붙이는 플랫폼 이름 낱말: 연결할 수 있는 모든 플랫폼의 이름과 id(2026-12-16 소유자: 문구를 Claude·Codex 로 한정하지 않게).
 * 사전에 이름을 적어 두지 않고 목록에서 만들어, 플랫폼이 늘면 찾기도 따라가요.
 */
let platformKeysCache = null;
export const platformSearchKeys = () => (platformKeysCache ??= [...new Set(LOCAL_AGENTS.flatMap((a) => [a.label, a.id, a.maker].filter(Boolean)))].join(' '));
/** 아이콘 이름(AgentIcon 의 icon) */
/** 목록·⌘K 에 보이는 플랫폼 이름: 설정 › 에이전트 연결과 같은 이름(Claude Code·Codex·Cursor 등) */
export const agentNameOf = (agent) => localAgentOf(agent)?.label || aiLabelOf(agent) || t('home.board.agentFallback');
export const agentIconOf = (id) => localAgentOf(id)?.icon || String(id || '');

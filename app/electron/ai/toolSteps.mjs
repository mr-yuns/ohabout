// Claude 도구 호출 한 건을 화면의 한 줄 [무엇을, 대상, 묶음]으로(순수 함수). claude.mjs(진행 조각)와 taskBoard.mjs(백그라운드 작업판의 단계)가 함께 써요.
import { t } from '../../core/i18n/index.mjs';

// 내 AI 창의 도구 칸 한 줄: [무엇을, 대상, 묶음]. 이 Mac 에서만 보입니다. 같은 묶음이 연달아 나오면 화면이 한 줄로 묶습니다.
export function toolStep(name, input = {}) {
  const base = (p) => String(p || '').split('/').pop();
  if (['Read', 'NotebookRead'].includes(name)) return [t('agents.look.read'), base(input.file_path || input.notebook_path), 'read'];
  if (['Grep', 'Glob', 'LS', 'ToolSearch'].includes(name)) return [t('agents.look.findCode'), input.pattern || input.query || base(input.path), 'search'];
  if (name === 'Bash') return [t('agents.look.execute'), input.description || input.command, 'command'];
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return [t('agents.look.edit'), base(input.file_path || input.notebook_path), 'edit'];
  if (name.startsWith('mcp__')) return [t('agents.look.mcpTool', { server: name.split('__')[1] }), name.split('__').slice(2).join('__'), 'mcp'];
  if (['WebSearch', 'WebFetch'].includes(name)) return [t('agents.look.web'), input.query || input.url, 'web'];
  if (['Task', 'Agent'].includes(name)) return [t('agents.look.subAgent'), input.description || input.subagent_type, 'agent'];
  return [name, '', 'other'];
}


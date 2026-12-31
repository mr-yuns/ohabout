// "/" 목록 한 줄의 그림과 묶음 이름(Mac AgentSlash.jsx·AiChat.jsx, 폰 SlashPicks.jsx)
import React from 'react';
import { GROUP_LABEL } from '../../electron/aiCommands.mjs';
import { ToolLogo } from './ToolsParts.jsx';

/** 줄 앞의 그림: 도구에서 온 것은 그 로고, 스킬·MCP 는 종류의 그림, 명령은 없음 */
export function SlashMark({ item, logos, size }) {
  if (item.tool) return <ToolLogo item={{ key: item.tool.key, kind: item.group === 'skill' ? 'skill' : 'mcp', hasLogo: true }} src={logos[item.tool.key]} size={size} />;
  return item.group === 'skill' || item.kind === 'server' ? <ToolLogo item={{ kind: item.group === 'skill' ? 'skill' : 'mcp' }} src="" size={size} /> : null;
}
export const slashLogoKeys = (items) => [...new Set(items.map((i) => i.tool?.key).filter(Boolean))];
export const slashGroup = (group, t) => (group === 'tool' ? t('tools.slash.tool') : GROUP_LABEL[group]);

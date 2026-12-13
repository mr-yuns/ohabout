import React, { useState } from 'react';
import { EmptyState, Select } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { WorkspaceOpenBar } from './WorkspaceParts.jsx';
import { canContinueAgentTask } from '../../electron/agentPlatforms.mjs';

export default function WorkspaceEntryPlatform({ ws, roomId, onSettings, onChooseSession, ...openProps }) {
  const { t } = useT();
  const [selection, setSelection] = useState('');
  const platforms = (ws.platforms || []).filter(p => p.connected && p.available && p.ok);
  if (!platforms.length) return <EmptyState title={t('workspace.panel.agentNone')}
    action={<button type="button" className="btn" onClick={onSettings}>{t('workspace.panel.agentSettings')}</button>} />;
  const selected = platforms.find(p => p.id === selection);
  return <div className="ws-entry-platform">
    <label htmlFor={`ws-platform-${roomId}`}>{t('workspace.collaboration.choosePlatform')}</label>
    <Select id={`ws-platform-${roomId}`} value={selected?.id || ''} onChange={setSelection}
      placeholder={t('workspace.collaboration.pickPlatform')} options={platforms.map(p => ({ value: p.id, label: p.name }))} />
    {selected && <WorkspaceOpenBar ws={ws} roomId={roomId} {...openProps} openingPlatform={selected.id}
      onChooseSession={canContinueAgentTask(selected.id) ? () => onChooseSession(selected.id) : undefined} />}
  </div>;
}

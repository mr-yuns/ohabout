import React, { useState } from 'react';
import { Icon } from '../ui.jsx';
import { CheckLine, EventChecks, ListInput, PickChips } from './ServiceBotParts.jsx';
import { JIRA_GROUPS } from '../lib/svcText.js';
import { useSvcRead } from '../lib/svcRead.js';
import { useT } from '../lib/i18n.jsx';

// Jira 연결 자료와 자동 실행의 Jira 칸(서비스 봇 설계안 4.3). 서버는 server/src/connectors/jira.js 예요.
// 연결하는 창은 SvcConnect.jsx, 연결한 것의 화면은 SvcConnList.jsx 예요.

/** 내 Jira 연결(GET /api/svc-connect/jira) */
export function useJira(enabled) {
  return useSvcRead('jira', () => window.room.api('GET', '/api/svc-connect/jira'), { on: enabled });
}

export const JIRA_RULE_DEFAULT = { groups: [], projects: [], statuses: [], issueTypes: [], labels: [], skipOwn: true };
export const jiraRuleOf = (events) => ({ ...JIRA_RULE_DEFAULT, ...(events || {}) });
export const jiraRuleOut = (r) => ({ groups: r.groups, projects: r.projects, statuses: r.statuses, issueTypes: r.issueTypes, labels: r.labels, skipOwn: r.skipOwn });

export function JiraRuleFields({ rule, setRule, scopes = [] }) {
  const { t } = useT();
  const [more, setMore] = useState(false);
  const set = (patch) => setRule({ ...rule, ...patch });
  return (
    <>
      {scopes.length > 0 && <PickChips title={t('bots.autos.projects')} hint={t('bots.autos.projectsAll')} items={[...new Set([...scopes, ...rule.projects])].map((id) => ({ id, name: id }))} value={rule.projects} onChange={(projects) => set({ projects })} />}
      <div className="svc-q-f"><b>{t('bots.autos.whichEvents')}</b>
        <EventChecks options={JIRA_GROUPS} value={rule.groups} onChange={(groups) => set({ groups })} first={3} />
        {rule.groups.includes('status') && <ListInput label={t('bots.svcJr.statusAfter')} value={rule.statuses} placeholder={t('bots.autos.statusPh')} note={t('bots.autos.emptyAll')} onChange={(statuses) => set({ statuses })} />}
        {rule.groups.includes('label') && <ListInput label={t('bots.svcGh.labelName')} value={rule.labels} placeholder="bug, urgent" note={t('bots.autos.emptyAll')} onChange={(labels) => set({ labels })} />}
        <ListInput label={t('bots.svcJr.issueType')} value={rule.issueTypes} placeholder={t('bots.autos.issueTypePh')} note={t('bots.autos.emptyAll')} onChange={(issueTypes) => set({ issueTypes })} />
      </div>
      <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.svcGh.exceptN')}</button>
      {more && (
        <div className="svc-checks one">
          <CheckLine checked={rule.skipOwn} onChange={(v) => set({ skipOwn: v })}>{t('bots.svcGh.skipOwn')}</CheckLine>
        </div>
      )}
    </>
  );
}

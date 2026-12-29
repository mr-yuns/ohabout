import React, { useState } from 'react';
import { ErrorLine, Icon } from '../ui.jsx';
import { CheckLine, ListInput, PickChips } from './ServiceBotParts.jsx';
import { useSvcRead } from '../lib/svcRead.js';
import { useT } from '../lib/i18n.jsx';

// Slack 연결 자료와 자동 실행의 Slack 칸(서비스 봇 설계안 4.3). 서버는 server/src/connectors/slack.js 예요.
// 연결하는 창은 SvcConnect.jsx, 연결한 것의 화면은 SvcConnList.jsx 예요.

/** 내 Slack 워크스페이스(GET /api/svc-connect/slack) */
export function useSlack(enabled) {
  return useSvcRead('slack', () => window.room.api('GET', '/api/svc-connect/slack'), { on: enabled });
}

export const SLACK_RULE_DEFAULT = { channels: [], words: [], people: [], threads: false, skipOwn: true };
export const slackRuleOf = (events) => ({ ...SLACK_RULE_DEFAULT, ...(events || {}) });
export const slackRuleOut = (r) => ({ channels: r.channels, words: r.words, people: r.people, threads: r.threads, skipOwn: r.skipOwn });

/** channels: null(읽는 중) | 봇이 들어간 채널. error: 읽지 못함 */
export function SlackRuleFields({ rule, setRule, channels = null, error = '', onRetry = null, handle = '' }) {
  const { t } = useT();
  const [more, setMore] = useState(false);
  const set = (patch) => setRule({ ...rule, ...patch });
  const known = new Set((channels || []).map((c) => c.id));
  const items = [...(channels || []).map((c) => ({ id: c.id, name: `#${c.name}` })), ...rule.channels.filter((c) => !known.has(c)).map((id) => ({ id, name: `#${id}` }))];
  return (
    <>
      <PickChips title={t('bots.autos.channels')} items={items} value={rule.channels} onChange={(list) => set({ channels: list })}
        none={error ? null : <p className="svc-q-note">{channels ? t('bots.svcSl.noCh', { handle }) : t('common.loading')}</p>} />
      {error ? <ErrorLine text={error} onRetry={onRetry} /> : null}
      <div className="svc-q-f"><b>{t('bots.svcSl.newMsg')}</b>
        <ListInput label={t('bots.svcSl.words')} value={rule.words} placeholder={t('bots.autos.wordsPh')} note={t('bots.autos.emptyAll')} onChange={(words) => set({ words })} />
        <CheckLine checked={rule.threads} onChange={(v) => set({ threads: v })}>{t('bots.svcSl.threads')}</CheckLine>
      </div>
      <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.svcGh.exceptN')}</button>
      {more && (
        <div className="svc-checks one">
          <CheckLine checked={rule.skipOwn} onChange={(v) => set({ skipOwn: v })}>{t('bots.svcSl.skipOwn')}</CheckLine>
        </div>
      )}
    </>
  );
}

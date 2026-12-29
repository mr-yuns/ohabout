// 바꾼 기록 한 묶음: 설정 › 서버(앱 관리자, 앱 전체)와 설정 › 사용자 관리(회사 관리자, 자기 회사)가 함께 써요. 읽는 법은 lib/auditLog.js(폰과 같음).
// 처음에는 최근 8건만, [이전 기록 더 보기]를 누르면 읽어 둔 것을 펼치고 그다음부터 한 쪽씩 이어 읽어요.
import React, { useState } from 'react';
import { FailRow } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { auditWho } from '../lib/auditLog.js';
import { dateText, whenText } from '../lib/format.js';

const FIRST = 8;

/** log: useAuditLog 가 돌려준 것 */
export default function AuditLog({ log, section }) {
  const { t } = useT();
  const { entries, next, error, more, moreError, reload, loadMore } = log;
  const [all, setAll] = useState(false);
  const retry = () => reload().catch(() => {});
  if (!entries && !error) return null; // 읽는 동안은 자리를 만들지 않아요(아래에 이어지는 묶음이 없음)
  const rest = entries ? entries.length - FIRST : 0;
  return (
    <div className="user-group audit-log" data-section={section}>
      <div className="mini-label set-title">{t('settings.users.audit')}{next === undefined && entries?.length > 0 && <span>{t('settings.users.auditRecent', { n: entries.length })}</span>}</div>
      {!entries ? <div className="set-rows"><FailRow className="set-row" error={error} onRetry={retry} /></div> : entries.length === 0 ? <div className="set-rows"><div className="set-row"><span className="hint">{t('settings.users.auditNone')}</span></div></div> : (
        <div className="set-rows"><ul className="audit-list">
          {(all ? entries : entries.slice(0, FIRST)).map((a) => {
            const who = auditWho(a, t); // 이름은 겹칠 수 있어, 누가 누구에게 한 일인지 메일로 함께 보여 줍니다.
            return (
              <li key={a.id}>
                <time className="audit-when" dateTime={a.at} title={dateText(a.at, { time: true, full: true })}>{whenText(a.at)}</time>
                <span className="audit-text selectable">{a.text}{who.length > 0 && <span className="audit-mail">{who.join(' · ')}</span>}</span>
              </li>
            );
          })}
        </ul></div>
      )}
      {all && moreError ? <FailRow error={moreError} onRetry={loadMore} /> : (rest > 0 || next) && (!all || next) ? (
        <button type="button" className="btn text sm" disabled={!!more} aria-busy={!!more || undefined} onClick={() => { if (all) void loadMore(); else setAll(true); }}>
          {more ? <><i className="spin sm" aria-hidden="true" />{t('common.loading')}</> : next ? t('settings.users.auditMore') : t('settings.users.showMore', { n: rest })}
        </button>
      ) : null}
      {all && rest > 0 && <button type="button" className="btn text sm" onClick={() => setAll(false)}>{t('settings.users.showLess')}</button>}
    </div>
  );
}

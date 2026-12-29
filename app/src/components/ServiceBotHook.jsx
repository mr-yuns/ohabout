import React, { useState } from 'react';
import { Confirm, Icon } from '../ui.jsx';
import { copyLabel, useCopy } from '../lib/copy.js';
import { dropKept } from '../lib/keptDraft.js';
import { PRESET_LABEL } from '../lib/serviceBots.js';
import { hookPut } from '../lib/svcConn.js';
import { tTable } from '../lib/tTable.js';
import { useT } from '../lib/i18n.jsx';

// 막 만든 웹훅의 주소와 비밀값(서비스 봇 대화의 카드와 자동 실행 폼이 함께 써요). 비밀값은 이때 한 번만 보여요.
// 어디에 넣는지는 받는 서비스마다 달라요(MA6a-13): GitHub·GitLab·Jira 는 그 서비스 화면의 말로, 다른 도구는 서명 만드는 법까지.

/** 값 한 줄 + [복사]. 복사한 결과는 단추가 말해요(실패하면 "복사하지 못했어요"). secret: 가려 두고 [보기]를 눌러야 보여요 */
export function CopyRow({ label, value, secret = false, onCopied = () => {}, className = '' }) {
  const { t } = useT();
  const [state, run] = useCopy(2000);
  const [shown, setShown] = useState(!secret);
  return (
    <div className={`svc-copyrow${className ? ` ${className}` : ''}`}>
      <span>{label}</span>
      <code title={shown ? value : undefined}>{shown ? value : '•'.repeat(Math.min(24, String(value || '').length))}</code>
      {secret && <button type="button" className="btn sm text" aria-pressed={shown} onClick={() => setShown(!shown)}>{t(shown ? 'bots.svcGl.hide' : 'bots.svcGl.show')}</button>}
      <button type="button" className={`btn sm${state === 'fail' ? ' danger-text' : ''}`} aria-live="polite" onClick={() => { void run(value).then((ok) => { if (ok) onCopied(); }); }}>
        {state === 'ok' ? <Icon.Check size={12} /> : <Icon.Copy size={12} />}{copyLabel(state, t('bots.svcChat.copy'))}
      </button>
    </div>
  );
}

const STEPS = { github: 3, gitlab: 3, jira: 3 };

/**
 * @param {{ hook: { url:string, secret?:string }, preset?:string, onDone?: () => void, onSecret?: () => void }} p onDone 을 주면 [다 했어요](비밀값을 복사하지 않았으면 한 번 물어요).
 * onSecret: 비밀값을 받지 못한 주소에서 [비밀값 새로 만들기]
 */
export default function HookReceipt({ hook, preset = 'generic', onDone = null, onSecret = null, busy = false }) {
  const { t } = useT();
  const [done, setCopied] = useState(false);
  const copied = done || !hook.secret;
  const [ask, setAsk] = useState(false);
  const name = PRESET_LABEL[preset] || PRESET_LABEL.generic;
  const n = STEPS[preset] || 0;
  return (
    <div className="svc-hook-once" role="group" aria-label={t('bots.hookGet.title', { name, other: !n })}>
      <b>{t('bots.hookGet.title', { name, other: !n })}</b>
      <CopyRow label={t('bots.svcChat.hookUrl')} value={hook.url} />
      {hook.secret && <CopyRow label={t('bots.svcChat.hookSecret')} value={hook.secret} onCopied={() => setCopied(true)} />}
      {onSecret && <div className="svc-copyrow"><span>{t('bots.svcChat.hookSecret')}</span><small /><button type="button" className="btn sm" disabled={busy} onClick={onSecret}>{t('bots.hk.newSecret')}</button></div>}
      {n > 0 && <ol>{Array.from({ length: n }, (_, i) => <li key={i}>{t(`bots.hookGet.${preset}.${i + 1}`)}</li>)}</ol>}
      {!n && <details className="svc-setup-text"><summary>{t('bots.hookGet.ownTool')}</summary><p className="selectable">{t('bots.hookGet.sign')}</p></details>}
      {hook.secret && <small><Icon.Lock size={11} />{t('bots.hookGet.once')}</small>}
      {onDone && <div className="svc-form-f"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => (copied ? onDone() : setAsk(true))}>{t('bots.tf.done')}</button></div>}
      {ask && <Confirm title={t('bots.hookGet.leaveAsk')} confirmLabel={t('bots.tf.done')} danger={false} onClose={() => setAsk(false)} onConfirm={async () => { setAsk(false); onDone(); }} />}
    </div>
  );
}

/** Jira 웹훅 이벤트의 Jira 화면 이름 */
const JIRA_EVENT_NAME = tTable('bots.svcGl.jiraEv', { 'jira:issue_created': 'created', 'jira:issue_updated': 'updated', comment_created: 'comment' });
/**
 * GitLab·Jira 에 웹훅을 저절로 만들지 못했을 때 손으로 넣는 값(연결 창의 걸음, 연결 화면의 자세한 설정, 대화 카드).
 * 비밀값은 처음 보여 줄 때부터 10분만 서버가 보여 줘요(secretHidden, 서버 보안 검토 14번). 다시 보려면 확인한 뒤 새로 만들어요.
 */
export function ManualHook({ provider, manual: given, onToast }) {
  const { t } = useT();
  const [fresh, setFresh] = useState(null);
  const [ask, setAsk] = useState(false);
  if (!given) return null;
  const manual = fresh || given;
  const jira = provider === 'jira';
  const name = PRESET_LABEL[provider];
  const regenerate = async () => {
    try {
      const r = await window.room.api('POST', `/api/svc-connect/${provider}/${given.connectionId}/secret`, {});
      const next = jira ? r.manual : (r.secret ? { ...given, secret: r.secret, secretHidden: false } : null);
      if (next) { setFresh(next); dropKept(hookPut(provider, given.connectionId)); } else onToast?.(t('bots.svcGl.regenDone'));
    } catch (e) { onToast?.(e.message, null, 'error'); } finally { setAsk(false); }
  };
  return (
    <div className="svc-manual">
      <CopyRow label={t('bots.svcChat.hookUrl')} value={manual.url} />
      {manual.secretHidden
        ? <div className="svc-copyrow"><span>{t('bots.svcChat.hookSecret')}</span><small>{t('bots.svcGl.once')}</small>{given.connectionId ? <button type="button" className="btn sm" onClick={() => setAsk(true)}>{t('bots.svcGl.regen')}</button> : null}</div>
        : <CopyRow label={t('bots.svcChat.hookSecret')} value={manual.secret} secret />}
      <ol>{[1, 2, 3].map((i) => <li key={i}>{t(`bots.hookGet.${provider}.${i}`)}</li>)}</ol>
      <div className="svc-manual-ev"><b>{t('bots.svcGl.events')}</b><ul>{(manual.events || []).map((e) => <li key={e}><Icon.Check size={12} />{JIRA_EVENT_NAME[e] || e}</li>)}</ul></div>
      {jira && (
        <details className="svc-setup-text"><summary>{t('bots.svcGl.notAdmin')}</summary>
          <p>{t('bots.svcGl.notAdminBody')}</p>
          <p className="selectable svc-manual-letter">{manual.adminText}</p>
          <LetterCopy text={manual.adminText} />
          <p>{t('bots.svcGl.autoBody')}</p>
          {!manual.secretHidden && <CopyRow label={t('bots.svcGl.autoHeader')} value={`${manual.header}: ${manual.secret}`} secret />}
          {manual.jql && <CopyRow label="JQL" value={manual.jql} />}
        </details>
      )}
      {ask && <Confirm title={t('bots.svcGl.regenAsk')} danger confirmLabel={t('bots.svcGl.regen')} onClose={() => setAsk(false)} onConfirm={regenerate}>{t('bots.svcGl.regenBody', { name })}</Confirm>}
    </div>
  );
}
function LetterCopy({ text }) {
  const { t } = useT();
  const [state, run] = useCopy(2000);
  return <button type="button" className={`btn sm${state === 'fail' ? ' danger-text' : ''}`} onClick={() => run(text)}>{state === 'ok' ? <Icon.Check size={12} /> : <Icon.Copy size={12} />}{copyLabel(state, t('bots.svcGl.adminCopy'))}</button>;
}

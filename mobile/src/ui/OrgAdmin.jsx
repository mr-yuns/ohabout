// 설정 › 관리(앱 관리자만): 사용자 관리 · 개선 요청. Mac 설정의 같은 탭(app/src/dialogs/Settings.jsx Users, FeedbackAdmin.jsx)과 같은 서버 요청·문구·확인을 써요.
// 폰 모양: 줄을 누르면 동작 시트(Mac 의 ⋯ 메뉴), 위험한 동작은 ConfirmSheet, 임시 비밀번호는 한 번만 보이는 시트.
import React, { useCallback, useEffect, useState } from 'react';
import { isPublicDomain } from '@app/lib/org.js';
import { copyText } from '@app/lib/copy.js';
import { confirmAction } from '@app/lib/confirmText.js';
import { dateText, whenText } from '@app/lib/format.js';
import { FEEDBACK_STATUSES, kindLabel, statusLabel } from '@app/lib/feedback.js';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, Busy, ConfirmSheet, Icon, Section, Sheet, SheetAction, Skeleton, Switch, errorText, haptic } from './parts.jsx';
import { Page } from './Me.jsx';
import './orgAdmin.css';
import './reportsBlocks.css';

const orgOf = (u) => !!u.domain && !isPublicDomain(u.domain);


function Tags({ u, me, pending }) {
  const { t } = useT();
  const tags = [
    u.id === me.id && t('settings.users.me'),
    u.isAdmin && t('settings.users.admin'),
    u.orgAdmin && (u.orgRole === 'sub' ? t('settings.users.subAdmin') : t('settings.users.orgAdmin')),
    pending && u.orgAdminCandidate && t('settings.users.candidate'),
    u.mustChange && t('settings.users.mustChange'),
    u.hidden && t('settings.users.hiddenTag'),
    u.selfHidden && t('settings.users.selfHiddenTag'),
  ].filter(Boolean);
  return tags.length ? <span className="ua-tags">{tags.map((x) => <span key={x} className="chip">{x}</span>)}</span> : null;
}

/** 설정 › 사용자 관리: 가입 방식 스위치, 승인 대기·사용 중·사용 중지 묶음, 줄 동작 시트, 감사 기록 */
export function UsersAdminPage({ room, me, toast, onBack, onProfile }) {
  const { t } = useT();
  const [users, setUsers] = useState(null);
  const [settings, setSettings] = useState(null);
  const [audit, setAudit] = useState(null);
  const [auditAll, setAuditAll] = useState(false);
  const [problem, setProblem] = useState('');
  const [row, setRow] = useState(null); // 동작 시트를 연 사람
  const [ask, setAsk] = useState(null); // 확인 시트 { title, note, confirm, danger, run }
  const [temp, setTemp] = useState(null); // 방금 만든 임시 비밀번호 { u, password, expiresAt }
  const [copied, setCopied] = useState(false);
  const fetchAll = useCallback(async () => {
    const [u, s] = await Promise.all([room.api('GET', '/api/admin/users'), room.api('GET', '/api/admin/settings')]);
    setUsers(u.users);
    setSettings(s.settings);
    setProblem('');
    room.api('GET', '/api/admin/audit?limit=100').then((r) => setAudit(r.entries)).catch(() => {});
  }, [room]);
  const load = useCallback(() => fetchAll().catch((e) => setProblem(errorText(e))), [fetchAll]);
  useEffect(() => {
    load();
    const on = (m) => { if (m?.kind === 'pending' || m?.kind === 'org_pending') load(); };
    room.on('notify', on);
    return () => room.off('notify', on);
  }, [room, load]);
  const fail = (e) => { haptic('bad'); toast(errorText(e), 'bad'); };
  const patchSettings = async (body, done) => {
    const r = await room.api('PATCH', '/api/admin/settings', body);
    setSettings(r.settings);
    haptic('ok');
    toast(done);
    await load();
  };
  const update = async (u, body, done, undo = null) => {
    await room.api('POST', `/api/admin/users/${u.id}`, body);
    haptic('ok');
    if (undo) toast(done, 'info', 0, { label: t('settings.users.undo'), onClick: () => update(u, undo.body, undo.done).catch(fail) });
    else toast(done);
    await load();
  };
  const resetPassword = async (u) => {
    const r = await room.api('POST', `/api/admin/users/${u.id}/reset-password`, {});
    setCopied(false);
    setTemp({ u, password: r.tempPassword, expiresAt: r.expiresAt });
    await load();
  };
  const approveAll = async (list) => {
    let n = 0;
    try { for (const u of list) { await room.api('POST', `/api/admin/users/${u.id}`, { status: 'active' }); n += 1; } } finally {
      if (n) { haptic('ok'); toast(t('ui.approvedN', { n })); }
      await load();
    }
  };
  const confirm = (a) => { setRow(null); setAsk(a); };
  const hideAsk = (u) => confirm({ title: t('settings.users.askHide', { name: u.name }), confirm: t('settings.users.hide'),
    run: () => update(u, { hidden: true }, t('settings.users.hidden', { name: u.name }), { body: { hidden: false }, done: t('settings.users.shownAgain', { name: u.name }) }) });
  const all = users || [];
  const groups = [
    { key: 'pending', label: t('settings.users.pending'), list: all.filter((u) => u.status === 'pending') },
    { key: 'active', label: t('settings.users.active'), list: all.filter((u) => u.status === 'active') },
    { key: 'disabled', label: t('settings.users.disabled'), list: all.filter((u) => u.status === 'disabled') },
  ];
  const bulk = groups[0].list.filter((u) => u.approvalBy !== 'org' && !u.orgAdminCandidate);
  const r = row;
  const canReset = r && (r.canResetPassword ?? !orgOf(r));
  const askAct = ask ? confirmAction(ask.title) : null;
  return (
    <Page title={t('settings.nav.users')} onBack={onBack} onPull={fetchAll}>
      <p className="page-lead">{t('settings.users.sub')}</p>
      {problem && !users ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem} <button type="button" className="link-btn" onClick={load}>{t('common.retry')}</button></p> : null}
      {!users && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {settings ? (
        <Section
          footer={!settings.signupApproval ? <span className="nav-warn">{t('settings.users.noApprovalWarn', { domain: settings.allowedDomain })}</span> : settings.publicMode ? t('settings.users.publicMode') : null}>
          <Switch checked={settings.signupApproval} disabled={settings.signupApproval && (!settings.allowedDomain || !!settings.publicMode)} label={t('settings.users.signupApproval')}
            hint={settings.signupApproval && !settings.publicMode ? t('settings.users.signupApprovalDesc') : undefined}
            onChange={(v) => (v ? patchSettings({ signupApproval: true }, t('settings.users.approvalOn')).catch(fail)
              : setAsk({ title: t('settings.users.askApprovalOff', { domain: settings.allowedDomain }), run: () => patchSettings({ signupApproval: false }, t('settings.users.approvalOff')) }))} />
          {'publicMailAuto' in settings ? (
            <Switch checked={settings.publicMailAuto} disabled={!settings.publicMailAutoAvailable && !settings.publicMailAuto} label={t('settings.users.publicMail')}
              hint={settings.publicMailAutoAvailable ? t('settings.users.publicMailDesc') : t('settings.users.publicMailUnavailable')}
              onChange={(v) => (v ? setAsk({ title: t('settings.users.askPublicMail'), confirm: t('account.login.apply'), run: () => patchSettings({ publicMailAuto: true }, t('settings.users.publicMailOn')) })
                : patchSettings({ publicMailAuto: false }, t('settings.users.publicMailOff')).catch(fail))} />
          ) : null}
          {'questionContextAllowed' in settings ? (
            <Switch checked={settings.questionContextAllowed} label={t('settings.users.context')} hint={t('settings.users.contextDesc')}
              onChange={(v) => patchSettings({ questionContextAllowed: v }, v ? t('settings.users.ctxOn') : t('settings.users.ctxOff')).catch(fail)} />
          ) : null}
        </Section>
      ) : null}
      {groups.filter((g) => g.list.length).map((g) => (
        <Section key={g.key} className="ua-group" title={<span className="ua-head">{g.label}<span className="chip">{g.key === 'pending' ? t('settings.users.waiting', { n: g.list.length }) : g.list.length}</span>
          {g.key === 'pending' && bulk.length > 1 ? <button type="button" className="btn primary sm" onClick={() => setAsk({ title: t('ui.approveAllAsk', { n: bulk.length }), confirm: t('ui.approveAll'), run: () => approveAll(bulk) })}>{t('ui.approveAll')}</button> : null}</span>}>
          {g.list.map((u) => (
            <div key={u.id} className="ua-row" data-user={u.id}>
              <button type="button" className="ua-main" disabled={g.key !== 'active'} onClick={() => { haptic('tap'); setRow(u); }} aria-label={g.key === 'active' ? t('settings.users.menuFor', { name: u.name }) : undefined}>
                <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="md" />
                <span className="ua-tx">
                  <span className="ua-name"><b>{u.name}</b><Tags u={u} me={me} pending={g.key === 'pending'} /></span>
                  <small>{[u.title, u.email].filter(Boolean).join(' · ')}</small>
                  {u.domain ? <small className="ua-org">{orgOf(u) ? t('settings.users.company', { domain: u.domain }) : t('settings.users.publicDomain', { domain: u.domain })}</small> : null}
                </span>
                {g.key === 'active' ? <Icon.More size={18} className="ua-more" /> : null}
              </button>
              {g.key === 'pending' ? (
                u.approvalBy === 'org' ? <p className="ua-note">{t('settings.users.orgApproves')}</p> : (
                  <div className="ua-acts">
                    <button type="button" className="btn sm" onClick={() => setAsk({ title: t('settings.users.askDecline', { name: u.name }), run: () => update(u, { status: 'disabled' }, t('settings.users.declined', { name: u.name })) })}>{t('ui.reject')}</button>
                    {u.orgAdminCandidate
                      ? <button type="button" className="btn sm primary" onClick={() => setAsk({ title: t('settings.users.askApprove', { name: u.name, domain: u.domain }), run: () => update(u, { status: 'active' }, t('settings.users.approved', { name: u.name })) })}>{t('ui.approve')}</button>
                      : <Busy className="btn sm primary" onClick={() => update(u, { status: 'active' }, t('settings.users.approved', { name: u.name }))} onError={fail}>{t('ui.approve')}</Busy>}
                  </div>
                )
              ) : null}
              {g.key === 'disabled' ? <div className="ua-acts"><Busy className="btn sm" onClick={() => update(u, { status: 'active' }, t('settings.users.reactivated', { name: u.name }))} onError={fail}>{t('settings.users.reactivate')}</Busy></div> : null}
            </div>
          ))}
        </Section>
      ))}
      {audit ? (
        <Section title={t('settings.users.audit')} footer={audit.length > 8 ? <button type="button" className="btn text sm" onClick={() => setAuditAll(!auditAll)}>{auditAll ? t('settings.users.showLess') : t('settings.users.showMore', { n: audit.length - 8 })}</button> : null}>
          {audit.length === 0 ? <p className="section-empty">{t('settings.users.auditNone')}</p> : audit.slice(0, auditAll ? audit.length : 8).map((a) => (
            <div key={a.id} className="ua-audit">
              <time dateTime={a.at} title={dateText(a.at, { time: true, full: true })}>{whenText(a.at)}</time>
              <span>{a.text}{a.actorEmail || a.targetEmail ? <small>{[a.actorEmail && t('settings.users.auditBy', { email: a.actorEmail }), a.targetEmail && a.targetEmail !== a.actorEmail && t('settings.users.auditTarget', { email: a.targetEmail })].filter(Boolean).join(' · ')}</small> : null}</span>
            </div>
          ))}
        </Section>
      ) : null}
      {/* 사용 중인 사람의 동작(Mac ⋯ 메뉴와 같은 차례): 비밀번호 재설정 · 관리자 · 목록 숨기기 · 프로필 · 메일 복사 · 회사 관리자 · 사용 중지 */}
      <Sheet open={!!r} onClose={() => setRow(null)} title={r?.name || ''}>
        {r ? (
          <>
            {r.id !== me.id ? (canReset
              ? <SheetAction icon="Lock" sub={t('settings.users.resetHint')} onClick={() => confirm({ title: t('settings.users.askReset', { name: r.name }), run: () => resetPassword(r) })}>{t('settings.users.reset')}</SheetAction>
              : <p className="ua-note sheet-note">{t('settings.users.resetOrgHint')}</p>) : null}
            {r.id !== me.id ? (r.isAdmin
              ? <SheetAction icon="Shield" onClick={() => { setRow(null); update(r, { isAdmin: false }, t('settings.users.adminRemoved')).catch(fail); }}>{t('settings.users.removeAdmin')}</SheetAction>
              : <SheetAction icon="Shield" onClick={() => confirm({ title: t('settings.users.askAdmin', { name: r.name }), run: () => update(r, { isAdmin: true }, t('settings.users.adminMade', { name: r.name })) })}>{t('settings.users.makeAdmin')}</SheetAction>) : null}
            {r.hidden
              ? <SheetAction icon="Eye" onClick={() => { setRow(null); update(r, { hidden: false }, t('settings.users.shownAgain', { name: r.name })).catch(fail); }}>{t('settings.users.showInList')}</SheetAction>
              : !(r.id === me.id && r.selfHidden) ? <SheetAction icon="Eye" sub={t('settings.users.hideHint')} onClick={() => hideAsk(r)}>{t('settings.users.hideFromList')}</SheetAction> : null}
            {r.id !== me.id ? <SheetAction icon="Person" onClick={() => { setRow(null); onProfile({ id: r.id, name: r.name, title: r.title, email: r.email, tone: r.tone, photoV: r.photoV }); }}>{t('settings.users.viewProfile')}</SheetAction> : null}
            <SheetAction icon="Copy" onClick={async () => { setRow(null); const ok = await copyText(r.email); toast(ok ? t('settings.users.emailCopied') : t('settings.users.copyFailed'), ok ? '' : 'bad'); }}>{t('settings.users.copyEmail')}</SheetAction>
            {r.id !== me.id && !r.orgAdmin && orgOf(r) && r.orgHasMain === false ? (
              <SheetAction icon="Building" sub={t('settings.users.assignHint')} onClick={() => confirm({ title: t('settings.users.askAssign', { name: r.name, domain: r.domain }), confirm: t('settings.users.assign'),
                run: () => update(r, { orgAdmin: true }, t('settings.users.assigned', { name: r.name, domain: r.domain })) })}>{t('settings.users.assignAdmin')}</SheetAction>
            ) : null}
            {r.id !== me.id && r.orgAdmin ? (
              <SheetAction icon="Shield" danger onClick={() => confirm(r.orgRole === 'sub'
                ? { title: t('settings.users.askSubRevoke', { name: r.name }), confirm: t('settings.users.revoke'), danger: true, run: () => update(r, { orgAdmin: false }, t('settings.users.subRevoked', { name: r.name })) }
                : { title: t('settings.users.askOrgRevoke', { name: r.name }), confirm: t('settings.users.revoke'), danger: true, run: () => update(r, { orgAdmin: false }, t('settings.users.orgRevoked', { name: r.name }), { body: { orgAdmin: true }, done: t('settings.users.orgReassigned', { name: r.name }) }) })}>{t('settings.users.revokeOrg')}</SheetAction>
            ) : null}
            {r.id !== me.id ? (
              <SheetAction icon="Stop" danger onClick={() => confirm({ title: t('settings.users.askDisable', { name: r.name }),
                run: () => update(r, { status: 'disabled' }, t('settings.users.disabledDone', { name: r.name }), { body: { status: 'active' }, done: t('settings.users.reactivated', { name: r.name }) }) })}>{t('settings.users.disabled')}</SheetAction>
            ) : null}
          </>
        ) : null}
      </Sheet>
      {/* 단추 이름·빨강은 Mac 확인 창처럼 제목의 동사로 정해요(confirmAction). 따로 정한 것만 그대로 */}
      <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={ask?.title || ''} note={ask?.note} confirm={ask?.confirm || askAct?.label} danger={ask?.danger ?? askAct?.danger}
        onConfirm={async () => { await ask.run(); setAsk(null); }} onError={(e) => { setAsk(null); fail(e); }} />
      {/* 임시 비밀번호: 이 시트에서 한 번만 보여요(Mac 과 같이 메일로 보내지 않고 관리자가 직접 전달). 닫기는 [전달했어요]로만 */}
      <Sheet open={!!temp} onClose={() => setTemp(null)} title={temp ? t('settings.users.tempTitle', { name: temp.u.name }) : ''}>
        {temp ? (
          <>
            <p className="sheet-note confirm-note">{t('settings.users.tempDesc')}</p>
            <div className="ua-temp"><code>{temp.password}</code>
              <button type="button" className="btn sm" onClick={async () => { const ok = await copyText(temp.password); setCopied(ok ? 'ok' : 'fail'); }}>{copied === 'ok' ? t('misc.copy.ok') : copied === 'fail' ? t('misc.copy.fail') : t('misc.copy.idle')}</button></div>
            {temp.expiresAt ? <p className="sheet-note">{t('settings.users.tempUntil', { when: whenText(temp.expiresAt) })}</p> : null}
            <div className="sheet-actions stack"><button type="button" className="btn primary lg" onClick={() => setTemp(null)}>{t('settings.users.tempDone')}</button></div>
          </>
        ) : null}
      </Sheet>
    </Page>
  );
}

/** 설정 › 개선 요청(앱 관리자만): 받은 요청 목록 → 자세히(상태 바꾸기·이슈 다시 올리기·지우기). 첨부는 개수만 알리고 Mac 에서 열어요. */
export function FeedbackAdminPage({ room, toast, onBack }) {
  const { t } = useT();
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [problem, setProblem] = useState('');
  const [openId, setOpenId] = useState(null);
  const [askDelete, setAskDelete] = useState(false);
  const [newOnly, setNewOnly] = useState(false); // '새 것만' 칩(Mac 과 같음)
  const fetchItems = useCallback(() => room.api('GET', '/api/feedback').then((r) => { setItems(r.items); setNext(r.next); setProblem(''); }), [room]);
  const load = useCallback(() => fetchItems().catch((e) => setProblem(errorText(e))), [fetchItems]);
  useEffect(() => { load(); }, [load]);
  const fail = (e) => { haptic('bad'); toast(errorText(e), 'bad'); };
  const more = async () => {
    const r = await room.api('GET', `/api/feedback?before=${next}`);
    setItems((cur) => [...cur, ...r.items.filter((x) => !cur.some((y) => y.id === x.id))]);
    setNext(r.next);
  };
  const changed = (item) => setItems((cur) => cur.map((x) => (x.id === item.id ? item : x)));
  const item = items?.find((x) => x.id === openId) || null;
  if (item) {
    const setStatus = async (status) => { const r = await room.api('PATCH', `/api/feedback/${item.id}`, { status }); haptic('select'); changed(r.item); };
    const retryIssue = async () => { const r = await room.api('POST', `/api/feedback/${item.id}/issue`); changed(r.item); if (r.item.issueState === 'failed') toast(t('chat.feedback.issueFail'), 'bad'); };
    const github = /github\.com\//.test(item.issueUrl || '');
    return (
      <Page title={t('chat.feedback.title')} onBack={() => setOpenId(null)}>
        <article className="fa-detail">
          <div className="fa-title"><span className={`chip fa-kind ${item.kind}`}>{kindLabel(item.kind)}</span><h2>{item.title}</h2></div>
          <p className="fa-meta">{item.user.name} · {item.user.email}<br />{whenText(item.createdAt)} · {item.appVersion ? t('chat.feedback.appVersion', { v: item.appVersion }) : t('chat.feedback.noVersion')}{item.os ? ` · ${item.os}` : ''}</p>
          {item.issueUrl && ['created', 'closed'].includes(item.issueState) ? (
            <button type="button" className="btn sm fa-issue" onClick={() => window.room.openExternal(item.issueUrl)}>{`${github ? 'GitHub' : 'GitLab'} #${item.issueIid}`}<Icon.Out size={14} /></button>
          ) : null}
          {item.issueState === 'failed' ? <div className="fa-issue-fail"><span className="nav-warn">{t('chat.feedback.issueFail')}{item.issueError ? ` ${item.issueError}` : ''}</span><Busy className="btn sm" onClick={retryIssue} onError={fail}>{t('common.retry')}</Busy></div> : null}
          <pre className="fa-body">{item.body}</pre>
          {item.files.length ? <p className="fa-meta"><Icon.Clip size={14} /> {t('chat.feedback.attached', { n: item.files.length })} · {t('mobile.admin.filesOnMac')}</p> : null}
        </article>
        <Section className="seg-section" title={t('chat.feedback.status')}>
          <div className="text-size-pick">
            <div className="seg seg-n" role="radiogroup" aria-label={t('chat.feedback.status')} style={{ gridTemplateColumns: `repeat(${FEEDBACK_STATUSES.length}, minmax(0, 1fr))` }}>
              {FEEDBACK_STATUSES.map((s) => <button key={s.value} type="button" role="radio" aria-checked={item.status === s.value} className={item.status === s.value ? 'on' : ''} onClick={() => setStatus(s.value).catch(fail)}><span>{s.label}</span></button>)}
            </div>
          </div>
        </Section>
        <Section><button type="button" className="nav-row danger" onClick={() => { haptic('tap'); setAskDelete(true); }}><span className="nav-text"><span className="nav-title">{t('common.delete')}</span></span></button></Section>
        <ConfirmSheet open={askDelete} onClose={() => setAskDelete(false)} title={t('chat.feedback.deleteAsk', { title: item.title })} confirm={t('common.delete')}
          onConfirm={async () => { await room.api('DELETE', `/api/feedback/${item.id}`); setAskDelete(false); setItems((cur) => cur.filter((x) => x.id !== item.id)); setOpenId(null); toast(t('chat.feedback.deleted')); }}
          onError={(e) => { setAskDelete(false); fail(e); }} />
      </Page>
    );
  }
  return (
    <Page title={t('chat.feedback.title')} onBack={onBack} onPull={fetchItems}>
      {problem && !items ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem} <button type="button" className="link-btn" onClick={load}>{t('common.retry')}</button></p> : null}
      {!items && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {items && !items.length ? <Section><p className="section-empty">{t('chat.feedback.none')}</p></Section> : null}
      {items?.length ? (
        <div className="rep-chips fa-chips" role="group" aria-label={t('chat.feedback.status')}>
          <button type="button" className={`rep-chip${newOnly ? '' : ' on'}`} aria-pressed={!newOnly} onClick={() => setNewOnly(false)}>{t('report.history.allStates')}</button>
          <button type="button" className={`rep-chip${newOnly ? ' on' : ''}`} aria-pressed={newOnly} onClick={() => { haptic('select'); setNewOnly(true); }}>{t('settings.feedback.newOnly')}</button>
        </div>
      ) : null}
      {items?.length && newOnly && !items.some((x) => x.status === 'new') ? <Section><p className="section-empty">{t('settings.feedback.noNew')}</p></Section> : null}
      {items?.some((x) => !newOnly || x.status === 'new') ? (
        <Section>
          {items.filter((x) => !newOnly || x.status === 'new').map((x) => (
            <button key={x.id} type="button" className="nav-row fa-row" onClick={() => { haptic('tap'); setOpenId(x.id); }}>
              <span className={`chip fa-kind ${x.kind}`}>{kindLabel(x.kind)}</span>
              <span className="nav-text"><span className="nav-title">{x.title}</span><span className="nav-sub">{x.user.name} · {whenText(x.createdAt)}{x.files.length ? ` · ${t('chat.feedback.attached', { n: x.files.length })}` : ''}</span></span>
              <span className={`chip fa-status ${x.status}`}>{statusLabel(x.status)}</span>
            </button>
          ))}
        </Section>
      ) : null}
      {next ? <div className="fa-more"><Busy className="btn" onClick={more} onError={fail}>{t('chat.feedback.more')}</Busy></div> : null}
    </Page>
  );
}

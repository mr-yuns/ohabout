// 설정 › 관리: 사용자 관리(앱 관리자·회사 관리자) · 개선 요청(앱 관리자). Mac 설정의 같은 탭(app/src/dialogs/Settings.jsx Users, FeedbackAdmin.jsx)과 같은 서버 요청·문구·확인을 써요.
// 폰 모양: 줄을 누르면 동작 시트(Mac 의 ⋯ 메뉴), 위험한 동작은 ConfirmSheet, 임시 비밀번호는 한 번만 보이는 시트.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { isPublicDomain, signupRequests } from '@app/lib/org.js';
import { copyText } from '@app/lib/copy.js';
import { confirmAction } from '@app/lib/confirmText.js';
import { dateText, shortWhen, whenText } from '@app/lib/format.js';
import { FEEDBACK_STATUSES, kindLabel, statusLabel } from '@app/lib/feedback.js';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, Busy, Choice, ConfirmSheet, ErrorState, Icon, NavRow, RetryButton, Section, Sheet, SheetAction, Skeleton, SlideGroup, Switch, errorText, haptic } from './parts.jsx';
import { Page } from './Me.jsx';
import { useFadeEdges } from './ChatGroups.jsx';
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

/**
 * 설정 › 사용자 관리(결정 D9): 사람과 가입 신청을 다루는 한 곳. Mac 설정 › 사용자 관리(app/src/dialogs/Settings.jsx Users)와 같은 요청·문구.
 * 앱 관리자: 가입 승인·공용 이메일 스위치, 모든 가입 신청(회사 신청 포함, 다른 회사 관리자가 승인할 신청은 보기만), 사용 중·사용 중지, 감사 기록.
 * 회사 관리자: 회사 가입 방식, 회사 가입 신청, 관리자·숨긴 계정·회사 전용 계정(OrgPeople). 둘 다면 한 화면에 모두.
 */
export function UsersAdminPage({ room, me, toast, onBack, onProfile, focus = '' }) {
  const { t } = useT();
  const app = me?.isAdmin === true;
  const [org, setOrg] = useState(null);
  const [users, setUsers] = useState(null);
  const [orgList, setOrgList] = useState(null);
  const [settings, setSettings] = useState(null);
  const [audit, setAudit] = useState(null);
  const [auditAll, setAuditAll] = useState(false);
  const [problem, setProblem] = useState('');
  const [row, setRow] = useState(null); // 동작 시트를 연 사람
  const [ask, setAsk] = useState(null); // 확인 시트 { title, note, confirm, danger, run }
  const [temp, setTemp] = useState(null); // 방금 만든 임시 비밀번호 { u, password, expiresAt }
  const [copied, setCopied] = useState(false);
  const company = !!org && !org.isPublic && org.me?.orgAdmin === true;
  const fetchAll = useCallback(async () => {
    const o = await room.api('GET', '/api/org').catch(() => null);
    setOrg(o);
    const orgAdmin = !!o && !o.isPublic && o.me?.orgAdmin === true;
    const [u, s, p] = await Promise.all([
      app ? room.api('GET', '/api/admin/users') : null,
      app ? room.api('GET', '/api/admin/settings') : null,
      orgAdmin ? room.api('GET', '/api/org/pending') : null,
    ]);
    setUsers(u ? u.users : []);
    setSettings(s ? s.settings : null);
    setOrgList(p ? p.users || [] : []);
    setProblem('');
    if (app) room.api('GET', '/api/admin/audit?limit=100').then((r) => setAudit(r.entries)).catch(() => {});
  }, [room, app]);
  const load = useCallback(() => fetchAll().catch((e) => setProblem(errorText(e))), [fetchAll]);
  useEffect(() => {
    load();
    const on = (m) => { if (m?.kind === 'pending' || m?.kind === 'org_pending') load(); };
    room.on('notify', on);
    return () => room.off('notify', on);
  }, [room, load]);
  const loaded = users !== null && orgList !== null;
  const focused = useRef(false);
  useEffect(() => {
    if (focus !== 'pending' || !loaded || focused.current) return;
    focused.current = true;
    requestAnimationFrame(() => document.querySelector('.ua-requests')?.scrollIntoView({ block: 'start' }));
  }, [focus, loaded]);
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
  // 가입 신청 하나: 회사 관리자로 받은 신청은 회사 경로(거절 = rejected), 앱 관리자로 받은 신청은 사용자 경로(거절 = 사용 중지). 누가 할 수 있는지는 서버가 봐요.
  const send = (u, approve) => (u.via === 'org'
    ? room.api('PATCH', `/api/org/users/${u.id}`, { status: approve ? 'active' : 'rejected' })
    : room.api('POST', `/api/admin/users/${u.id}`, { status: approve ? 'active' : 'disabled' }));
  const decide = async (u, approve) => {
    await send(u, approve);
    haptic('ok');
    toast(approve ? t('settings.users.approved', { name: u.name }) : t('settings.users.declined', { name: u.name }));
    await load();
  };
  // 중간에 실패해도 앞서 승인한 수를 알리고 목록을 다시 읽어요
  const approveAll = async (list) => {
    let n = 0;
    let err = null;
    try { for (const u of list) { await send(u, true); n += 1; } } catch (e) { err = e; }
    await load();
    if (err) toast(n ? t('ui.approvePartial', { n, failed: list.length - n }) : errorText(err), 'bad');
    else if (n) { haptic('ok'); toast(t('ui.approvedN', { n })); }
  };
  const resetPassword = async (u) => {
    const r = await room.api('POST', `/api/admin/users/${u.id}/reset-password`, {});
    setCopied(false);
    setTemp({ u, password: r.tempPassword, expiresAt: r.expiresAt });
    await load();
  };
  // 회사 가입 방식(대표 회사 관리자만 고름, 서버가 확인). 바로 가입은 가입 때 메일 확인을 하는 서버에서만 고를 수 있어요.
  const autoOn = org?.settings?.autoApprove === true;
  const autoAvailable = org?.settings?.autoApproveAvailable === true;
  const setJoin = async (auto) => {
    await room.api('PATCH', '/api/org/settings', { autoApprove: auto });
    haptic('ok');
    toast(auto ? t('mobile.me.autoOnToast') : t('settings.org.autoOff'));
    await load();
  };
  const confirm = (a) => { setRow(null); setAsk(a); };
  const hideAsk = (u) => confirm({ title: t('settings.users.askHide', { name: u.name }), confirm: t('settings.users.hide'),
    run: () => update(u, { hidden: true }, t('settings.users.hidden', { name: u.name }), { body: { hidden: false }, done: t('settings.users.shownAgain', { name: u.name }) }) });
  const all = users || [];
  const requests = signupRequests(app ? all : [], company ? orgList || [] : []);
  const mixed = app && company; // 둘 다 받는 관리자에게만 회사 신청 표시를 붙여요
  const actionable = requests.filter((u) => !u.byOrg);
  const bulk = actionable.filter((u) => !u.orgAdminCandidate);
  const groups = [
    { key: 'active', label: t('settings.users.active'), list: all.filter((u) => u.status === 'active') },
    { key: 'disabled', label: t('settings.users.disabled'), list: all.filter((u) => u.status === 'disabled') },
  ];
  const r = row;
  const canReset = r && (r.canResetPassword ?? !orgOf(r));
  const askAct = ask ? confirmAction(ask.title) : null;
  return (
    <Page title={t('settings.nav.users')} onBack={onBack} onPull={fetchAll}>
      {problem && !loaded ? <ErrorState text={problem} onRetry={load} /> : null}
      {!loaded && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {/* 가입: 앱 가입 승인(앱 관리자)과 회사 가입 방식(회사 관리자). 가입 승인을 바꾸는 곳은 여기 한 곳이에요(D9). */}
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
        </Section>
      ) : null}
      {company ? (org.me?.canAppoint ? (
        <Section title={t('settings.org.methodFor', { domain: org.domain })} footer={autoAvailable ? (autoOn ? t('mobile.me.joinFooterAuto') : t('mobile.me.joinFooterOrg')) : t('mobile.me.joinFooterNoAuto')}>
          <Choice name="org-join" checked={!autoOn} label={t('settings.org.orgApproval')} onChange={() => { if (autoOn) setJoin(false).catch(fail); }} />
          <Choice name="org-join" checked={autoOn} disabled={!autoAvailable} label={t('settings.org.autoJoin')} hint={t('mobile.me.joinAutoHint')} onChange={() => { if (!autoOn) setAsk({ title: t('mobile.me.askAutoTitle'), note: t('mobile.me.askAutoNote'), confirm: t('account.login.apply'), danger: false, run: () => setJoin(true) }); }} />
        </Section>
      ) : (
        <Section>
          <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{t('settings.org.methodFor', { domain: org.domain })}</span></span><span className="nav-value">{autoOn ? t('mobile.me.joinAuto') : t('settings.org.orgShort')}</span></div>
        </Section>
      )) : null}
      {/* 가입 신청: 앱 관리자가 받은 신청과 회사 관리자가 받은 신청을 한 목록으로(D9) */}
      {loaded ? (
        <Section className="ua-group ua-requests" title={<span className="ua-head">{t('settings.users.pending')}{actionable.length ? <span className="chip">{t('settings.users.waiting', { n: actionable.length })}</span> : null}
          {bulk.length > 1 ? <button type="button" className="btn primary sm" onClick={() => setAsk({ title: t('ui.approveAllAsk', { n: bulk.length }), confirm: t('ui.approveAll'), danger: false, run: () => approveAll(bulk) })}>{t('ui.approveAll')}</button> : null}</span>}>
          {requests.length === 0 ? <p className="section-empty">{t('settings.users.noPending')}</p> : requests.map((u) => (
            <div key={u.id} className="ua-row" data-user={u.id} data-request={u.via}>
              <div className="ua-main">
                <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="md" />
                <span className="ua-tx">
                  <span className="ua-name"><b>{u.name}</b><Tags u={u} me={me} pending />{mixed && u.via === 'org' ? <span className="ua-tags"><span className="chip">{t('settings.org.orgApproval')}</span></span> : null}</span>
                  <small>{[u.title, u.email, u.createdAt && shortWhen(u.createdAt)].filter(Boolean).join(' · ')}</small>
                  {u.domain && u.via === 'app' ? <small className="ua-org">{orgOf(u) ? t('settings.users.company', { domain: u.domain }) : t('settings.users.publicDomain', { domain: u.domain })}</small> : null}
                </span>
              </div>
              {u.byOrg ? <p className="ua-note">{t('settings.users.orgApproves')}</p> : (
                <div className="ua-acts">
                  <button type="button" className="btn sm" onClick={() => setAsk({ title: t('settings.users.askDecline', { name: u.name }), note: u.via === 'org' ? t('mobile.me.rejectNote') : undefined, confirm: t('ui.reject'), run: () => decide(u, false) })}>{t('ui.reject')}</button>
                  {u.orgAdminCandidate
                    ? <button type="button" className="btn sm primary" onClick={() => setAsk({ title: t('settings.users.askApprove', { name: u.name, domain: u.domain }), run: () => decide(u, true) })}>{t('ui.approve')}</button>
                    : <Busy className="btn sm primary" onClick={() => decide(u, true)} onError={fail}>{t('ui.approve')}</Busy>}
                </div>
              )}
            </div>
          ))}
        </Section>
      ) : null}
      {groups.filter((g) => g.list.length).map((g) => (
        <Section key={g.key} className="ua-group" title={<span className="ua-head">{g.label}<span className="chip">{g.list.length}</span></span>}>
          {g.list.map((u) => (
            <div key={u.id} className="ua-row" data-user={u.id}>
              {/* 줄 전체를 누르면 동작 시트(⋯ 표시 없이) */}
              <button type="button" className="ua-main" disabled={g.key !== 'active'} onClick={() => { haptic('tap'); setRow(u); }} aria-label={g.key === 'active' ? t('settings.users.menuFor', { name: u.name }) : undefined}>
                <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="md" />
                <span className="ua-tx">
                  <span className="ua-name"><b>{u.name}</b><Tags u={u} me={me} /></span>
                  <small>{[u.title, u.email].filter(Boolean).join(' · ')}</small>
                  {u.domain ? <small className="ua-org">{orgOf(u) ? t('settings.users.company', { domain: u.domain }) : t('settings.users.publicDomain', { domain: u.domain })}</small> : null}
                </span>
              </button>
              {g.key === 'disabled' ? <div className="ua-acts"><Busy className="btn sm" onClick={() => update(u, { status: 'active' }, t('settings.users.reactivated', { name: u.name }))} onError={fail}>{t('settings.users.reactivate')}</Busy></div> : null}
            </div>
          ))}
        </Section>
      ))}
      {/* 회사 사람: 대표 인계 · 서브 관리자 · 숨긴 계정 · 회사 전용 계정(예전 설정 › 회사에서 옮김, D9) */}
      {company ? <OrgPeople room={room} org={org} toast={toast} reload={load} /> : null}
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
            {/* 할 수 없는 항목(회사 계정의 비밀번호 재설정)은 회색 안내 대신 숨겨요(Mac 줄 메뉴와 같게) */}
            {r.id !== me.id && canReset ? <SheetAction icon="Lock" sub={t('settings.users.resetHint')} onClick={() => confirm({ title: t('settings.users.askReset', { name: r.name }), run: () => resetPassword(r) })}>{t('settings.users.reset')}</SheetAction> : null}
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

/** 사용자 관리의 회사 사람 묶음(회사 관리자): 회사 전용 계정 · 대표 인계 · 서브 관리자 · 숨긴 계정. 요청은 예전 설정 › 회사와 같아요(서버가 권한을 확인). */
function OrgPeople({ room, org, toast, reload }) {
  const { t } = useT();
  const [handoff, setHandoff] = useState(null); // undefined: 같은 회사 구성원을 고르는 중
  const [appointing, setAppointing] = useState(false); // 서브 관리자로 지정할 사람을 고르는 중
  const [appointPick, setAppointPick] = useState(null); // 고른 사람(아래 [지정]으로 확정)
  const [hiding, setHiding] = useState(false); // 구성원 목록에서 숨길 사람을 고르는 중
  const [hidePick, setHidePick] = useState(null); // 고른 사람(아래 [숨기기]로 확정)
  const [scoping, setScoping] = useState(false); // 회사 전용으로 바꿀 사람을 고르는 중
  const [scopeAsk, setScopeAsk] = useState(null); // { member, on } 회사 전용으로 바꾸거나 다시 열지 묻는 중
  const fail = (e) => toast(errorText(e), 'bad');
  const setSubAdmin = async (member) => {
    const sub = member.role !== 'sub';
    await room.api('PATCH', `/api/org/admins/${member.id}`, { sub });
    toast(sub ? t('mobile.me.subSet', { name: member.name }) : t('mobile.me.subUnset', { name: member.name }));
    await reload();
  };
  const transfer = async (member) => {
    await room.api('PATCH', `/api/org/admins/main/${member.id}`, {});
    setHandoff(null);
    toast(t('settings.org.handedOff', { name: member.name }));
    await reload();
  };
  // 구성원 목록에서 숨기기(같은 회사 계정만): 사람 검색·접속 중·워크스페이스 구성원 목록에서만 빠져요.
  const setHidden = async (member, hidden) => {
    await room.api('PATCH', `/api/org/users/${member.id}/hidden`, { hidden });
    haptic('ok');
    toast(hidden ? t('settings.users.hidden', { name: member.name }) : t('settings.users.shownAgain', { name: member.name }));
    await reload();
  };
  // 계정마다 전체 워크스페이스에 다시 열거나 회사 전용으로 닫기(앱 관리자 계정은 아님).
  const setScope = async (member, on) => {
    await room.api('PATCH', `/api/org/users/${member.id}/scope`, { companyOnly: on });
    haptic('ok');
    toast(on ? t('settings.org.scopeClosed', { name: member.name }) : t('settings.org.scopeOpened', { name: member.name }));
    await reload();
  };
  const members = org.members || [];
  const scopeShown = members.some((member) => 'canScope' in member) && !!org.homeSpace;
  const limited = members.filter((member) => member.companyOnly);
  const scopeOthers = members.filter((member) => !member.companyOnly && member.canScope);
  // hidden: 관리자가 숨김(다시 보이게 할 수 있음) · selfHidden: 본인이 숨김(본인만 바꿈)
  const hiddenMembers = members.filter((member) => member.hidden || member.selfHidden);
  const hideable = members.filter((member) => !member.hidden && !member.selfHidden && member.canHide !== false);
  const candidates = members.filter((member) => member.role !== 'main');
  const subs = members.filter((member) => member.role === 'sub');
  const appointable = candidates.filter((member) => member.role !== 'sub');
  const initial = (name) => String(name || '?').trim()[0] || '?';
  const person = (member, action = null) => (
    <div className="org-person" key={member.id} data-org-person={member.id}>
      <span className="avatar">{initial(member.name)}</span>
      <span className="tx"><b>{member.name}</b><small>{member.email}</small></span>
      {action}
    </div>
  );
  const pickList = (list, picked, onPick) => list.map((member) => (
    <button key={member.id} type="button" role="radio" aria-checked={picked?.id === member.id} className="sheet-item" onClick={() => { haptic('select'); onPick(member); }}>
      <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
      {picked?.id === member.id ? <Icon.Check size={20} /> : null}
    </button>
  ));
  return (
    <>
      {org.me?.orgRole === 'main' && Array.isArray(org.admins) && org.admins.some((admin) => admin.role === 'main') ? (
        <Section title={t('mobile.me.mainTitle')} footer={t('mobile.me.mainFooter')}>
          {org.admins.filter((admin) => admin.role === 'main').map((admin) => person({ ...admin, name: t('mobile.me.mainMe', { name: admin.name }) }))}
          {candidates.length ? <NavRow title={t('mobile.me.handoffAction')} onClick={() => setHandoff(undefined)} /> : null}
        </Section>
      ) : null}
      {org.me?.canAppoint && (subs.length || appointable.length) ? (
        <Section title={t('settings.users.subAdmin')}>
          {subs.map((member) => person(member, <Busy className="btn sm" onClick={() => setSubAdmin(member)} onError={fail}>{t('mobile.me.subRevoke')}</Busy>))}
          {appointable.length ? <NavRow icon="PersonAdd" tone="t0" title={t('mobile.me.subPick')} chevron={false} onClick={() => { setAppointPick(null); setAppointing(true); }} /> : null}
        </Section>
      ) : null}
      {Array.isArray(org.members) ? (
        <Section title={t('settings.org.hiddenTitle')} footer={t('settings.org.hiddenDesc')}>
          {hiddenMembers.map((member) => person(member, member.hidden && member.canHide !== false
            ? <Busy className="btn sm" onClick={() => setHidden(member, false)} onError={fail}>{t('settings.users.showAgain')}</Busy>
            : !member.hidden ? <span className="nav-value">{t('settings.users.selfHiddenTag')}</span> : null))}
          {hideable.length ? <NavRow icon="Eye" tone="t3" title={t('mobile.me.hiddenPick')} chevron={false} onClick={() => { setHidePick(null); setHiding(true); }} /> : null}
        </Section>
      ) : null}
      {scopeShown ? (
        <Section title={t('settings.org.scopeTitle')} footer={t('settings.org.scopeDesc')}>
          {limited.map((member) => person(member, member.canScope ? <button type="button" className="btn sm" onClick={() => setScopeAsk({ member, on: false })}>{t('settings.org.scopeOpen')}</button> : null))}
          {!limited.length ? <p className="section-empty">{t('settings.org.scopeNone')}</p> : null}
          {scopeOthers.length ? <NavRow icon="Lock" tone="t3" title={t('settings.org.scopeAdd')} chevron={false} onClick={() => setScoping(true)} /> : null}
        </Section>
      ) : null}
      <Sheet open={org.me?.canAppoint && handoff !== null} title={t('mobile.me.handoffTitle')} onClose={() => setHandoff(null)}>
        {handoff ? <>
          <p className="sheet-note">{t('mobile.me.handoffAsk', { name: handoff.name })}</p>
          <div className="sheet-actions">
            <button type="button" className="btn text lg" onClick={() => { haptic('tap'); setHandoff(null); }}>{t('common.cancel')}</button>
            <Busy className="btn lg danger-solid" onClick={() => transfer(handoff)} onError={fail}>{t('mobile.me.handoffAction')}</Busy>
          </div>
        </> : candidates.map((member) => (
          // 서브 관리자·숨기기 시트(pickList)와 같은 두 줄(이름·메일). 고르면 바로 확인 단계라 radio 는 아님
          <button key={member.id} type="button" className="sheet-item" onClick={() => { haptic('select'); setHandoff(member); }}>
            <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
          </button>
        ))}
      </Sheet>
      <Sheet open={appointing} title={t('mobile.me.subPick')} onClose={() => setAppointing(false)}>
        {pickList(appointable, appointPick, setAppointPick)}
        <div className="sheet-actions one"><Busy className="btn lg primary" disabled={!appointPick} onClick={async () => { await setSubAdmin(appointPick); setAppointing(false); setAppointPick(null); }} onError={fail}>{t('settings.users.assign')}</Busy></div>
      </Sheet>
      <Sheet open={hiding} title={t('settings.users.hideFromList')} onClose={() => setHiding(false)}>
        {pickList(hideable, hidePick, setHidePick)}
        <p className="sheet-note">{t('mobile.me.hideNote')}</p>
        <div className="sheet-actions one"><Busy className="btn lg primary" disabled={!hidePick} onClick={async () => { await setHidden(hidePick, true); setHiding(false); setHidePick(null); }} onError={fail}>{t('settings.users.hide')}</Busy></div>
      </Sheet>
      <Sheet open={scoping} title={t('settings.org.scopeAdd')} onClose={() => setScoping(false)}>
        {scopeOthers.map((member) => (
          <button key={member.id} type="button" className="sheet-item" onClick={() => { setScoping(false); setScopeAsk({ member, on: true }); }}>
            <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
          </button>
        ))}
      </Sheet>
      <ConfirmSheet open={!!scopeAsk} title={scopeAsk ? (scopeAsk.on ? t('settings.org.askScopeClose', { name: scopeAsk.member.name }) : t('settings.org.askScopeOpen', { name: scopeAsk.member.name })) : ''} onClose={() => setScopeAsk(null)}
        danger={false} confirm={scopeAsk?.on ? t('settings.org.scopeMake') : t('settings.org.scopeOpen')}
        onConfirm={async () => { const a = scopeAsk; await setScope(a.member, a.on); setScopeAsk(null); }} onError={fail} />
    </>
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
  const [chipRow, chipEdges] = useFadeEdges([!!items?.length, openId]); // 칩 줄은 목록이 있을 때만 그려져 그때 다시 걸어요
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
          {item.issueState === 'failed' ? <div className="fa-issue-fail"><span className="nav-warn">{t('chat.feedback.issueFail')}{item.issueError ? ` ${item.issueError}` : ''}</span><RetryButton onClick={retryIssue} onError={fail}>{t('common.retry')}</RetryButton></div> : null}
          <pre className="fa-body">{item.body}</pre>
          {item.files.length ? <p className="fa-meta"><Icon.Clip size={14} /> {t('chat.feedback.attached', { n: item.files.length })} · {t('mobile.admin.filesOnMac')}</p> : null}
        </article>
        <Section className="seg-section" title={t('chat.feedback.status')}>
          <div className="text-size-pick">
            <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('chat.feedback.status')} style={{ gridTemplateColumns: `repeat(${FEEDBACK_STATUSES.length}, minmax(0, 1fr))` }}>
              {FEEDBACK_STATUSES.map((s) => <button key={s.value} type="button" role="radio" aria-checked={item.status === s.value} className={item.status === s.value ? 'on' : ''} onClick={() => setStatus(s.value).catch(fail)}><span>{s.label}</span></button>)}
            </SlideGroup>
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
      {problem && !items ? <ErrorState text={problem} onRetry={load} /> : null}
      {!items && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {items && !items.length ? <Section><p className="section-empty">{t('chat.feedback.none')}</p></Section> : null}
      {items?.length ? (
        // 상태 칩은 채널 목록·모아보기와 같은 칩(고른 칩이 미끄러져 옮겨 감)
        <SlideGroup ref={chipRow} className={`chat-chips fa-chips${chipEdges}`} role="group" aria-label={t('chat.feedback.status')}>
          <button type="button" className={`chat-chip${newOnly ? '' : ' on'}`} aria-pressed={!newOnly} onClick={() => setNewOnly(false)}><span className="chat-chip-name">{t('report.history.allStates')}</span></button>
          <button type="button" className={`chat-chip${newOnly ? ' on' : ''}`} aria-pressed={newOnly} onClick={() => { haptic('select'); setNewOnly(true); }}><span className="chat-chip-name">{t('settings.feedback.newOnly')}</span></button>
        </SlideGroup>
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

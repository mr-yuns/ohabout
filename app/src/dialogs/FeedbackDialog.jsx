import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Field, Icon, Modal, Seg } from '../ui.jsx';
import { AttachChips, DropHint, useAttach } from '../components/Attach.jsx';
import { feedbackFiles } from '../lib/fileSource.js';
import { sentenceLines } from '../lib/lines.js';
import {
  FEEDBACK_BODY_MAX, FEEDBACK_FILES_MAX, FEEDBACK_KINDS, FEEDBACK_TITLE_MAX,
  bodyPlaceholder, bodyWithDiagnostics, diagnosticsBlock, envNote, feedbackProblem,
} from '../lib/feedback.js';
import { useT } from '../lib/i18n.jsx';
import { showError } from '../lib/modal.js';
import { askTogether } from '../../core/placeAsk.mjs';

// 왼쪽 아래 계정 메뉴 › 개선 요청 보내기. 보낸 내용은 방 대화와 달리 잠기지 않고 서버 관리자가 읽습니다.
export default function FeedbackDialog({ onClose, onToast }) {
  const { t } = useT();
  const [kind, setKind] = useState('request');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(''); // 보내는 동안의 진행 안내(비어 있으면 보내는 중이 아님)
  const [env, setEnv] = useState(null);
  // 최근 로그 붙이기(기본 꺼짐): 켜면 붙일 내용(가린 뒤의 기록과 앱·AI 판)을 아래에 그대로 보여 주고, 보낼 때 내용 뒤에 붙입니다.
  const [withLog, setWithLog] = useState(false);
  const [logText, setLogText] = useState('');
  const source = useMemo(() => feedbackFiles(window.room.feedbackSaveDraft), []);
  const attach = useAttach(source);
  // 내용은 이미 보냈는데 파일을 올리다 멈춘 경우: 다시 누르면 요청을 새로 만들지 않고 남은 파일만 올립니다.
  const sent = useRef({ id: null, done: new Set() });
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { window.room.feedbackEnv().then(setEnv).catch(() => {}); }, []);
  useEffect(() => {
    if (!withLog) return;
    window.room.feedbackLog?.(4000).then((t) => setLogText(t || '')).catch(() => setLogText(''));
  }, [withLog]);

  const locked = !!sending || !!sent.current.id; // 보내기 시작한 뒤에는 종류·제목·내용을 바꾸지 않습니다.
  const problem = feedbackProblem({ kind, title, body });
  const diag = withLog ? diagnosticsBlock(env, logText, FEEDBACK_BODY_MAX - body.trimEnd().length - 1) : '';
  const busy = !!sending || attach.uploading > 0;

  function changeKind(next) {
    setKind(next);
    setError('');
  }

  async function submit() {
    if (busy || problem) return;
    setError('');
    try {
      if (!sent.current.id) {
        setSending(t('chat.feedback.sendingBody'));
        const r = await window.room.api('POST', '/api/feedback', { kind, title: title.trim(), body: bodyWithDiagnostics(body, diag), appVersion: env?.appVersion || '', os: env?.os || '' });
        sent.current.id = r.id;
      }
      const todo = attach.files.filter((f) => !sent.current.done.has(f.id));
      const no = await askTogether([...todo.entries()], async ([i, f]) => {
        if (alive.current) setSending(t('chat.feedback.uploading', { i: i + 1, n: todo.length }));
        await window.room.feedbackUpload(sent.current.id, await source.payload(f));
        sent.current.done.add(f.id);
      }, (ids) => window.room.askPlaces(ids, false)); // 찍은 위치가 남은 것은 모아서 한 번에 묻고, 보내지 않겠다고 한 것만 빼요
      for (const [, f] of no) sent.current.done.add(f.id);
      // 다 보냈다고 알립니다(서버가 이때 GitHub 이슈를 올림). 알리지 못해도 서버가 알아서 올리므로 보냈다는 결과는 그대로입니다.
      await window.room.api('POST', `/api/feedback/${sent.current.id}/submit`).catch(() => {});
      attach.reset();
      onToast?.(t('chat.feedback.sent'));
      onClose();
    } catch (e) {
      if (alive.current) setError(sent.current.id ? `${e.message}\n${t('chat.feedback.alreadySent')}` : e.message);
    } finally {
      if (alive.current) setSending('');
    }
  }

  return (
    <Modal lockOutside lockEscape={!!(title.trim() || body.trim() || logText.trim() || attach.files.length || attach.uploading)} size="lg" title={t('chat.feedback.dlgTitle')} onClose={busy ? undefined : onClose}
      foot={(cancel) => (
        <>
          {sending && <span className="fb-progress" role="status">{sending}</span>}
          <button className="btn text" disabled={!!sending} onClick={cancel}>{t('common.cancel')}</button>
          <BusyButton className="btn primary" busy={!!sending} busyText={t('chat.feedback.sending')} disabled={!!problem || attach.uploading > 0} why={problem} onClick={submit}>{t('composer.send')}</BusyButton>
        </>
      )}>
      <div className="fb-form" {...attach.dragProps}>
        <DropHint attach={attach} />
        <Field label={t('chat.feedback.kind')}>
          <Seg value={kind} onChange={changeKind} options={FEEDBACK_KINDS.map((k) => ({ ...k, disabled: locked }))} />
        </Field>
        <Field label={t('chat.feedback.subject')} htmlFor="fb-title">
          <input id="fb-title" className="input" autoFocus data-autofocus value={title} maxLength={FEEDBACK_TITLE_MAX} disabled={locked} onChange={(e) => { setTitle(e.target.value); setError(''); }} />
        </Field>
        <Field label={t('chat.feedback.body')} htmlFor="fb-body">
          <textarea id="fb-body" className="input area fb-area" value={body} placeholder={bodyPlaceholder(kind)} maxLength={FEEDBACK_BODY_MAX} disabled={locked} onChange={(e) => { setBody(e.target.value); setError(''); }} onPaste={attach.onPaste} />
        </Field>
        <Field label={t('chat.feedback.attach')} optional>
          <div className="fb-attach">
            <button type="button" className="btn sm" disabled={locked || attach.uploading > 0 || attach.files.length >= FEEDBACK_FILES_MAX} onClick={() => attach.pick()}><Icon.Clip size={14} />{t('composer.menuAttach')}</button>
            <span className="hint">{t('chat.feedback.limit')}</span>
            <AttachChips attach={attach} onToast={onToast} />
          </div>
        </Field>
        <div className="fb-log">
          <label className="confirm-check"><input type="checkbox" checked={withLog} disabled={locked} onChange={(e) => setWithLog(e.target.checked)} />{t('chat.feedback.withLog')}</label>
          {withLog && <pre className="fb-log-preview" aria-label={t('chat.feedback.logAria')}>{diag || t('chat.feedback.logTooLong')}</pre>}
        </div>
        {(error || attach.error) && <div ref={showError} className="error-text" role="alert">{sentenceLines(error || attach.error)}</div>}
        <div className="fb-notes">
          {/* 한 줄: 누가 보는지 + 함께 보내는 앱·OS 정보 */}
          <p><Icon.Info size={14} />{[t('chat.feedback.adminSees'), envNote(env)].filter(Boolean).join(' ')}</p>
        </div>
      </div>
    </Modal>
  );
}

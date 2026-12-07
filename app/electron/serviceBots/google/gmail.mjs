// Gmail REST(서비스 봇 설계안 4.3 Google·4.4, 9절 PR 12). 토큰은 req(접근 토큰을 붙여 부르는 함수, service.mjs)가 다뤄요. 에이전트는 이 파일을 거치지 않아요.
//   gmailApi(req)   profile·history.list(historyId 부터)·messages.list(검색 문법)·messages.get·labels.list·drafts.create(답장 초안)·drafts.send(주인 승인 뒤에만)
//   parseMessage    Gmail 메시지(format=full) → 보낸 사람·제목·본문(평문: text/plain, 없으면 HTML 을 지운 글)·첨부(이름·크기만)·답장 머리(Message-ID·References)
//   replyRaw        답장 초안 RFC 2822(같은 스레드: In-Reply-To·References, 제목 Re:, UTF-8 base64)
// history.list 가 404 면 historyId 가 너무 오래돼 Gmail 이 지운 것이라 code history_gone 으로 알려요(poller 가 다시 맞춰요).
import { mailPlain } from '../../../core/hookPresets/google.mjs';
import { t } from '../../../core/i18n/index.mjs';
import { localError } from '../../localError.mjs';

const enc = encodeURIComponent;

export function gmailApi(req, base) {
  const u = (path, q = {}) => {
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) {
      if (Array.isArray(v)) for (const x of v) s.append(k, x);
      else if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
    }
    const qs = s.toString();
    return `${base}/users/me${path}${qs ? `?${qs}` : ''}`;
  };
  return {
    profile: () => req('GET', u('/profile')),
    /** historyId 부터 새로 들어온 메일 번호. → { ids: [{ id, threadId }], historyId } (404 → code history_gone) */
    async history(startHistoryId, { maxPages = 5 } = {}) {
      const ids = new Map();
      let pageToken = '';
      let last = String(startHistoryId);
      for (let i = 0; i < maxPages; i++) {
        let r;
        try {
          r = await req('GET', u('/history', { startHistoryId, historyTypes: 'messageAdded', maxResults: 100, pageToken }));
        } catch (e) {
          if (e?.status === 404) throw Object.assign(localError(t('main.gmail.gmailHistoryNumberToo')), { code: 'history_gone', status: 404 });
          throw e;
        }
        for (const h of r.history || []) for (const a of h.messagesAdded || []) if (a?.message?.id) ids.set(a.message.id, { id: a.message.id, threadId: a.message.threadId || '', labelIds: a.message.labelIds || [] });
        if (r.historyId) last = String(r.historyId);
        if (!r.nextPageToken) break;
        pageToken = r.nextPageToken;
      }
      return { ids: [...ids.values()], historyId: last };
    },
    /** 검색 문법으로 메일 번호(최근 것부터) */
    async list(q, { max = 100 } = {}) {
      const r = await req('GET', u('/messages', { q, maxResults: Math.min(max, 500) }));
      return (r.messages || []).map((m) => ({ id: m.id, threadId: m.threadId }));
    },
    get: (id, format = 'full') => req('GET', u(`/messages/${enc(id)}`, { format })),
    labels: async () => ((await req('GET', u('/labels'))).labels || []).map((l) => ({ id: l.id, name: l.name, type: l.type })),
    /** 답장 초안 만들기(보내지 않음). → { id(초안 번호), messageId } */
    async draftReply({ threadId, raw }) {
      const r = await req('POST', u('/drafts'), { message: { threadId, raw } });
      return { id: r.id, messageId: r.message?.id || '' };
    },
    /** 초안 보내기: 주인이 [허용]을 누른 뒤에만 runner 가 불러요(결정 19·20) */
    sendDraft: (draftId) => req('POST', u('/drafts/send'), { id: draftId }),
  };
}

const b64 = (s) => Buffer.from(String(s || ''), 'base64url').toString('utf8');
const header = (msg, name) => (msg?.payload?.headers || []).find((h) => String(h.name).toLowerCase() === name.toLowerCase())?.value || '';
/** 보낸 사람 메일 주소만(Kim <kim@x.com> → kim@x.com) */
export const addressOf = (v) => (/<([^<>\s@]+@[^<>\s]+)>/.exec(String(v || ''))?.[1] || /[^\s<>"]+@[^\s<>"]+/.exec(String(v || ''))?.[0] || '').toLowerCase();
export const nameOf = (v) => String(v || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim() || addressOf(v);

function walk(part, out) {
  if (!part) return;
  const type = String(part.mimeType || '').toLowerCase();
  const name = part.filename || '';
  if (name || (part.body?.attachmentId && !type.startsWith('text/'))) { out.attachments.push({ name: name || '(이름 없음)', size: Number(part.body?.size) || 0, type }); return; } // hangul-ok: fallback name in summary data
  if (type === 'text/plain' && part.body?.data && !out.plain) out.plain = b64(part.body.data);
  else if (type === 'text/html' && part.body?.data && !out.html) out.html = b64(part.body.data);
  for (const p of part.parts || []) walk(p, out);
}
/** Gmail 메시지(format=full) → 자료 */
export function parseMessage(msg) {
  const out = { plain: '', html: '', attachments: [] };
  walk(msg?.payload, out);
  const body = out.plain ? out.plain.replace(/\r\n?/g, '\n').replace(/[​-‏‪-‮⁠-⁤﻿]/g, '').trim() : mailPlain(out.html);
  return {
    id: msg?.id || '', threadId: msg?.threadId || '', labelIds: msg?.labelIds || [], internalDate: Number(msg?.internalDate) || 0,
    from: header(msg, 'From'), to: header(msg, 'To'), cc: header(msg, 'Cc'), replyTo: header(msg, 'Reply-To'), subject: header(msg, 'Subject'), date: header(msg, 'Date'),
    messageId: header(msg, 'Message-ID') || header(msg, 'Message-Id'), references: header(msg, 'References'), body, attachments: out.attachments,
  };
}

const mimeWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
/**
 * 답장 초안 원문(RFC 2822, base64url). 받는 사람은 원래 메일의 Reply-To 또는 From, 제목은 Re: 를 붙여요.
 * m: parseMessage 값, body: 답 글(평문), from: 내 메일
 */
export function replyRaw(m, body, { from = '' } = {}) {
  const to = oneLine(m.replyTo || m.from);
  const subject = /^re:/i.test(oneLine(m.subject)) ? oneLine(m.subject) : `Re: ${oneLine(m.subject) || ''}`.trim();
  const refs = [oneLine(m.references), oneLine(m.messageId)].filter(Boolean).join(' ').trim();
  const lines = [
    ...(from ? [`From: ${oneLine(from)}`] : []), `To: ${to}`, `Subject: ${mimeWord(subject)}`,
    ...(m.messageId ? [`In-Reply-To: ${oneLine(m.messageId)}`] : []), ...(refs ? [`References: ${refs}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(String(body || '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

// 계정 메일(가입 인증번호·비밀번호 재설정 인증번호·재설정 완료)의 HTML 본문이에요.
// 메일 앱(Gmail·Outlook 등)은 흐림 효과와 바깥 CSS 를 못 쓰므로 600폭 표 + inline style + 시스템 글꼴만 써요. 바탕은 밝고,
// 어두운 모드를 켠 메일 앱에서는 <style> 의 prefers-color-scheme 로 시안의 어두운 색을 써요(못 읽는 앱이어도 밝은 색 그대로 읽혀요).
// 문구는 사전(mail.html*)에서 오고, 넣는 값(메일 주소·번호·때)은 전부 HTML 이스케이프해요.
import { OHABOUT_SITE_ORIGIN } from './ohabout-site/site-origin.mjs';

export const MAIL_LOGO_URL = `${OHABOUT_SITE_ORIGIN}/ohabout-assets/mail-logo.png`;

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const FONT = "-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
// 시안(MailSignup·MailReset renderVals)의 색. 밝은 쪽은 inline, 어두운 쪽은 <style> 안 클래스로 덮어써요.
const L = { outer: '#E7EBF2', card: '#FFFFFF', ink: '#15181E', sub: '#464B55', muted: '#5D626B', line: '#E8E8EA', link: '#1D50B5', bandA: '#AFC3F7', bandB: '#D6CBF5', bandSolid: '#C3C7F6', codeBg: '#E5ECFA', codeLine: '#AFC3F7', okBg: '#E3F4E9', okInk: '#13693A', warnBg: '#FCEBD7', warnInk: '#8A4B08', cta: '#2563D9' };
const D = { outer: '#0B0D12', card: '#14171D', ink: '#EEF0F3', sub: '#B7BCC5', muted: '#9399A3', line: '#2C2E34', link: '#93B6F8', bandA: '#1D2D5E', bandB: '#2E2556', bandSolid: '#25295A', codeBg: '#1F2D47', codeLine: '#2A3F6B', okBg: '#19362B', okInk: '#7FD39C', warnBg: '#37302C', warnInk: '#F0B27A' };

const dark = `<style>:root{color-scheme:light dark;supported-color-schemes:light dark}@media (prefers-color-scheme:dark){
.m-outer{background-color:${D.outer}!important}.m-card{background-color:${D.card}!important;border-color:${D.line}!important}
.m-band{background-color:${D.bandSolid}!important;background-image:linear-gradient(135deg,${D.bandA},${D.bandB})!important}
.m-ink{color:${D.ink}!important}.m-sub{color:${D.sub}!important}.m-muted{color:${D.muted}!important}.m-link{color:${D.link}!important}
.m-line{background-color:${D.line}!important}.m-rule{border-color:${D.line}!important}.m-code{background-color:${D.codeBg}!important;border-color:${D.codeLine}!important}
.m-ok{background-color:${D.okBg}!important;color:${D.okInk}!important}.m-warn{background-color:${D.warnBg}!important}.m-warn-ink{color:${D.warnInk}!important}}</style>`;

const td = (style, inner, attrs = '') => `<tr><td ${attrs} style="${style}">${inner}</td></tr>`;

// 메일 한 통의 바깥 틀: 숨긴 preheader, 단색 대체가 있는 그라데이션 머리띠(로고 + Oh! About), 안쪽 줄들, 바닥글.
// siteUrl: 메일을 보낸 서버의 공개 주소(모르면 바닥글에 주소를 넣지 않아요)
function frame({ lang, title, preheader, rows, why, supportEmail, siteUrl }) {
  const address = escapeHtml(supportEmail);
  const contact = address ? ` · <a class="m-link" href="mailto:${address}" style="color:${L.link};text-decoration:none">${address}</a>` : '';
  const site = siteUrl ? ` · <a class="m-link" href="${escapeHtml(siteUrl)}" style="color:${L.link};text-decoration:none">${escapeHtml(new URL(siteUrl).host)}</a>` : '';
  const footer = `${why ? `${escapeHtml(why)}<br>` : ''}<b class="m-sub" style="color:${L.sub};font-weight:650">Oh! About</b>${contact}${site}`;
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
${dark}
</head>
<body class="m-outer" style="margin:0;padding:0;background-color:${L.outer};font-family:${FONT};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px">${escapeHtml(preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="m-outer" bgcolor="${L.outer}" style="width:100%;background-color:${L.outer}"><tr><td align="center" style="padding:0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="m-outer" bgcolor="${L.outer}" style="width:100%;max-width:600px;table-layout:fixed;background-color:${L.outer}"><tr><td style="padding:28px 6.667% 36px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="m-card" bgcolor="${L.card}" style="width:100%;max-width:520px;table-layout:fixed;word-break:keep-all;overflow-wrap:anywhere;word-wrap:break-word;background-color:${L.card};border:1px solid ${L.line};border-radius:16px;overflow:hidden;font-family:${FONT}">
${td(`background-color:${L.bandSolid};background-image:linear-gradient(135deg,${L.bandA},${L.bandB});padding:20px 6.9%`, `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="vertical-align:middle;padding-right:10px"><img src="${MAIL_LOGO_URL}" width="32" height="32" alt="Oh! About" style="display:block;width:32px;height:32px;border:0;border-radius:8px"></td><td class="m-ink" style="vertical-align:middle;font-size:17px;font-weight:700;letter-spacing:-.02em;color:${L.ink}">Oh! About</td></tr></table>`, `class="m-band" bgcolor="${L.bandSolid}"`)}
${rows}
${td('padding:28px 6.9% 0', `<div class="m-line" style="height:1px;line-height:1px;font-size:1px;background-color:${L.line}">&nbsp;</div>`)}
${td(`padding:18px 6.9% 30px;font-size:12.5px;line-height:1.7;color:${L.muted}`, footer, 'class="m-muted"')}
</table>
</td></tr></table>
</td></tr></table>
</body>
</html>`;
}

const heading = (text) => td(`padding:28px 6.9% 0;font-size:24px;font-weight:700;letter-spacing:-.02em;line-height:1.3;color:${L.ink}`, escapeHtml(text), 'class="m-ink"');
const lead = (text) => td(`padding:10px 6.9% 0;font-size:15px;line-height:1.6;color:${L.sub}`, escapeHtml(text), 'class="m-sub"');
const para = (text, top) => td(`padding:${top}px 6.9% 0;font-size:14px;line-height:1.65;color:${L.sub}`, escapeHtml(text), 'class="m-sub"');

// 큰 고정폭 번호. 앞뒤 묶음은 padding 으로 띄우고 글자 사이에 공백을 넣지 않아, 끌어 복사하면 붙은 숫자 그대로예요.
function codeBox(code, label, expires) {
  const text = String(code);
  const mid = Math.ceil(text.length / 2);
  const size = text.length > 6 ? 32 : 40; // 너비 320 에서도 상자 안에 여백이 남는 크기
  const number = `<span aria-label="${escapeHtml(`${label} ${text.split('').join(' ')}`)}" style="font:700 ${size}px/1 ${MONO};letter-spacing:.12em;white-space:nowrap;color:${L.ink}"><span class="m-ink" style="padding-right:.5em;color:${L.ink}">${escapeHtml(text.slice(0, mid))}</span><span class="m-ink" style="color:${L.ink}">${escapeHtml(text.slice(mid))}</span></span>`;
  return td('padding:22px 6.9% 0', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="m-code" bgcolor="${L.codeBg}" style="width:100%;background-color:${L.codeBg};border:1px solid ${L.codeLine};border-radius:12px">
<tr><td align="center" style="padding:26px 0 8px;text-align:center">${number}</td></tr>
<tr><td class="m-muted" align="center" style="padding:6px 0 22px;text-align:center;font-size:13px;color:${L.muted}">${escapeHtml(expires)}</td></tr></table>`);
}

// 번호를 보내는 두 메일(가입·재설정 인증번호)의 공통 모양
function codeMail({ lang, t, code, email, kind, supportEmail, siteUrl, note = '' }) {
  const rows = [
    heading(t(`html${kind}Title`)), lead(t(`html${kind}Lead`)),
    codeBox(code, t('htmlCodeLabel'), t('htmlExpires')),
    para(note || t('htmlIgnore'), 22), para(t('htmlPhish'), 10),
  ].join('\n');
  return frame({ lang, supportEmail, siteUrl, title: t(`html${kind}Title`), preheader: t(`html${kind}Pre`, { code }), rows, why: email ? t(`html${kind}Why`, { email }) : '' });
}

// 계정에 일어난 일을 알리는 메일(재설정 완료 Done · 관리자가 임시 비밀번호를 만듦 Temp · 앱 안에서 비밀번호를 바꿈 Changed): 표시, 안내, 요청하지 않았을 때의 주의 상자, 언제·계정 표, 고객 지원 단추
function noticeMail({ lang, t, email, when, supportEmail, siteUrl, kind, warn = false, canReset = false }) {
  const cell = (label, value) => `<tr><td class="m-muted m-rule" style="padding:11px 0;color:${L.muted};width:64px;border-bottom:1px solid ${L.line}">${escapeHtml(label)}</td><td class="m-ink m-rule" style="padding:11px 0;font-weight:600;color:${L.ink};border-bottom:1px solid ${L.line}">${escapeHtml(value)}</td></tr>`;
  const subject = encodeURIComponent(t(`html${kind}CtaSubject`));
  const badge = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td class="${warn ? 'm-warn m-warn-ink' : 'm-ok'}" bgcolor="${warn ? L.warnBg : L.okBg}" width="40" height="40" align="center" style="width:40px;height:40px;border-radius:20px;background-color:${warn ? L.warnBg : L.okBg};text-align:center;vertical-align:middle;font-size:22px;line-height:40px;font-weight:700;color:${warn ? L.warnInk : L.okInk}">${warn ? '!' : '&#10003;'}</td></tr></table>`;
  const rows = [
    td('padding:24px 6.9% 0', badge),
    td(`padding:14px 6.9% 0;font-size:24px;font-weight:700;letter-spacing:-.02em;line-height:1.3;color:${L.ink}`, escapeHtml(t(`html${kind}Title`)), 'class="m-ink"'),
    lead(t(`html${kind}Lead`)),
    td('padding:20px 6.9% 0', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="m-warn" bgcolor="${L.warnBg}" style="width:100%;background-color:${L.warnBg};border-radius:12px"><tr><td class="m-warn-ink" style="padding:16px 18px;font-size:14px;line-height:1.6;color:${L.warnInk}">${escapeHtml(t(`html${kind}NotMe`, { canReset, support: supportEmail }))}</td></tr></table>`),
    td('padding:18px 6.9% 0;font-size:13.5px', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="m-rule" style="width:100%;border-top:1px solid ${L.line}">${cell(t('htmlDoneWhen'), when)}${cell(t('htmlDoneAccount'), email)}</table>`),
    supportEmail ? td('padding:18px 6.9% 0', `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${L.cta}" style="background-color:${L.cta};border-radius:10px"><a href="mailto:${escapeHtml(supportEmail)}?subject=${subject}" style="display:inline-block;padding:11px 18px;font-size:14px;font-weight:650;color:#FFFFFF;text-decoration:none">${escapeHtml(t('htmlDoneCta'))}</a></td></tr></table>`) : '',
  ].join('\n');
  return frame({ lang, supportEmail, siteUrl, title: t(`html${kind}Title`), preheader: t(`html${kind}Pre`), rows, why: '' });
}

// 메일에 적는 때(한국 시각 KST). ICU 마다 글이 달라지지 않게 요일·달·오전오후 이름은 사전(mail.html*)에서 가져와요.
export function mailWhen(t, at = Date.now()) {
  const d = new Date(new Date(at).getTime() + 9 * 3600e3); // UTC 필드를 한국 시각으로 읽어요
  const h = d.getUTCHours();
  return t('htmlDoneWhenValue', {
    month: t('htmlMonths').split(',')[d.getUTCMonth()], date: d.getUTCDate(), weekday: t('htmlWeekdays').split(',')[d.getUTCDay()],
    meridiem: t(h < 12 ? 'htmlAm' : 'htmlPm'), time: `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
  });
}

// kind: 'signup' | 'recovery' | 'resetDone' | 'tempMade' | 'changed'. canReset: 이 서버에서 이메일로 비밀번호를 다시 정할 수 있는지(changed). until: 쓰던 기기에서 거절해 이때까지는 이 번호로 새로 정할 수 없음(재설정 번호 메일에 함께 적음).
// t(key, params) 는 사전 문구 함수, locale 은 메일의 lang 속성에 써요.
export function renderMailHtml(kind, { locale = 'ko', t, code = '', email = '', supportEmail = '', siteUrl = '', now = Date.now(), until = '', canReset = false } = {}) {
  const lang = locale === 'ko' ? 'ko' : 'en';
  if (kind === 'signup') return codeMail({ lang, t, code, email, supportEmail, siteUrl, kind: 'Signup' });
  if (kind === 'recovery') return codeMail({ lang, t, code, email, supportEmail, siteUrl, kind: 'Recovery', note: until ? t('recoveryRejected', { until }) : '' });
  if (kind === 'resetDone') return noticeMail({ lang, t, email, supportEmail, siteUrl, when: mailWhen(t, now), kind: 'Done' });
  if (kind === 'tempMade') return noticeMail({ lang, t, email, supportEmail, siteUrl, when: mailWhen(t, now), kind: 'Temp', warn: true });
  if (kind === 'changed') return noticeMail({ lang, t, email, supportEmail, siteUrl, when: mailWhen(t, now), kind: 'Changed', canReset });
  throw new Error(`unknown mail kind: ${kind}`);
}

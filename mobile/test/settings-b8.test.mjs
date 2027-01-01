// B8(폰 설정·계정): 묶음 6개와 흑백 아이콘, 줄 전체 누르기, 머리 [저장], 한 줄 설명
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const me = read('ui/Me.jsx');

test('봇: 별칭은 줄 하나 → 고치는 화면(머리 [저장], 바뀐 것이 없으면 흐리게), "바꾼 것이 없어요" 글은 없음', () => {
  const bot = me.slice(me.indexOf('export function BotPage('), me.indexOf('export function BotAliasPage('));
  assert.match(bot, /<NavRow icon="Edit" tone="mono" title=\{t\('settings\.bot\.cAlias'\)\} value=\{bot \? \(bot\.alias \|\| defaultName\) : ''\}[^>]*onClick=\{\(\) => onAlias\?\.\(\)\}/);
  assert.doesNotMatch(bot, /<input|saveAlias|nothingChanged/);
  const alias = me.slice(me.indexOf('export function BotAliasPage('), me.indexOf('const THEME_MODES'));
  assert.match(alias, /right=\{<Busy className="bar-save" disabled=\{same\} onClick=\{save\}>\{t\('common\.save'\)\}<\/Busy>\}/);
  assert.match(alias, /room\.api\('PUT', '\/api\/me\/bot', \{ alias: next \}\)/);
  const routes = read('ui/routes.jsx');
  assert.match(routes, /'settings\.botAlias': \(p, c\) => <BotAliasPage /);
  assert.match(routes, /onAlias=\{\(\) => c\.go\('settings\.botAlias'\)\} active=\{p\.active\}/);
  assert.equal(ko('mobile.me.nothingChanged'), 'mobile.me.nothingChanged', '키를 지웠어요');
});

test('Mac 연결: 내 Mac 상태 줄 + "Mac 연결 방법 ›", 단계·설치 안내는 그 안 화면', () => {
  const mac = read('ui/SetupMac.jsx');
  const page = mac.slice(mac.indexOf('function MacList('), mac.indexOf('export function MacHowPage('));
  assert.doesNotMatch(page, /mac-steps|mobile\.mac\.lead|mac-can/);
  assert.match(page, /<NavRow icon="Question" tone="mono" title=\{t\('mobile\.mac\.howTitle'\)\} onClick=\{onHow\} \/>/);
  const how = mac.slice(mac.indexOf('export function MacHowPage('));
  assert.match(how, /className="mac-steps"/);
  assert.match(how, /mobile\.mac\.install/);
  assert.equal(ko('mobile.mac.howTitle'), 'Mac 연결 방법');
  assert.match(read('ui/routes.jsx'), /'settings\.mac\.how': \(p, c\) => <MacHowPage user=\{c\.user\} onBack=\{c\.back\} \/>/);
});

test('앱 정보: 버전 · 고객 지원 · 개인정보처리방침 · 이용약관 줄만', () => {
  const about = me.slice(me.indexOf('export function AboutPage('));
  assert.match(about, /title=\{t\('settings\.about\.version'\)\} value=\{pkg\.version\}/);
  assert.match(me, /const SERVICE_PAGES = \[\['\/support', 'auth\.page\.support', 'Question'\], \['\/privacy', 'auth\.page\.privacy', 'Shield'\], \['\/terms', 'auth\.page\.terms', 'Doc'\]\];/);
  assert.doesNotMatch(me, /SUPPORT_EMAIL|aboutGuard|mailto:/);
});

test('화면: 미리보기 하나, 칸마다 설명 줄 없음 · 폰 알림을 쓸 수 없으면 위 한 줄만', () => {
  const display = me.slice(me.indexOf('export function DisplayPage('), me.indexOf('export function LanguagePage('));
  assert.doesNotMatch(display, /footer=/);
  assert.equal((display.match(/className="look-preview"/g) || []).length, 1);
});

test('계정: 얼굴을 누르면 사진·색 시트, 저장은 머리 오른쪽, 나 숨기기 설명은 한 줄', () => {
  const account = me.slice(me.indexOf('export function AccountPage('), me.indexOf('const PHONE_HANDOFF_PLACE'));
  assert.match(account, /className="profile-pic" onClick=\{\(\) => \{ haptic\('tap'\); setLook\(true\); \}\}/);
  assert.match(account, /<Sheet open=\{look\} onClose=\{\(\) => setLook\(false\)\} title=\{t\(hidden \? 'account\.profile\.avatarColor' : 'account\.profile\.photoAndColor'\)\}>/);
  assert.match(account, /<AvatarColors value=/);
  assert.match(account, /right=\{<Busy className="bar-save" disabled=\{!changed\} onClick=\{save\}/);
  assert.doesNotMatch(account, /profile-pic-btns|account-actions|nothingChanged/);
  // 나 숨기기 설명은 한 줄(Mac 과 같은 글)
  assert.match(account, /hint=\{t\('settings\.selfHide\.desc'\)\}/);
  assert.doesNotMatch(ko('settings.selfHide.desc'), /\. /);
});

test('차단한 사용자: 줄을 누르거나 밀면 확인 시트(줄마다 [차단 해제] 상자 없음) · 내 신고: 거르기 아이콘, 카드 전체, 저절로 더 읽기', () => {
  const rb = read('ui/ReportsBlocks.jsx');
  assert.match(rb, /<SwipeRow key=\{person\.userId\}[^>]*trail=\{\[UNBLOCK_ACT\]\} onAct=\{\(\) => setAsking\(person\)\}>/);
  assert.match(rb, /<button type="button" className="block-row" onClick=\{\(\) => \{ haptic\('tap'\); setAsking\(person\); \}\}/);
  assert.match(rb, /className="block-act"[^>]*>\{t\('misc.block.unblock'\)\}/, '밀지 않아도 푸는 길이 보임');
  assert.doesNotMatch(rb.slice(rb.indexOf('export function ReportsList(')), /className="btn sm"/, '목록의 줄에는 상자 단추가 없음(신고 시트의 [사용 중지]는 따로)');
  assert.match(rb, /<IconButton icon="Filter" label=\{t\('report\.history\.filter'\)\}/);
  assert.doesNotMatch(rb, /rep-chip|rep-open|report\.history\.more/);
  assert.match(rb, /new IntersectionObserver\(/);
});

test('로그인한 기기: 다른 기기 줄은 줄 전체를 누르면 동작 시트(⋯ 없음)', () => {
  const dev = me.slice(me.indexOf('export function DevicesPage('), me.indexOf('export function RulesPage('));
  assert.match(dev, /className="note-row device-row tap" aria-haspopup="dialog"[^>]*\n?\s*onClick=\{\(\) => \{ haptic\('tap'\); setActs\(d\); \}\}/);
  assert.doesNotMatch(dev, /device-more|Icon\.More/);
});

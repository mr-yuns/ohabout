// #89 내 AI 사용량 경고: 경고를 시작하는 구간(설정)과 안내 한 줄
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { usageNotice, usageWarnAt, usageWarned, USAGE_WARN_DEFAULT } from '../electron/usage.mjs';
import { cleanPrefs, loweredSecurity } from '../electron/ipcGuard.mjs';

const limits = [{ label: '5시간', used: 34 }, { label: '주간', used: 91 }];

test('#89 경고 구간: 기본 80%, 설정 값은 50~99 사이 정수로 맞춤', () => {
  assert.equal(USAGE_WARN_DEFAULT, 80);
  assert.equal(usageWarnAt(undefined), 80);
  assert.equal(usageWarnAt('x'), 80);
  assert.equal(usageWarnAt(90), 90);
  assert.equal(usageWarnAt(10), 50);
  assert.equal(usageWarnAt(100), 99);
  assert.equal(usageWarned({ used: 80 }, undefined), true);
  assert.equal(usageWarned({ used: 79 }, undefined), false);
  assert.equal(usageWarned({ used: 91 }, 95), false);
});

test('#89 경고 구간에 든 한도가 있으면 안내 한 줄(가장 많이 쓴 것 하나), 없으면 빈 글', () => {
  assert.equal(usageNotice(limits, 80), '주간 한도를 91% 썼어요.');
  assert.equal(usageNotice(limits, 95), '');
  assert.equal(usageNotice([{ label: '5시간', used: 100 }, { label: '주간', used: 91 }], 80), '5시간 한도를 다 썼어요.');
  assert.equal(usageNotice([], 80), '');
  assert.equal(usageNotice(null, 80), '');
  assert.ok(!/\n/.test(usageNotice(limits, 80)) && (usageNotice(limits, 80).match(/[.!?]/g) || []).length === 1); // 한 문장
});

test('#89 설정 저장: usageWarnAt 은 숫자만 받고 범위로 맞추며, 보호를 낮추는 변경이 아님', () => {
  assert.deepEqual(cleanPrefs({ usageWarnAt: 90 }), { usageWarnAt: 90 });
  assert.deepEqual(cleanPrefs({ usageWarnAt: 5 }), { usageWarnAt: 50 });
  assert.deepEqual(cleanPrefs({ usageWarnAt: '90' }), {});
  assert.deepEqual(cleanPrefs({ usageWarnAt: NaN }), {});
  assert.deepEqual(loweredSecurity({ usageWarnAt: 80 }, cleanPrefs({ usageWarnAt: 99 })), []);
});

test('#89 화면: 새로고침 아이콘에 이름이 있고(IconButton 이 aria-label·툴팁으로 씀), 설정 창에서 구간을 정할 수 있음', () => {
  const panel = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8'); // 모델·사용 한도 줄(채널과 홈이 함께 씀)
  const ui = readFileSync(new URL('../src/ui.jsx', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  // 사용량 줄의 ↻ 단추는 없앴어요(U-041): 작업 대화는 당기기·⌘R. 링의 사용량 창은 글 항목 대신 머리의 ↻ 아이콘(UsageHead, 2026-12-15 소유자 피드백)
  assert.doesNotMatch(panel, />사용량 새로고침<\/MenuItem>/);
  assert.match(panel, /<UsageHead title=[^\n]*busy=\{loading\} onRefresh=\{onRefresh\} \/>/);
  const limits = readFileSync(new URL('../src/components/AgentLimits.jsx', import.meta.url), 'utf8');
  assert.match(limits, /<IconButton className="usage-refresh" label="사용량 새로고침" [^\n]*spinIcon busy=\{busy\} onClick=\{onRefresh\}><Icon\.Refresh size=\{14\} \/><\/IconButton>/);
  assert.match(ui, /<Tip text=\{tip\} kbd=\{shown \? '' : shortcut\} className=\{`icon-tip\$\{tipClass \? ` \$\{tipClass\}` : ''\}`\}>/); // 처리 중에는 단축키 없이 짧은 처리 중 글 // 이름은 브라우저 title 대신 앱 말풍선으로
  assert.match(ui, /aria-label=\{label\} aria-describedby=/);
  assert.match(settings, /usageWarnAt/);
});

test('입력칸 컨텍스트 링: 마지막으로 알려진 대화 길이(창 크기가 있는 답)만, 토큰은 만 단위로 짧게', async () => {
  const { contextRing, tokensShort } = await import('../src/lib/aiUsage.js');
  assert.equal(tokensShort(9500), '9,500');
  assert.equal(tokensShort(84000), '8.4만');
  assert.equal(tokensShort(200000), '20만');
  assert.equal(tokensShort(1000000), '100만');
  assert.equal(tokensShort(1234567), '123만');
  assert.equal(contextRing([]), null);
  // 창 크기를 모르는 답(연결한 모델의 요청 누계)은 링을 그리지 않음
  assert.equal(contextRing([{ type: 'ai', usage: { used: 500 } }]), null);
  const entries = [
    { type: 'ai', usage: { used: 10000, window: 200000 } },
    { type: 'me', text: '다음' },
    { type: 'ai', usage: { used: 84000, window: 200000 } },
    { type: 'ai', usage: { used: 100 } }, // 창 크기 없는 마지막 답은 건너뛰고 그 앞의 것을 씀
  ];
  const ring = contextRing(entries);
  assert.equal(ring.pct, 42);
  assert.equal(ring.tone, '');
  assert.equal(ring.tip, '기록 길이 42% · 8.4만 / 20만 토큰');
  assert.equal(contextRing([{ type: 'ai', usage: { used: 190000, window: 200000 } }]).tone, 'danger');
});

test('입력칸 도구 줄: 승인 방식 칩·플랫폼 칩은 입력칸 안(AiMeter), 사용량 새로고침은 컨텍스트 링 메뉴로', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  const row = chat.slice(chat.indexOf('<div className="composer-row">'), chat.indexOf('<button className={`send'));
  assert.match(row, /<AttachButton[\s\S]*<AiMeter key=\{`\$\{scopeKey\}:\$\{ai\}`\} ai=\{ai\} /);
  assert.match(row, /context=\{ring\}/);
  // 입력칸 위에는 칩 줄을 두지 않고, 경고 구간 안내 한 줄만
  const wrap = chat.slice(chat.indexOf('<div className="ai-composer-wrap"'), chat.indexOf('<div className="composer-wrap"'));
  assert.ok(!/<AiMeter/.test(wrap));
  assert.match(wrap, /\{limitNote && <p className="limit-notice" role="status">/);
  assert.match(chat, /function ContextRing\([\s\S]*?<UsageHead [^\n]*onRefresh=\{onRefresh\} \/>/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.ai-composer-wrap \.composer-row \{ flex-wrap: nowrap;/);
});

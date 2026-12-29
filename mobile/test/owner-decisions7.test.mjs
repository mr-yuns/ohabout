// 소유자 결정 7차(폰): 6) 에이전트 전송 동의의 채널 줄은 스위치 하나만(꺾쇠 없음, Mac 과 같은 '용도별 설정' 글자 단추)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

test('6. 동의 채널 줄: 스위치가 컨트롤이라 꺾쇠를 달지 않고, 용도별 설정은 Mac 처럼 글자 단추', () => {
  const ac = read('ui/AiConsentSettings.jsx');
  const button = ac.slice(ac.indexOf('function PermissionButton('), ac.indexOf('export const workspaceConsentUi'));
  const compact = button.slice(button.indexOf('if (compact) {'), button.indexOf('  }\n'));
  assert.match(compact, /className="link-btn"/, '줄 안 단추는 글자 단추');
  assert.match(compact, /\{children\}<\/button>/, '단추 글자(용도별 설정·접기·모두 끄기)를 그대로 보여요');
  assert.doesNotMatch(compact, /Chevron|nav-chev/, '스위치가 있는 줄에는 꺾쇠가 없어요');
  assert.doesNotMatch(ac + read('ui/aiConsentSettings.css'), /wc-expand/, '줄 전체를 덮는 꺾쇠 단추는 없어요');
  // Mac 도 같은 줄에 글자 단추([용도별 설정]) + 스위치예요(app/src/components/WorkspaceConsentMac.jsx).
  const mac = readFileSync(new URL('../../app/src/components/WorkspaceConsentMac.jsx', import.meta.url), 'utf8');
  assert.match(mac, /<span className="set-ctl">\{actions\}<Toggle /);
  // 펼치는 줄(플랫폼 고르기)은 스위치가 없어 꺾쇠를 그대로 둬요.
  assert.match(button, /\{expanded !== undefined && <Icon\.Chevron open=\{expanded\} size=\{16\} className="nav-chev" \/>\}/);
});

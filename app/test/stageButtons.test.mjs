// 단계 카드의 단추 정리(소유자 결정): [할 일 제안받기]는 없애고, [할 일 추가]는 에이전트가 있으면 [에이전트에게 말하기]로,
// 예전 [담당 넘기기]는 담당자 지정을 쓰는 서버에서는 두지 않아요(위의 [담당자 지정·변경]이 그 일을 함).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/FlowPanel.jsx');

test('단계 카드: [할 일 제안받기] 단추와 그 확인 물음이 없어요(다시·조건 다시 조사 같은 복구 동작은 그대로)', () => {
  assert.doesNotMatch(panel, /flow\.panel\.stage\.(askBot|askBotShort|lookAgain|sorting|planConfirm|sameRole)/);
  assert.doesNotMatch(panel, /askPlan|setClaimAsk\('plan'\)/);
  assert.match(panel, /onClick=\{\(\) => plan\(true\)\}>\{t\('flow\.panel\.stage\.recheck'\)/);
  // 작업 공간 패널의 첫 동작에도 제안받기 단추가 없어요.
  const ws = read('src/components/WorkspacePanel.jsx');
  assert.doesNotMatch(ws, /suggestTasks|window\.room\.flowPlan\(/);
  for (const locale of ['ko', 'en']) {
    const { t } = createI18n(locale);
    assert.doesNotMatch(t('flow.core.autoHelp'), /\[/, '없앤 단추 이름을 가리키지 않음');
  }
  assert.doesNotMatch(createI18n('ko').t('flow.core.autoHelp'), /제안받기/);
});

test('단계 카드: 에이전트가 있으면 [에이전트에게 말하기](작업 공간을 엶), 손으로 올리기는 ⋯ 메뉴. 에이전트가 없으면 [할 일 추가] 그대로', () => {
  assert.match(panel, /const talk = canAi && !!onWorkspace;/);
  assert.match(panel, /\{talk\s*\? <button type="button" className="btn sm flow-ask" aria-label=\{t\('flow\.panel\.stage\.talk'\)\}[^\n]*onClick=\{onWorkspace\}>/);
  assert.match(panel, /: <button type="button" className="btn sm" aria-label=\{t\('flow\.panel\.addTask'\)\}[^\n]*onClick=\{\(\) => setAdding\(true\)\}>/);
  assert.match(panel, /talk && <MenuItem key="add" onClick=\{\(\) => \{ setMoreAt\(null\); setAdding\(true\); \}\}>\{t\('flow\.panel\.stage\.addByHand'\)\}/);
  // 채널 정보 패널이 작업 공간을 여는 길을 넘겨요(App.jsx openOverlay 의 'workspace').
  assert.match(read('src/components/InfoPanel.jsx'), /<FlowStages [^\n]*onWorkspace=\{\(\) => onOpen\('workspace'\)\}/);
  assert.match(read('src/App.jsx'), /if \(type === 'workspace'\) return showAiPane\(\);/);
  assert.equal(createI18n('ko').t('flow.panel.stage.talk'), '에이전트에게 말하기');
  assert.equal(createI18n('en').t('flow.panel.stage.talk'), 'Tell the agent');
});

test('단계 카드: 담당자 지정을 쓰는 서버에서는 예전 [담당 넘기기]를 두지 않고, [넘겨받기]는 그대로', () => {
  assert.match(panel, /const canAssign = user\?\.features\?\.stageAssignment === true;/);
  assert.match(panel, /cv\?\.release && !canAssign && <MenuItem key="release"/);
  assert.match(panel, /cv\?\.take && <MenuItem key="take"/);
});

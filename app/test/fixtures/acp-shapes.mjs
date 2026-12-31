// 시험용 ACP 세션 설정 모양(session/new 응답의 configOptions·modes·models). 플랫폼마다 주는 모양이 달라, 실제로 받은 것과 공개 자료로 만들었어요.
// - kiro: 이 Mac 의 kiro-cli(acp --agent-engine v3)로 받은 것을 줄임. session/new 에는 모드와 기타 설정만 오고, 모델은 바로 뒤
//         config_option_update 로 옵니다(late). 기타 설정(memoryReflection 등)은 category 가 없어요.
// - antigravity: 이 Mac 의 agy acp 로 받은 것을 줄임. configOptions·modes·옛 models 를 모두 주고, 옛 models 의 id 는 configOptions 와 달라요.
// - gemini: configOptions 없이 modes(default·autoEdit·yolo)와 옛 models 만(google-gemini/gemini-cli 의 acp 코드).
// - opencode2: configOptions 만, 모델 값에 '/'(Orca 의 opencode-v2.0.21 기록).
// - hermes: 모드 설정의 id 가 'mode'가 아니고(edit_approval_policy), modes 와 값이 달라요(hermes-agent acp_adapter 코드).
// - grouped: ACP 문서의 묶음 목록({ group, name, options })과 사용자 정의 category('_provider', cline 처럼).
// - goose: modes 만, 지금 값이 auto(묻지 않음). unsafe: 안전한 모드가 없는 시험용 모양.
// - none: 아무 설정도 주지 않음.
export const ACP_SHAPES = {
  kiro: {
    modes: { currentModeId: 'vibe', availableModes: [{ id: 'vibe', name: 'Default', description: 'General coding assistance' }, { id: 'spec', name: 'Spec', description: 'Structured feature development' }, { id: 'plan', name: 'Plan', description: 'Plan-only mode' }] },
    configOptions: [
      { type: 'select', id: 'mode', name: 'Mode', category: 'mode', currentValue: 'vibe', options: [{ value: 'vibe', name: 'Default', description: 'General coding assistance' }, { value: 'spec', name: 'Spec', description: 'Structured feature development' }, { value: 'plan', name: 'Plan', description: 'Plan-only mode' }] },
      { type: 'select', id: 'autopilot', name: 'Autopilot', category: null, currentValue: 'on', options: [{ value: 'on', name: 'Autopilot' }, { value: 'off', name: 'Supervised' }] },
    ],
    late: [
      { type: 'select', id: 'mode', name: 'Mode', category: 'mode', currentValue: 'vibe', options: [{ value: 'vibe', name: 'Default', description: 'General coding assistance' }, { value: 'spec', name: 'Spec', description: 'Structured feature development' }, { value: 'plan', name: 'Plan', description: 'Plan-only mode' }] },
      { type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: 'auto', options: [{ value: 'auto', name: 'Auto' }, { value: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5' }, { value: 'claude-haiku-4.5', name: 'Claude Haiku 4.5' }] },
      { type: 'select', id: 'autopilot', name: 'Autopilot', category: null, currentValue: 'on', options: [{ value: 'on', name: 'Autopilot' }, { value: 'off', name: 'Supervised' }] },
    ],
  },
  antigravity: {
    models: { currentModelId: 'gemini-4-hydrogen-high', availableModels: [{ modelId: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' }, { modelId: 'gemini-3.8-flash-high', name: 'Gemini 3.8 Flash (High)' }] },
    modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'accept-edits', name: 'Accept edits' }, { id: 'plan', name: 'Plan' }] },
    configOptions: [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'gemini-4-hydrogen', options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }, { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }, { value: 'small', name: 'Small' }] },
      { id: 'thought_level', name: 'Thinking Level', category: 'thought_level', type: 'select', currentValue: 'high', options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }] },
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Default', description: 'Ask before edits and commands.' }, { value: 'accept-edits', name: 'Accept edits', description: 'Approve file edits in the workspace without asking.' }, { value: 'plan', name: 'Plan' }] },
    ],
  },
  gemini: {
    modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default', description: 'Prompts for approval' }, { id: 'autoEdit', name: 'Auto Edit', description: 'Auto-approves edit tools' }, { id: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] },
    models: { currentModelId: 'auto', availableModels: [{ modelId: 'auto', name: 'Auto' }, { modelId: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }] },
  },
  opencode2: {
    configOptions: [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'opencode/beam-free', options: [{ value: 'opencode/beam-free', name: 'opencode/Beam Free' }, { value: 'anthropic/claude-sonnet-4-5', name: 'anthropic/Claude Sonnet 4.5' }] },
      { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: 'default', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }, { value: 'default', name: 'Default' }] },
      { id: 'mode', name: 'Session Mode', category: 'mode', type: 'select', currentValue: 'build', options: [{ value: 'build', name: 'Build' }, { value: 'plan', name: 'Plan' }] },
    ],
  },
  hermes: {
    modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'accept_edits', name: 'Accept Edits' }, { id: 'dont_ask', name: "Don't Ask" }] },
    configOptions: [
      { id: 'edit_approval_policy', name: 'Edits', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask', name: 'Default' }, { value: 'workspace_session', name: 'Accept Edits' }, { value: 'session', name: "Don't Ask" }] },
      { id: 'reasoning_effort', name: 'Reasoning effort', category: 'thought_level', type: 'select', currentValue: 'medium', options: [{ value: 'medium', name: 'medium' }, { value: 'high', name: 'high' }] },
    ],
    models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'm1' }, { modelId: 'm2', name: 'm2' }] },
  },
  grouped: {
    configOptions: [
      { id: 'provider', name: 'Provider', category: '_provider', type: 'select', currentValue: 'anthropic', options: [{ value: 'anthropic', name: 'Anthropic' }, { value: 'openai', name: 'OpenAI' }] },
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'sonnet', options: [{ group: 'anthropic', name: 'Anthropic', options: [{ value: 'sonnet', name: 'Sonnet' }, { value: 'haiku', name: 'Haiku' }] }, { group: 'openai', name: 'OpenAI', options: [{ value: 'gpt-5', name: 'GPT-5' }] }] },
      { id: 'yolo', name: 'Auto approve', type: 'boolean', currentValue: false },
    ],
  },
  // goose: modes 만(auto 가 지금 값, 묻지 않고 실행). block/goose 의 acp 코드의 모드 이름
  goose: {
    modes: { currentModeId: 'auto', availableModes: [{ id: 'auto', name: 'auto', description: 'Automatically approve tool calls' }, { id: 'approve', name: 'approve', description: 'Ask before every tool call' }, { id: 'chat', name: 'chat', description: 'Chat only, no tools' }] },
  },
  // 안전한 값이 없는 모양(시험용): 모드가 모두 승인을 건너뜀
  unsafe: {
    configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'yolo', options: [{ value: 'yolo', name: 'YOLO' }, { value: 'autonomous', name: 'Autonomous' }] }],
  },
  // 승인·실행을 말하지만 묻는지 알 수 없는 모드가 있는 모양(시험용). turn: '스스로 자동'에서 바꿀 값
  unclear: {
    turn: 'straight',
    configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'straight', options: [{ value: 'straight', name: 'Straight', description: 'Commands go straight through' }, { value: 'default', name: 'Default', description: 'Asks first' }] }],
  },
  // 묻는 값·묻는지 알 수 없는 값(smart)·묻지 않는 값이 하나씩 있는 모양(시험용)
  steps: {
    modes: { currentModeId: 'ask', availableModes: [{ id: 'smart', name: 'Smart', description: 'Runs commands in the workspace' }, { id: 'ask', name: 'Ask', description: 'Asks before each command' }, { id: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] },
  },
  // 모드를 바꾸지 못하게 할 수 있는 configOptions(FAKE_ACP_SETS=refuse·keep, 처음 값은 FAKE_ACP_START)
  locked: {
    configOptions: [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask', name: 'Ask', description: 'Asks before each command' }, { value: 'smart', name: 'Smart', description: 'Runs commands in the workspace' }, { value: 'yolo', name: 'YOLO', description: 'Auto-approves all tools' }] }],
  },
  // 모델에 따라 모드를 잠그는 모양(FAKE_ACP_SETS=refuse-model: small 에서는 모드를 거절)
  modelLock: {
    configOptions: [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'small', options: [{ value: 'small', name: 'Small' }, { value: 'big', name: 'Big' }] },
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'smart', options: [{ value: 'ask', name: 'Ask', description: 'Asks before each command' }, { value: 'smart', name: 'Smart', description: 'Runs commands in the workspace' }] },
    ],
  },
  none: {},
  // 플랫폼이 목록 맨 위가 아닌 값을 스스로 쓰고 있는 모양(지어낸 자료): 고르지 않은 설정이 그 값을 따르는지 볼 때
  owned: { configOptions: [
    { id: 'think', name: 'Thinking', type: 'select', category: 'thought_level', currentValue: 'max', options: [{ value: 'off', name: 'Off' }, { value: 'low', name: 'Low' }, { value: 'max', name: 'Max' }] },
    { id: 'style', name: 'Answer style', type: 'select', currentValue: 'brief', options: [{ value: 'full', name: 'Full' }, { value: 'brief', name: 'Brief' }] },
    { id: 'approvals', name: 'Approvals', type: 'select', currentValue: 'never', options: [{ value: 'always', name: 'Always ask', description: 'Asks before every command' }, { value: 'never', name: 'Never ask', description: 'Runs every command without asking' }] },
  ] },
};

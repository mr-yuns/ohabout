# 설정 › 에이전트 연결

새 작업에서 쓸 AI를 정하고, 이 Mac에 로그인한 에이전트를 관리하는 화면입니다(`app/src/dialogs/Settings.jsx` 의 `Ai`). 구성은 오픈소스 앱 Orca(stablyai/orca)의 에이전트 설정을 참고했습니다. 앞으로 여러 플랫폼의 에이전트를 Oh! About에서 쓸 수 있게 넓혀 가는 것을 전제로 만든 화면입니다.

## 하는 일

- 새 작업의 기본 AI와 기본 작업 폴더를 정합니다.
- 이 Mac에 설치하고 로그인한 에이전트를 연결합니다. Orca가 연결하는 모든 플랫폼(43종)과 Gemini CLI가 대상이고, Claude Code·Codex는 기본 모델과 기본 승인 방식도 정합니다.

## 구성

위에서 아래로, 자주 바꾸는 것부터 놓습니다.

1. **기본값**: 기본 플랫폼(Claude·Codex와 연결한 ACP 에이전트, 채널에서 내 봇의 플랫폼으로도 씀), 기본 작업 폴더.
2. **대화형으로 사용하는 에이전트**: Oh! About 대화형 화면에서 쓰는 플랫폼(Claude Code·Codex와 ACP 20종). 묶음 제목 오른쪽의 [모두 연결]은 이 Mac에 설치·로그인된 것을 한 번에 연결합니다.
3. **터미널로 여는 에이전트**: ACP를 내지 않는 CLI(22종). 새 작업에서 고르면 고른 폴더의 터미널 탭으로 열립니다. 접어 둡니다.

두 묶음 모두 설치되었거나 연결한 플랫폼을 위에 두고, 나머지는 '다른 에이전트 N개 보기'로 접어 둡니다(44종을 한 번에 늘어놓지 않게).

## 에이전트 한 줄

Orca의 에이전트 줄과 같은 모양입니다.

| 자리 | 내용 |
|---|---|
| 앞머리 | 플랫폼 아이콘(옅은 테두리 칸) |
| 이름 | 플랫폼 이름, 기본 AI면 '기본' 배지 |
| 아래 줄 | 실행 명령(`claude`, `cursor-agent`, `aider` 등)과 만든 곳 |
| 상태 | 상태 알약: 쓸 수 있어요(초록) · 로그인이 필요해요(노랑) · 설치가 필요해요 · 연결 안 됨(회색) |
| 할 일 | 연결 안 됨이면 [연결], 로그인이 필요하면 [로그인] |
| 펼침 | 없음. 기본 모델·기본 승인 방식 줄은 없앴어요. 승인 방식·모델·추론 강도는 새 작업 입력칸에서 고르고 플랫폼마다 마지막에 고른 값을 기억해요. Claude·Codex 는 이름 줄 아래에 연결된 도구 수를 보여요 |
| 펼치기 | Claude Code·Codex가 쓸 수 있을 때만. 펼치면 기본 모델, 기본 승인 방식, 연결된 도구 |
| ⋯ 메뉴 | 기본 AI로 정하기, 설치·사용 안내 열기, (구분선) 연결 해제 |

## 정한 것과 이유

- **연결은 CLI 로그인만 씁니다.** API 키·개인 공급자·회사 공용 공급자·릴레이·폴더 없는 LLM 작업·휴대폰의 모델 고르기는 모두 없앴습니다. 이 Mac에 이미 로그인한 Claude Code와 Codex를 그대로 씁니다. Orca도 키를 직접 다루지 않고 CLI 로그인을 씁니다. 앱을 처음 켤 때 한 번, 남아 있던 공급자·키 파일을 이 Mac에서 지웁니다.
- **에이전트 목록은 한 곳에 둡니다** (`app/electron/agentPlatforms.mjs`, 화면 아이콘은 `app/src/lib/agentCatalog.js`). 플랫폼마다 이름, 만든 곳, 실행 명령, 안내 주소, 연결 방식(native·acp·terminal), ACP 실행 인자를 적습니다. 이름·명령·인자는 Orca와 같습니다.
- **ACP·터미널 플랫폼은 설치만 확인합니다.** 로그인 여부를 미리 알 표준 방법이 없어, 쓸 때 에이전트가 로그인이 필요하다고 답하면 그 CLI의 로그인 명령을 알려 줍니다. 여러 CLI의 설치는 로그인 셸 한 번으로 함께 찾습니다.
- **기본 플랫폼은 연결한 모든 에이전트에서 고릅니다.** 기본 플랫폼은 채널에서 내 봇의 플랫폼으로도 쓰이고, Claude·Codex·ACP 에이전트가 같은 규칙입니다(특정 플랫폼 전용 분기 없음).
- **아이콘은 Orca와 같은 방식으로 앱에 넣어 둡니다.** Claude·OpenAI·Gemini는 SVG, 나머지는 작은 PNG 로고(`app/src/assets/agents`)를 쓰고, 모르면 첫 글자로 그립니다(`app/src/components/AgentIcon.jsx`). 인터넷에서 그때그때 받지 않아 오프라인에서도 보입니다. 아이콘 출처와 라이선스는 `app/licenses/orca-agent-icons-MIT.txt` 이고, 앱 정보의 오픈소스 고지에 함께 실립니다. 로고는 각 회사의 상표라 '이 서비스와 연결'을 나타내는 데만 씁니다.
- **연결 해제는 ⋯ 메뉴 맨 아래에 둡니다.** 위험한 동작임을 알 수 있고 줄도 맞습니다.
- **'에이전트 연결'이라는 말을 한 번만 씁니다.** 묶음 이름은 무엇이 들었는지로 짓습니다.

## 지금 목록

| 묶음 | 플랫폼 |
|---|---|
| 대화형으로 사용하는 에이전트 | Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, Antigravity, Grok, OpenCode, OpenCode 2, Qwen Code, Kimi Code, Droid, Kiro, Goose, Auggie, Cline, Kilocode, Hermes, Devin, CodeBuddy, MiMo Code, OMP |
| 터미널로 여는 에이전트 | Amp, Aider, Charm, Continue, Mistral Vibe, Rovo Dev, Pi, OpenClaude, Qoder CLI, Qoder CLI China, Trae, Codebuff, Freebuff, Command Code, Autohand Code, Ante, Muse, ZCode, DeepSeek Harness, Prime Agent, OpenClaw, Jcode |

## 상태

| 상태 | 보이는 것 |
|---|---|
| 확인하는 중 | 상태 알약 '확인하는 중', 할 일 단추 없음 |
| 연결 안 됨 | 회색 알약, [연결]. 눌러서 이 Mac 로그인을 못 찾으면 줄 아래에 까닭과 할 일 |
| 로그인이 필요해요 | 노랑 알약, [로그인](터미널에서 로그인 명령을 엶) |
| 쓸 수 있어요 | 초록 알약, 펼치기 단추 |

## 밝기와 크기

- 밝은 화면과 어두운 화면 모두에서 로고가 보이게, 로고는 옅은 테두리 칸 위에 그립니다.
- 맥 창의 최소 너비(960px)에서도 줄이 가로로 넘치지 않습니다.

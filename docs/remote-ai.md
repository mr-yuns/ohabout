# 원격 내 AI(폰에서 Mac 의 내 AI 쓰기)

폰 화면: 홈 대화·채널 AI·승인 시트(`mobile/src/ui/HomeAi.jsx`·`WorkspaceScreen.jsx`·`Approvals.jsx`).

## 요약

- 폰에서 홈 대화(내 AI 대화)와 채널의 내 AI 를 쓰면, 실제 실행은 **같은 사용자의 Mac** 이 연동된 Claude Code·Codex 로 하고, 진행과 결과가 폰으로 실시간으로 옵니다.
- 요청과 이벤트는 방 서버 소켓으로 오가지만 **사용자 자신의 공개 열쇠로 잠겨** 있어 서버는 읽지 못합니다. 서버는 같은 사용자의 폰 ↔ Mac 사이에서만 넘기고, 저장하거나 기록에 남기지 않습니다.
- Mac 의 안전 규칙(폴더 범위·위험 폴더 차단·비밀 파일 차단·남의 질문 조사 때 읽기 전용·승인)은 Mac 에서 누른 것과 똑같이 적용됩니다. 폰이 할 수 있는 일은 아래 요청 목록뿐이고, 설정·보안·폴더 권한을 바꾸는 요청은 없습니다.
- Mac 설정 › 작업 공간의 두 스위치: **폰에서 작업 공간 사용**(기본 켜짐, 끄면 모든 원격 요청 거절), **폰에서도 승인 받기**(기본 켜짐, 끄면 폰에는 "Mac 에서 승인이 필요해요"만).

## 1. 구성

```
폰 화면 ── room.remote(mobile/src/bridge/remote.js) ──┐                 ┌── RemoteAi(app/electron/remoteAi.mjs) ── 홈 대화·채널의 내 AI·승인(기존 경로)
                                                      │  방 서버 /ws    │
                 sealToSelf/openFromSelf(app/core/remote.mjs)  ── { type:'remote' } 중계(server.js relayRemote) ──  sealToSelf/openFromSelf
```

| 곳 | 파일 | 하는 일 |
|---|---|---|
| 방 핵심 | `app/core/remote.mjs` | 자기 잠금(`sealToSelf`·`openFromSelf`), 보낸 기기의 서명(`sealSigned`·`openSigned`), 재전송 막기(`RemoteReplay`) |
| 서버 | `server/src/server.js` 의 `relayRemote`·`macList`·`sendMacStatus` | 같은 사용자 사이 중계, 크기·속도·대기열 상한, `mac_status` |
| Mac | `app/electron/remoteAi.mjs`, `main.mjs` 의 `remoteAi`·`remoteInfo`·`remoteSoloStart`·`remoteSoloSend`·`remoteRoomAsk` | 요청 처리, 진행·승인 이벤트 |
| 폰 | `mobile/src/bridge/remote.js`(`MobileRoom.remote`) | 화면이 쓰는 연결 API, `StreamView` |

## 2. 소켓 메시지(서버가 보는 것)

| 방향 | 메시지 |
|---|---|
| 폰 → 서버 | `{ type:'remote', id, toSid?, body }` — `toSid`: 보낼 Mac 의 세션 번호(없으면 서버가 가장 최근에 쓴 Mac 한 대를 고름) |
| Mac → 서버 | `{ type:'remote', id, toSid?, body }` — `toSid`: 그 폰에만(없으면 그 사용자의 모든 폰) |
| 서버 → 받는 쪽 | `{ type:'remote', id, fromSid, body }` |
| 서버 → 보낸 쪽 | `{ type:'remote_error', id, code }` — `bad_request`·`too_big`·`rate_limited`·`offline`(받을 기기 없음)·`busy`(받는 쪽 대기열이 참) |
| 서버 → 폰 | `{ type:'mac_status', macs:[{ sid, device, online, lastSeen, activeAt? }] }` — 폰이 붙을 때 한 번, 그 사용자의 Mac 소켓이 붙거나 끊길 때마다 |

- `id`: 8~64자의 base64url(보내는 쪽이 무작위로 만듦). `sid`: 기기 목록의 세션 번호(토큰과 무관한 무작위 24자, `/api/me/devices` 의 `id` 와 같음).
- 폰/Mac 구분은 소켓의 `ws.mobile`(폰 세션이거나 인증 메시지의 `client:'mobile'`)입니다. 폰 → 폰, Mac → Mac 으로는 넘기지 않습니다.
- Mac 은 소켓 인증 메시지에 `device`(이 Mac 의 호스트 이름, `.local` 뺌)를 실어 폰의 Mac 목록에 이름이 보이게 합니다.
- 상한(`LIM`, 바꿀 수 있음): `remoteBodyMax` 256KB, `remotePerSecond` 소켓당 1초 40개(다른 소켓 메시지와 따로 셈), `remoteBytesPer10s` 사용자당 10초 4MB, `remoteQueueBytes` 받는 소켓의 못 보낸 양 1MB. 원격이 아닌 소켓 메시지는 64KB 를 넘으면 버리고, 인증 전 첫 메시지는 4KB 를 넘으면 닫습니다.

## 3. 자기 잠금(`app/core/remote.mjs`)

- 메시지마다 새 32바이트 열쇠를 만들어 내 공개 열쇠로 `sealKey` 하고(맥락 글 `remote/v1|user=<번호>|dir=<p2m|m2p>|id=<번호>|at=<시각>`), 본문 JSON 은 그 열쇠로 `encryptText`(종류 `remote.p2m`·`remote.m2p`) 합니다. 방 열쇠·열쇠 기억과 맥락 글이 다릅니다.
- `body = "r1.<방향>.<시각>.<잠긴 열쇠>.<잠긴 본문>"`.
- 받는 쪽은 방향(Mac 은 `p2m` 만, 폰은 `m2p` 만), 시각(±5분), 번호(처음 보는 것, `RemoteReplay` 가 10분 기억)를 확인합니다. 다른 사용자·바뀐 번호/시각/방향·다른 메시지의 본문과 바꿔 끼운 것은 풀리지 않습니다. 폰이 보낸 요청을 서버가 폰에 되돌려 보내도(이벤트인 척) 방향이 달라 버려집니다.

### 3.1 보낸 기기의 서명

잠그기만 하면 내 공개 열쇠를 아는 서버가 내 Mac 에 유효한 요청을 만들어 넣을 수 있어서, 요청·결과·이벤트 본문(JSON)에 `s: { v: 1, from, to, sig }` 한 덩어리를 더합니다. 잠그는 모양(`r1.…` 10조각)은 그대로라 서명을 모르는 옛 앱은 `s` 를 무시하고 예전처럼 동작합니다.

- **서명 대상**: 사용자 번호·방향·메시지 번호·시각·보낸 기기(`from`)·받는 기기(`to`)·값(`s` 를 뺀 JSON 을 키 순서대로 정리한 것의 SHA-256). 요청 종류·본문·방향·시각·번호가 모두 묶여, 다른 값·방향·번호·시각·기기로 옮겨 붙이면 확인에서 거절됩니다.
- **서명 열쇠와 신뢰 근거**: 로그인한 계정의 서명 열쇠입니다(기기마다 따로 만든 열쇠는 없고, 같은 계정의 폰·Mac 이 같은 열쇠를 가짐). 비밀 열쇠는 기존 보관소(`vault.me.signKey`)에서 꺼내 쓰기만 하고 밖으로 나가지 않으며 기록에도 남기지 않습니다. 받는 쪽은 **자기 보관소의 공개 서명 열쇠**(`vault.me.signPublicKey`, 로그인 때 비밀 열쇠에서 다시 계산해 서버 사본과 같은지 확인한 값)로만 확인하고 서버가 준 사람 목록은 쓰지 않습니다. 그래서 서버가 열쇠를 바꿔치기하거나 새 기기를 끼워 넣어도 서명을 통과시킬 길이 없습니다(새 기기는 비밀번호로 계정 열쇠를 풀어야만 서명할 수 있고, 다른 사용자의 구성원 열쇠 확인 흐름과는 무관).
- **받는 기기**: Mac 은 자기 기기 번호(`deviceId`)를 서명한 결과·이벤트의 `from` 에 실어 보냅니다. 폰은 그것을 기억해 두었다가 그 Mac 으로 보내는 요청의 `to` 에 싣고, Mac 은 `to` 가 자기 번호인 요청만 실행합니다(다른 Mac 용이면 `mac_changed`). 아직 번호를 모르는 처음 `info` 요청만 `to` 가 비어 있어도 받습니다.
- **Mac 의 정책**: 서명이 없는 요청(옛 폰, 또는 서버가 만든 요청)은 기본으로 거절하고 보낸 폰에 `phone_update`("폰 앱을 업데이트해 주세요.")를 돌려줍니다. 서명이 있는데 맞지 않으면 아무 답 없이 버리고 앱 기록에 종류만 남깁니다. `RemoteAi` 의 `requireSigned: false` 로 옛 폰 허용 기간을 둘 수 있습니다(틀린 서명은 여전히 버림).
- **폰의 정책**: 서명이 맞지 않는 결과·이벤트는 버립니다. 서명 없는 것(옛 Mac)은 그 계정이 서명 있는 메시지를 한 번도 받지 못한 동안만 받고, **한 번이라도 받은 뒤에는 서명 없는 것을 모두 버립니다**(계정 단위 표시, 기기 설정 보관소 `remoteSigned:<사용자 번호>` 에 남아 앱을 다시 켜도 유지, 모든 이벤트 종류에 같은 검사). 서버가 붙이는 세션 번호(`fromSid`)는 판단에 쓰지 않습니다. `requireSigned: true` 면 처음부터 모두 버립니다. 응답은 폰이 요청에 실은 받는 기기(`to`)와 응답의 보낸 기기(`from`)가 같아야 받고, Mac 의 기기 번호는 그 요청의 응답에서만 기억합니다(이벤트로는 기억하지 않음). 새 폰이 옛 Mac 에 보내면 옛 Mac 은 `s` 를 무시해 동작이 그대로입니다. 단, 새 Mac 의 서명을 한 번 받은 계정은 옛 Mac 의 서명 없는 답을 더 받지 않으므로 두 종류가 섞인 기간에는 옛 Mac 을 업데이트해야 합니다.
- **남은 한계**: 같은 계정의 기기는 같은 서명 열쇠를 가지므로 이 서명은 "내 계정의 기기가 보냈다"까지만 증명하고, 털린 폰은 여전히 요청을 보낼 수 있습니다(7절). 폰이 Mac 의 기기 번호를 알기 전의 첫 `info` 는 `to` 가 비어 있어 서버가 같은 계정의 다른 Mac 에 한 번 더 넣을 수 있고(5분 안, `info` 한 종류뿐), 서명을 받은 적 없는 계정(새 Mac 을 아직 쓰지 않은 폰)에서는 서버가 서명 없는 가짜 결과·이벤트를 넣을 수 있습니다(표시 내용의 정확성에만 영향, 실행은 Mac 이 서명을 요구). 서명을 한 번 받은 뒤에는 막힙니다.
- **배포 순서와 옛 Mac 정리**: 폰 앱을 먼저 배포하고 충분히 퍼진 뒤 Mac 을 배포합니다(Mac 을 먼저 배포하면 옛 폰은 업데이트 전까지 원격이 막힘). 옛 Mac 지원을 끝낼 때 폰의 `requireSigned` 기본값을 true 로 바꿉니다.

## 4. 요청(폰 → Mac)

잠긴 본문: `{ op, args }`. 결과: `{ t:'result', re:<요청 id>, ok:true, value }` 또는 `{ ok:false, error:{ code, message } }`(요청한 폰에만).

| op | args | value | Mac 에서 타는 경로 |
|---|---|---|---|
| `info` | `{ stops? }` | `{ device, ais:[{ id:'claude'|'codex', connected, ok, available?, login?, choices?, last? }], folders, askFolders?, defaultFolder, approvals, agentSessionModels, startEffort?, startMode?, startConfirm?, attach?, steer?, stops? }` askFolders: 내 작업이 있지만 최근 쓴 폴더에는 없는 폴더(최근 것부터 10개, "폰에서도 승인 받기"가 켜졌을 때만). 처음 쓰는 폴더면 `solo.start` 가 폰에서 물음. stops: `stops: true` 로 물었을 때만, 에이전트에 보내는 자료를 끄면 멈추는 일의 수(폰이 끄기 전에 물을 때 씀, 옛 Mac 은 없음). steer: 일하는 중 지금 보내기를 받는 Mac(4.1) last: 새 작업이 시작할 값 `{ model, effort?, mode? }`(플랫폼마다 마지막으로 고른 값, `solo.create` 와 같은 `scopedAiOptions`; 추론 강도가 없는 플랫폼은 model 만, mode 는 승인 방식 값으로 `''` 는 매번 묻기). startEffort: `solo.start` 가 `effort` 를 받는 Mac(옛 Mac 은 없어 폰이 추론 강도 막대를 숨김). startMode: `solo.start` 가 `mode` 를 받는 Mac(옛 Mac 은 없어 폰이 새 작업 승인 방식 칩을 숨김). startConfirm: `solo.start` 가 `confirm` 과 함께 보호를 크게 낮추는 방식도 받는 Mac("폰에서도 승인 받기"를 켰을 때만. 없으면 폰이 그 줄을 흐리게 두고 "Mac에서만"). attach: `{ size, count, part, total }` 새 작업에 여러 파일(`solo.file`)을 받는 Mac 의 한도(Mac 새 작업 화면과 같은 파일 하나 20MB·한 번에 100개, 조각 128KB, total: Mac 이 받는 중·받아 두고 보내지 않은 파일을 모두 합친 상한 200MB `PHONE_FILES_TOTAL`, 폰이 첨부할 때 먼저 막음). 옛 Mac 은 없어 폰이 그림 한 장(128KB)만 첨부해요. available·login: 설정 › 에이전트의 상태 알약과 같은 상태(설치됨 여부·로그인 'needed'|'unknown', 옛 Mac 은 없음, 폰의 설정 › 연결이 읽기 전용으로 보임). choices: 그 에이전트의 모델 `[{ id, name }]`(50개까지). ACP 에이전트(연결한 것만, `name` 포함)는 Mac 이 마지막으로 받은 목록이고, 아직 없으면 빈 목록입니다([ACP 에이전트 연결](ACP.md)) | `checkAi`, 최근 폴더 중 이 Mac 에서 확인받은 것 |
| `rules` | — | `{ reviewBeforeShare, aiAutoAnswer, flowAutoJoin, askAi, remoteAi, remoteApprovals, investigateWithMySettings, limits:{ perAskerPerHour, totalPerHour, concurrent }, usageWarnAt }` 설정 › 작업 공간 규칙(폰 설정의 '작업 공간'이 보기만 함, 바꾸는 요청은 없음). 옛 Mac 은 `bad_op` | `prefsNow` |
| `solo.list` | `{ channels?: true, again?: true }` | `{ rows:[{ key, ai, name, cwd, at, busy?, pinned?, unread?, fresh?, locked?, home?, held?, channel? }], failed?, waiting? }` (`again`: 사람이 다시 시도함. `failed`·`waiting`: Mac 이 아직 읽지 못한 플랫폼. 보관한 대화는 뺌, 세션 번호 없음. 채널 작업 공간으로 옮긴 작업은 `channels` 를 보낸 폰에만 `channel:{ roomId, title, dm, workspace }` 와 함께: 옛 폰은 그 줄을 작업 공간으로 열 줄 몰라 전처럼 뺌) | `solo.list({cached:true})` |
| `solo.history` | `{ key, cursor? }` | `{ entries, cursor }` 플랫폼에 남은 지난 대화(한 쪽) | `solo.history` |
| `solo.start` | `{ ai, folder, model?, effort?, mode?, confirm? }` ai: `claude`·`codex`, folder: 경로·`''`(기본 작업 폴더), effort: 소문자 20자까지·`''`(기본), mode: 영문·`-` 32자까지(승인 방식 값), confirm: 보호를 크게 낮추는 방식인지 폰이 Mac 과 같은 글로 물어 [바꾸기]를 받음 | `{ key }` | `remoteFolder` 확인 → `solo.create`. effort·mode 가 있으면 모양을 먼저 본 뒤 만든 작업에 `remoteScopeOptions`(= `solo.options`, Mac `ai:setOptions { key }` 와 같은 맞추기)로 모델·추론 강도·승인 방식을 적고 플랫폼마다 마지막 값으로 기억. mode 는 `solo.options` 와 같은 검사(`phoneTaskMode`)로 그 플랫폼 목록에 있는 값만 받아요. 보호를 크게 낮추는 방식은 `confirm` 이 없으면 `mode_confirm`, "폰에서도 승인 받기"를 껐으면 `approvals_off`, Codex 계획 모드는 `bad_request` 로 작업을 만들기 전에 거절하고, 받은 것도 다음 새 작업의 값으로 기억하지 않아요 |
| `solo.send` | `{ key, text, image?, files?, now? }` now: 4.1 image: `{ name, data(base64url) }` 128KB 이하 그림, files: 보낸 폰이 이 작업에 `solo.file` 로 받아 둔 첨부 번호(100개까지, 다른 작업·다른 폰이 올린 파일·Mac 화면에서 첨부한 파일·한 번 넣은 번호는 `bad_request`). 보내기가 실패하면 번호를 그대로 남겨(30분) 폰이 다시 올리지 않고 다시 보내고(다만 Mac 이 이미 요청 폴더로 옮긴 뒤 실패한 번호는 잊어 다시 보내면 `bad_request`, 폰이 다시 올림), Mac 보관소에 하나라도 없는 번호가 있으면 첨부 없이 메시지만 보내지 않고 `bad_request`, 성공하면 그 폰이 이 작업에 받아 두고 넣지 않은 파일은 지워요(끼워 넣었을 때도, `queue.cancel` 로 돌려준 파일은 남김) | `{ queued:true, idle? }` 또는 `{ steered:true }`(4.1) | `solo.prepare(key,{remote:true})` → `solo.chat` (solo:chat 과 같음, "/" 명령·앱 명령 없음) |
| `solo.file` | `{ key, upload, part, parts, size, data, name?, batch?, hash? }` 새 작업에 첨부한 파일 한 조각(PH-018 후속): upload 16~64자 번호, data 는 `REMOTE_FILE_PART`(128KB) 조각의 base64url(마지막만 나머지 길이), name·batch 는 0번, hash 는 마지막 조각에 파일 전체의 SHA-256. batch: 폰의 보내기 한 묶음 번호(16~64자, 다시 시도해도 같은 값, 옛 폰은 없음) | 중간 `{ received }` · 끝 `{ id, name, size, image }` | `RemoteAi #filePart` 가 차례대로만 받아 합치고(이미 받은 조각은 받았다고만 답함, 빠짐·길이·해시가 틀리면 `bad_request` 로 거절하고 받던 파일을 버림, 20MB 넘으면 `too_big`, 폰 세션마다 동시에 4개를 넘으면 `busy`(다만 4개가 찬 채로 새 올리기가 오면 그 폰의 30초 넘게 조각이 오지 않은 올리기를 오래된 것부터 버려 자리를 냄. 폰은 하나씩 올려 남은 것은 그만둔 것이라, 폰의 `busy` 다시 시도(약 1분)가 2분 정리보다 먼저 끝나 막히지 않게), 2분 멈추면 버림) → `soloFiles.stage`(Mac 새 작업 화면의 첨부와 같은 보관소, 내용으로 그림인지 봄). 이 Mac 에 없는 작업(`soloStore` 에 줄이 없음)이면 첫 조각에서 `bad_request`("이 작업을 Mac에서 찾지 못했어요"), 받는 중(밝힌 크기)과 받아 두고 보내지 않은 파일의 합이 200MB 를 넘거나 개수가 400개(`PHONE_FILES_COUNT`, 모든 폰)에 이르면 `too_big`. 로그아웃·계정 바뀜·세션 만료(다른 곳 비밀번호 변경·계정 정지)에는 받는 중·받아 둔 파일과 정리 타이머를 모두 비워요(`RemoteAi.reset`). 다 받은 올리기는 2분 동안 기억해 마지막 조각이 다시 오면(답을 놓친 폰) 같은 결과를 돌려주고 두 번 두지 않음(조각 하나짜리 파일도, 보관소에 두는 중에 다시 와도). 같은 폰이 같은 작업에 새 batch 를 시작하면 보내지 않은 옛 batch 의 파일을 지우고, 개수 상한(100개)은 그 batch 안에서만 셈(옛 폰은 그 작업 전체). 30분 안에 보내지 않으면 지움(요청마다, 그리고 받아 둔 것이 있는 동안 1분마다 `unref` 타이머로 치우며 보관소의 임시 파일까지 지움) |
| `solo.stop` | `{ key }` | `{ stopped }` | `orchestrator.cancel` |
| `queue.steer` | `{ key | roomId, id? }` id: 폰이 본 첫 대기 요청 번호(`queueNext`, 64자까지) | `{ steered, changed? }` | 4.1. 동의 범위는 홈 대화 private·채널 workspace. 옛 Mac 은 `bad_op` |
| `solo.pin` | `{ key, pinned }` | `{ pinned }` 폰 목록 줄의 밀기·길게 누르기(고정·고정 해제). 옛 Mac 은 `bad_op` | `solo.pin`(Mac 화면의 `solo:pin` 과 같음) |
| `solo.rename` | `{ key, name }`(200자 안) | `{ name, savedToAi }` savedToAi: `true`·`false`·`'later'`(Mac 의 이름 바꾸기 알림과 같은 뜻) | `solo.rename`(`solo:rename` 과 같음) |
| `solo.fork` | `{ key }` | `{ key }` 새로 갈라진 작업 | `solo.fork(key, { remote: true })`(`solo:fork` 와 같은 실행부). 이 앱에서 확인받지 않은 폴더·홈 폴더면 Mac 확인 창을 띄우지 않고 `confirm_needed` 로 돌려보내 폰에서 물음(보내기와 같음, 아래 `agree`). 폰 기다림 60초 |
| `solo.manage` | `{ action:'archive'|'delete', key, busy?, held? }` 줄 하나. held: 멈춘 뒤 보내지 않은 요청(`solo.list` 줄의 `held`)이 있다고 폰이 말하고 물음(삭제만. 보관하면 Mac 의 그 작업 입력칸으로 돌아감). 말하지 않았는데 있으면 `busy` 로 거절. busy: 폰이 확인할 때 본 "일하는 중"(true 일 때만 참). 폰이 모른 채 그 뒤에 일을 시작했으면 Mac 이 `busy` 로 거절(묻지 않고 멈추지 않게). 원격 삭제는 Mac 기록(appLog)에 남김. 폰 기다림 60초 | `{ action, total, done, ok, failed, reason, stopped, skipped:{ channel, busy, elsewhere, fresh, unavailable } }` 폰이 `manageResult` 로 알림 글을 만듦. 삭제는 폰이 확인 시트로 물은 뒤에만 보내므로 Mac 확인 창을 다시 띄우지 않음. 보관 해제는 없음(보관한 대화는 폰 목록에 오지 않음) | `solo.manage(action, [key], { confirmed })`(`solo:manage` 와 같은 `runManage` 줄 세우기) |
| `solo.watch` | `{ key }` | `{ scope, live:{ streamId, kind, startedAt, parts }|null, queued, activity, recent }` | `live.snapshot`, 이번 실행의 줄 |
| `room.ask` | `{ roomId, text, image?, files?, now? }` | `{ queued:true, idle? }` 또는 `{ steered:true }`(4.1) | `notReadyReason` → `orchestrator.chat` (ai:chat 과 같음) |
| `room.rewrite` | `{ roomId, text, style }` style: `short`·`polite`·`question` | `{ text }` 다듬은 글(보내지 않음, 폰이 미리 보고 [이 글로 바꾸기]로만 입력칸에 넣음). 옛 Mac 은 `bad_op` | `orchestrator.rewrite`(Mac 입력창의 문장 다듬기 `ai:rewrite` 와 같음) |
| `room.summarize` | `{ roomId, afterId }` afterId: 읽은 곳(그 뒤를 요약) | `{ count, held }` 요약할 메시지 수와 허용하지 않아 뺀 수. 결과는 그 채널의 작업 공간에만 남음. 옛 Mac 은 `bad_op` | `orchestrator.summarize`(Mac 채널의 [요약] `ai:summarize` 와 같은 길, 봇에 보내기 허용은 Mac 이 다시 확인) |
| `room.log` | `{ roomId, cursor? }` | `{ entries, cursor }` 내 AI 기록(30줄씩, cursor 는 숫자) | `shellAttachmentLog` |
| `review.list` | `{ key }` 또는 `{ roomId }`(둘 중 하나) + `{ scope, folder?, base?, paths? }` scope: `uncommitted`·`staged`·`turn`·`branch`, folder: 폴더 번호(0~5), base: 기준 브랜치 이름, turn: 이번 차례의 기록 줄 번호(`turn` 범위에 필수, 폰은 파일 이름을 보내지 않음) | `{ folders:[{ name }], git, branch?, head?, scope, files:[{ path, old?, status, added, removed, binary?, staged, unstaged, nested?, dir?, unreadable?, tooLarge? }], added, removed, more, base?, bases? }` 저장소가 아니면 `{ git:false }`, 폴더가 없으면 `{ none:true }`, 그 범위의 기록에 없는 차례면 빈 목록과 `reason:'turn_unknown'`. 폴더 경로는 보내지 않음 | `reviewListIn`(Mac 화면의 `ai:reviewList`·`solo:reviewList` 와 같은 함수·같은 폴더 판정, 읽기만) |
| `review.diff` | 위와 같고 `path` 필수 | `{ path, old?, status, binary?, tooLarge?, nested?, dir?, unreadable?, parts:[{ part:'staged'|'unstaged'|'untracked'|'branch', hunks:[{ header, lines }] }] }` 묶음 지문은 보내지 않음 | `reviewDiffIn`(읽기만) |
| `room.stop` | `{ roomId }` | `{ stopped }` | `orchestrator.cancel` |
| `room.watch` | `{ roomId }` | `solo.watch` 와 같은 모양 | `live.snapshot` |
| `ws.info` | `{ roomId, stops? }` | `{ workspace, stops? }` `stops: { work?, jobs, repeats }` 는 채널을 나가거나 삭제하면 끊기는 백그라운드 작업·되풀이의 수, `work: true` 는 답하는 중(하던 일도 멈춤)(폰이 확인 시트를 띄우며 `stops: true` 로 부탁했고 있을 때만. 이 값을 모르는 옛 Mac 은 그냥 싣지 않음). 작업 공간 정보(`publicWorkspace`: 폴더 이름·브랜치·플랫폼·크기·상태, 전체 경로 없음), `platforms:[{ id, name, ok, connected, available, login, why? }]`(이 Mac 에서 연결한 대화용 플랫폼)·`switchBusy`(지금 바꿀 수 없는 까닭) | `orchestrator.workspaceInfo` |
| `ws.open` | `{ roomId, carry?, folder? }` | `{ workspace }` | `orchestrator.openWorkspace` |
| `ws.continueChannelWork` | `{ roomId }` | `{ workspace }`. 열기만으로는 요청이 나가지 않고(`collaborationStart: 'offered'`), [채널 내용 먼저 살펴보기]가 이것으로 첫 요청을 보내요 | `orchestrator.continueChannelWork` |
| `ws.flowStart`·`ws.flowNote` | `{ roomId, taskId, text?, carry?, folder? }` | `{ cancelled?·how?, workspace }` | `orchestrator.flowStart`·`flowNote` |
| `ws.flowUnqueue` | `{ roomId }` | `{ workspace }` 앞 일이 끝나기를 기다리는 [시작]을 거둠 | `orchestrator.flowUnqueue` |
| `ws.flowAuto` | `{ roomId, on }` on: 참·거짓만(아니면 `bad_request`) | `{ workspace }`. "내 에이전트가 할 일 제안" 스위치. `workspace.flow.autoEdit` 이 없는 옛 Mac 에는 보내지 않아요 | `orchestrator.flowSetAuto`(Mac 의 진행 단계 스위치와 같은 길) |
| (위·아래의 `ws.continueChannelWork`·`ws.reviewDecision`·`ws.flowStart`·`ws.flowNote`·`ws.handoff`·`ws.handoffRetry`·`ws.platform`, `solo.manage`의 보관, `room.ask`) | `stopRepeats?: true` | 하면 남은 되풀이가 멈추는 때는 시작하지 않고 `repeats_left`(`params.n`)로 돌려보내요. 폰이 하려던 일을 대며 묻고(Mac 확인 창과 같은 글, `app/src/lib/roomExit.js` 의 `stopsAsk`) 하겠다고 하면 `stopRepeats: true`를 실어 다시 보내요. 되물을 줄 모르는 옛 폰은 까닭 글을 그대로 보여요. `solo.list` 줄의 `repeats`(남은 수)로 확인 시트가 이미 말했으면 처음부터 실어요. `room.ask`는 그사이 한 일에 다른 사람의 글이 있을 때만이에요. `ws.platform` 은 백그라운드 작업도 끊으므로, 그것을 말할 줄 아는 폰은 `stops: true`를 늘 실어요: 그러면 `params.jobs`(백그라운드 작업 수)도 돌려주고, 폰은 물은 수를 `repeats`·`jobs`로 실어 다시 보내요 | `orchestrator.askRepeats`·`askStops` |
| (위·아래의 `solo.send`·`solo.start`·`solo.fork`·`room.ask`·`review.list`) | `agree?: <물음의 표>` | 아직 쓰기로 하지 않은 폴더, 홈 폴더 전체, Claude Code 에서도 열린 작업이면 `confirm_needed` 와 `params:{ ask:'folder'\|'home'\|'elsewhere', mark, name?, warn?, dir?, servers?, n?, more? }` 로 돌려보내요. 폰이 Mac 확인 창과 같은 글로 묻고(`UsePrompt.jsx`) 승인하면 `agree: mark` 를 실어 같은 요청을 다시 보내요 | `soloRunner.mjs` `askPhone`. `mark` 는 물은 내용(폴더의 실제 경로·위험 수준·MCP 서버의 내용)의 지문이라, 그사이 바뀌었으면 새 내용으로 다시 물어요. 승인하면 Mac 에서 승인한 것과 같게 적어 다시 묻지 않아요. "폰에서도 승인 받기"를 끄면 `agree` 를 받지 않고 `unconfirmed` 로 거절해요. 되물을 줄 모르는 옛 폰은 까닭 글을 그대로 보여요. `review.list` 는 폰이 `ask: true` 를 실었을 때만 물어요 |
| `ws.noticeClose` | `{ roomId }` | `{ workspace }` | `closeSharedNotice` |
| `ws.memoryOk` | `{ roomId, mark? }` mark: 안내를 연 때의 `workspace.memoryMark` | `{ workspace }`. 그 뒤로 작업 기억이 또 바뀌었으면 표시를 남기고 `workspace.memoryAgain` 을 켜요 | `confirmMemory` |
| `ws.handoff` | `{ roomId, messageId, carry?, folder? }` | `{ started, cancelled, workspace }` | `orchestrator.acceptHandoff` |
| `ws.handoffPost`·`ws.handoffRetry` | `{ roomId, entryId, text? }` | `{ posted, noCard? }`·`{ started, cancelled, workspace }` | `postHandoffResult`·`retryHandoff` |
| `ws.taskChange` | `{ roomId, entryId, action }` action: `apply`(바꾸기)·`undo`(되돌리기) | `{ taskChange }` 답 줄의 새 `taskChange`(`{ state, items:[{ id, to, title?, why? }] }`) | `orchestrator.taskChangeAct` |
| `ws.platform` | `{ roomId, platform }` platform: 대화용 플랫폼 id(`CHAT_PLATFORM_IDS`, 모양만 보고 연결·준비·바쁨은 Mac 이 다시 봄) | `{ changed, count, workspace }` count: 다음 차례에 넘길 그사이 한 일의 수. 도는 중·카드 중이면 `ws_busy`, 준비 안 된 플랫폼이면 `not_ready` | `orchestrator.wsSetPlatform`(Mac 머리줄 고르기와 같은 길) |
| `room.botOptions` | `{ roomId, ai, options? }` options: `{ model?, effort? }` 글자만(그 밖의 칸·틀린 모양은 `bad_request`) | `{ model, effort }` 그 방 봇 칸의 지금 값(없으면 전역값) | `main.mjs` `roomBotOptions`: Mac 내 봇 창의 모델 줄(`ai:setOptions { roomId, use: 'bot' }`)과 같은 `botOptions` 칸. 승인 방식 같은 다른 칸은 그대로 |
| `solo.options` | `{ key, options?, confirm? }` options: `{ model?, effort?, mode? }` 글자만(`permission`·`approval` 같은 그 밖의 칸·틀린 모양은 `bad_request`). mode: 승인 방식 값(영문·`-` 32자까지, `''` 는 매번 묻기), confirm: 보호를 크게 낮추는 방식인지 폰이 Mac 과 같은 글(`fullAccessQuestion`)로 물어 [바꾸기]를 받았으면 `true`. 추론 강도를 두지 않는 플랫폼(ACP)은 effort 를 버리고 `effort: ''` 를 돌려줌 | `{ model, effort, mode, setMode?, agentModes? }` 그 작업의 지금 값(없으면 전역값). mode 는 지금 승인 방식, setMode 는 폰에서 승인 방식을 바꿀 수 있는 Mac(옛 Mac 이거나 "폰에서도 승인 받기"를 껐으면 칸이 없어 폰은 보기만), agentModes 는 ACP 에이전트의 자기 모드 가운데 함께 보일 것 `[{ name, risky? }]`(자동 수정·Autopilot 등, 네 개까지. 읽기만, 없으면 칸 없음) | `main.mjs` `remoteTaskOptions`: Mac 작업 화면의 메뉴(`ai:setOptions { key }`)와 같은 작업 칸. 고른 칸만 고치고 도는 세션에도 같은 길(`applyOptions`)로 닿으며, Mac 화면에는 `ai:options` 로 알려요. 승인 방식은 `phoneTaskMode` 가 다시 봐요: 그 플랫폼 목록에 없으면(Codex 계획 모드 포함) `bad_request`, 보호를 크게 낮추는 방식인데 confirm 이 없으면 `mode_confirm`, "폰에서도 승인 받기"가 꺼져 있으면 `approvals_off`. 이 Mac 에 없는 작업(다른 Mac 에서 만든 것)이면 읽기든 바꾸기든 `task_gone` 이고, 플랫폼마다 마지막으로 쓴 값도 그대로 |
| `ws.options` | `{ roomId, ai, options?, confirm? }` ai: 지금 작업 공간 플랫폼, 나머지는 `solo.options` 와 같음 | `{ model, effort, mode, setMode?, agentModes? }`(옛 Mac 은 model·effort 만) | `main.mjs` `wsOptions`: Mac 작업 공간 입력칸의 메뉴(`ai:setOptions { roomId }`)와 같은 칸, 확인은 `solo.options` 와 같음 |
| `unwatch` | `{ scope:{kind:'solo',key}|{kind:'room',roomId} }` | `{ ok }` | — |
| `ai.commands` | 자리 하나: `{ key }`(열린 작업) · `{ roomId }`(채널의 작업 공간) · `{ botId }`(서비스 봇 대화) · `{ ai, folder }`(아직 시작하지 않은 새 작업, `solo.start` 와 같은 모양) | `{ items: [{ group, kind, name, desc, hint, aliases, act?, op? }] \| null }` null: 읽지 못함(빈 목록과 다름). 스킬 파일의 경로·상태는 싣지 않고, 1000줄·120KB 안에서 설명(100자까지)부터 줄임 | `main.mjs` `remoteCommands`: 그 자리의 Mac 입력칸 "/" 목록(`soloSlash`·`slashItems`)과 같은 목록·같은 폴더 확인. 서비스 봇은 봇의 실행이 싣는 것만(내 MCP 서버, Claude 봇 폴더의 스킬). 폰은 첫 "/"에서 한 번 읽고, 폰에 화면이 없는 앱 명령을 빼요(`mobile/src/ui/slashList.js`). 고른 것은 "/이름" 글로 보내고 Mac 이 알아들어요(`typedCommand`). 옛 Mac(`bad_op`)이면 목록 없이 |
| `ai.mentions` | 자리 하나(`ai.commands` 와 같음, `botId` 는 없음)와 `query`(@ 뒤의 글자) | `{ items: [{ path, dir }] }` 50개까지. 쓸 수 없는 폴더면 빈 목록 | `main.mjs` `remoteMentions`: Mac 입력칸의 @파일 찾기와 같은 폴더 판정·`.gitignore`·비밀값 가림. 새 작업은 확인받은 폴더만 |
| `ai.image` | `{ ref }` · `{ ref, size:'full', part }` ref: 보관한 이미지 참조(`<64 hex>.png` 등) | `{ src }` 답 카드의 작은 JPEG(긴 변 640px부터, 180K 글자 안 한 조각) · `{ src, part, parts, total }` 크게 볼 선명한 그림의 part 번째 조각(긴 변 2560px, 작은 원본은 그대로, 전체 1M 글자 안, 180K 글자씩 최대 6조각). 폰이 0번 조각의 `parts`·`total` 을 보고 나머지를 차례로 받아 이어 붙여요 | `remoteImage.mjs`(머리 크기 8000px 넘으면 풀지 않음, 한 번에 하나씩, 작은·선명한 그림 따로 기억) |
| `ai.sent` | `{ key }` 또는 `{ roomId }` 하나와 `{ entryId, i }`, 크게 볼 때 `{ size:'full', part }` | `ai.image` 와 같은 모양 | `sentImages.mjs`: 그 범위의 그 말(`me`)에 실제로 붙은 i 번째 그림만. 경로·파일 이름은 받지 않음. 기록 줄의 `files[].pic: true` 인 것만 청하며, 읽지 못하면 폰은 파일 이름만 보임 |
| `ai.sentLook` | `{ key }` 또는 `{ roomId }` 하나와 `{ entryId, i }` | `{ look: { p, s? } \| null }` | `sentImages.mjs`: 그 말에 붙은 i 번째 동영상의 첫 장면(JPEG base64)과 길이(초). 기록 줄의 `files[].film: true` 인 것만 청함 |
| `ai.sentVideo` | 같은 자리와 `{ part }` | `{ data, part, parts, size, mime? }` | 그 동영상의 내용을 `REMOTE_FILE_PART` 바이트씩(base64). `mime` 은 0번 조각에만. 폰은 조각 사이를 쉬며(사용자당 10초 4MB 중 절반쯤) 차례로 받아 틀어요 |
| `approval.list` | — | `{ items:[승인 모양] }` 승인 모양에 만든 시각 `createdAt`(폰 "3분 전") | Mac 의 대기 목록 |
| `ask.status` | `{}` | `{ enabled, noticed, agent: { id, name, maker, via }\|null, ready, assist? }` 화면의 `ask:status` 와 같은 값. `via` 는 `native`(Claude·Codex)·`acp`(ACP 는 만든 곳을 말할 수 없어 `maker` 가 빔), `ready` 는 `ok`·`check`(Mac 에서 안전 확인이 필요)·`blocked`(묻지 않고 도구를 쓰거나 안전하게 실행할 수 없어 쓰지 않음), `reason` 은 그 까닭 글이에요. 모르는 `ready` 는 `via` 가 `acp` 면 `check`, 아니면 `ok` 로 봐요. `assist` 는 도구로 목록·설정까지 읽는지(Mac 의 `askReady` 판단)이고, 폰의 안내가 보내는 자료를 여기에 맞춰요(칸이 없는 옛 Mac 이면 넓게 알림). 처음 안내를 아직 안 봤으면(`noticed:false`) `noticeKey` 도 함께 줌. 켜진 Mac 이 없으면 폰에는 응답이 없어 offline(폰은 "Mac이 켜져 있을 때 AI에게 물어볼 수 있어요") | `main.mjs askStatusNow` |
| `ask.notice` | `{ key }` key: `ask.status` 가 준 `noticeKey`(`<에이전트 id>@<안내 판>`, 도구 없이 답하는 에이전트의 좁은 안내면 뒤에 `/plain`, 60자까지). 폰이 Mac 과 같은 처음 안내를 보여 주고 사용자가 [물어보기]를 눌렀을 때만 보냄. 보내기 동의(계정의 `ai-consents`, `scope: ask`)까지 아직이면 한 장에 함께 묻고, 이 요청이 성공한 뒤에만 그 동의를 따로 저장함(거절되면 둘 다 저장하지 않음). 둘 다 저장돼야 `ask.start` 를 보냄 | `{ noticed:true }` 지금 에이전트·지금 안내 판·도구를 쓰는지와 다르면 저장하지 않고 `notice` 로 거절. 옛 Mac 은 `bad_op`(이때와 `noticeKey` 가 없을 때 폰은 Mac 에서 안내를 봐 달라고만 알림) | `main.mjs` `remoteAsk.notice`: Mac 화면의 [물어보기]와 같은 칸(이 Mac 의 계정별 설정 `askAiNoticed`). 계정의 `scope: ask` 동의를 거두면 이 칸도 비워져 `ask.start` 가 `notice` 로 거절되고 안내부터 다시 봄(`askNotice.mjs`) |
| `ask.start` | `{ question, spaceId?, turns?, context? }` 폰이 넘길 수 있는 값은 이 넷뿐(`askRequest` 가 질문 500자·워크스페이스 번호·앞선 질문과 답 4쌍·보고 있는 채널 `context: { roomId, threadId|null }` 로 걸러 그 밖의 값은 버림. 폰은 앞선 카드(`prior`)를 보내지 않고 보내도 버려요. `context` 의 채널은 Mac 의 묻기 세션이 내가 참여한 채널인지 다시 확인하고 아니면 무시함). 보낸 폰을 알아야 함 | `{ id, agent }` 뒤에 답·실패가 `ask` 이벤트로 그 폰 하나에 옴. 거절: `off`(Mac 설정에서 AI에게 묻기 꺼짐)·`noagent`(쓸 수 있는 대화용 에이전트가 없음)·`needcheck`(ACP 에이전트의 안전 확인이 필요, 설정 › 봇 › 안전 확인)·`blocked`(ACP 에이전트가 묻지 않고 도구를 써서 묻기에 쓰지 않음)·`notice`(처음 안내를 보지 않음, 폰은 `ask.status` 를 다시 보고 안내를 보여 줌)·`busy`(폰 묻기는 동시에 1개, 화면 묻기 2개와 따로)·`bad_request`·`remote_off` | `askRun.mjs startAskRun`(Mac 화면의 `ask:start` 와 같은 함수, owner `remote`) |
| `ask.stop` | `{ id }` | `{ stopped }` 폰이 시작한 묻기만 멈춤(Mac 화면이 시작한 것·다른 폰이 시작한 것은 `false`) | `main.mjs` `remoteAsk.stop` |
| `ask.find` | `{ query, spaceId?, filter? }`(filter: 홈 찾기 거르기 칩 `{ authorId?, authorName?, since?, kind? }`, kind 는 question·decision·file·ai. 칩이 있으면 query 가 비어도 됨, Mac 이 ⌘K 와 같은 `searchFilter` 로 다시 확인) | `{ hits: [{ id, roomId, threadId, roomTitle, authorName, authorId, authorIsAi, svcName?, createdAt, preview }] }` 20건까지, 글 전문은 보내지 않음(작성자 번호·봇 글 표시는 폰이 방 화면과 같은 얼굴로 그리는 데 씀) | `searchIndex.find`(내가 참여한 방의 풀린 글, 차단한 사람·지운 글 제외). 보낸 폰을 알아야 함. 폰 메시지 찾기는 전체 보기에서 다이렉트 메시지도 포함(내 폰으로 잠겨 오는 내 글, 묻기와 달리 에이전트에게 가지 않음) |
| `svcBots.list` | — | `{ bots:[{ id, name, photoV, state:'on'\|'paused', platform, thisMac, host, hasHost, places(둔 곳 수), active:[도는 일], live:[{ id, state }], last:실행\|null, next:다음 자동 실행 시각\|null, asks?(확인할 것 가운데 기다리는 바깥 부탁과 바뀐 기억의 수), unread? }] }` 실행을 읽지 못한 봇만 `unread:true`. 실행·도는 일의 `said:{ who, text }` 는 주인이 아닌 사람이 쓴 글의 앞부분(줄 제목으로 씀). 폰이 에이전트 탭의 '서비스 봇' 쪽에 그림 | `remoteSvc.list`(Mac 화면과 같은 `serviceBots/ipc.mjs`) |
| `svcBots.open` | `{ botId, before? }` before: 이 번호보다 오래된 실행만 | `{ bot:{ 목록과 같은 칸, purpose(앞 200자), next }, runs:[실행](최근 20건까지, 한 쪽 150KB), more, active, triggers:[자동 실행](허용하지 않아 멈췄으면 `pausedBy:'consent'`), consent:[{ provider, scope, roomId, version, auto }](켜 둔 자동 실행이 기다리는 보내기 동의), todo:{ asks, missed, memory, answers?, rest? }(확인할 것: 바깥에서 온 부탁, 하지 못한 일, 바뀐 기억의 줄과 표시. 확인할 것을 먼저 담고 남은 자리만큼 실행을 담으며, 확인할 것만으로도 넘치면 `rest` 에 다음 번호를 줌 → `svcBots.todo`. 바뀐 줄이 다 온 것이 아니면 `memory.cut:true` 이고 폰에서 [괜찮아요]를 받지 않음. `answers:false` 면 "폰에서 승인"이 꺼져 있어 [무시]·[다시 보내기]만) }`, `before` 가 있으면 `{ runs, more }` 만. 실행 줄의 `askId` 는 폰이 보낸 지시·[지금 하기]의 번호(이 번호를 아는 서버만)라 폰이 답을 못 받은 말풍선을 이것으로 거둠. 실행의 `summary` 는 답 글(3만 자까지, 잘렸으면 `cut`)과 남긴 것(`pr` 또는 `branch`, `files` 바뀐 파일 수, `note` 올리지 못한 까닭 등) | `remoteSvc.open`. 폴더·저장소·웹훅 주소·허용 목록·봇의 지시문·기억은 싣지 않아요. 자동 실행의 지시문은 화면에 보이는 앞 200자만 |
| `svcBots.todo` | `{ botId, from }` from: 앞 답의 `todo.rest` | `{ todo }`(같은 모양) | 한 번에 다 오지 않은 확인할 것을 이어서 받음. 폰은 `rest` 가 없을 때까지 부르고 합쳐 보여 줌 |
| `svcBots.ask` | `{ botId, text, askId }` askId: 폰이 지시마다 만드는 22자 번호. 다시 보낼 때는 같은 번호를 씀 | `{ runId }`. 이미 받은 번호면 `{ runId:null, known:true }`(다시 실행하지 않음) | 보내기 동의(`scope: service`) 확인 → `remoteSvc.ask`. 이 Mac 이 기억하는 번호는 같은 답을 주고, Mac 을 다시 켠 뒤에는 서버가 이미 실행한 번호를 거절한 것을 '받았음'으로 봄 |
| `svcBots.runNow` | `{ botId, askId }` | `svcBots.ask` 와 같음 | [지금 하기]: 보내기 동의 확인 → `remoteSvc.runNow` |
| `svcBots.cancel` | `{ botId, runId }` | `{ stopped }` 이미 끝났거나 다른 Mac 에서 도는 일, 그 봇의 일이 아니면 `false` | `remoteSvc.cancel`: 이 Mac 에서 도는 그 봇의 실행만 멈춤 |
| `svcBots.noSend` | `{ botId, provider, roomId:번호\|null }` | `{ ok:true, allowed? }` | 폰의 동의 창에서 [보내지 않기]: `svcBots.open` 의 `consent` 로 묻던 것이면 그 동의가 필요한 자동 실행을 멈춤. 그사이 다른 기기에서 허용했으면 멈추지 않고 `allowed:true` 로 알려 폰이 지금 상태를 다시 보여 줌. [보내기]는 요청이 아니라 계정의 `ai-consents` 에 저장 |
| `svcBots.extAct` | `{ id, action:'ignore'\|'once', mark? }` id: `todo.asks` 의 번호, mark: 폰이 본 글의 표시 | `{ ok:true }` | 바깥에서 온 부탁을 [무시]·[이번만 승인]. 승인은 본 글의 표시가 있어야 하고(다 싣지 못한 글은 표시가 없어 Mac 에서만), Mac 이 지금 글과 같은지 다시 봄. [항상 승인]은 허용 목록을 바꾸는 일이라 Mac 에서만(`bad_request`). 승인은 "폰에서 승인"을 따름(`approvals_off`) |
| `svcBots.retry` | `{ botId, id }` id: `todo.missed` 의 번호 | `{ ok:true }` | 하지 못한 일을 다시 보내기: 보내기 동의(`scope: service`) 확인 → 그 봇의 요청인지 보고 다시 줄 세움 |
| `svcBots.memoryOk` | `{ botId, mark }` mark: 폰이 본 바뀐 기억의 표시 | `{ ok:true }` 그사이 기억이 또 바뀌었으면 `changed_since` | 바뀐 기억을 [괜찮아요]. 폰에 다 보이지 않은 기억(`cut`)이면 `mac_only`. "폰에서 승인"을 따름 |
| `svcBots.runLog` | `{ botId, runId, part? }` 지금 폰 화면은 쓰지 않아요 | part 0: `{ log:{ steps(100개까지), result·시각·플랫폼·error·note·pr·branch, textLength, cut? }, parts }`, part n: `{ text, part, parts }`(결과 글 4만 자씩, 40만 자까지). 기록이 없고 실행 Mac 도 아니면 `not_host`, 실행 Mac 인데 기록이 없으면 `{ log:null }` | 서비스 봇 `runs/<실행>.bin`(`svcHome.readRunLog`), 실행 Mac 판단은 봇의 `hostDevice` |
| `approval.respond` | `{ id, answer }` | `{ answered:true }` | Mac 의 승인 창 [승인]·[거절]과 같은 `finish` |
| `task.stop` | `{ key | roomId, taskId }`(`[\w.-]{1,120}`) | `{ stopped }` | 작업판의 [멈추기]: Mac 화면의 `ai:stopTask`·`solo:stopTask` 와 같은 `orchestrator.stopTask`(SDK `stopTask`). 옛 Mac 은 `bad_op` → 폰이 단추를 숨김 |
| `queue.send` | `{ key \| roomId, id }`(64자까지) | `{ sent }` | 멈춘 뒤 보류된 요청 하나 보내기(Mac 대기 줄의 [보내기]). 범위 상태에 `held`(보류된 수)와 그 요청이 `items` 에 `held: true` 로 오는 Mac 에서만 폰에 [보내기]가 보임. 지금 플랫폼으로 가고(보류된 사이 바꿨을 수 있음), 동의 범위는 `queue.steer` 와 같음. 폰은 `consent.preflight` 에 `id` 를 함께 보내고, Mac 은 그 요청에 붙인 것이 있으면 `kinds`(`images`·`files`)를 돌려줘 그 동의도 받음. 붙인 것의 동의를 거뒀으면 `consent_required`, 그사이 보냈거나 취소했으면 `{ sent: false }`. 옛 Mac 은 `held` 를 싣지 않고 `bad_op` |
| `queue.cancel` | `{ key \| roomId, id, keep? }`(64자까지) | `{ cancelled, text?, askId?, files? }` | Mac 대기 줄의 [취소]. `id` 는 범위 상태의 `queueId`(이 값을 싣는 Mac 에서만 폰에 [취소]가 보임). 쓴 글을 돌려줘 폰 입력칸에 되살리고, 이미 시작했거나 없어진 요청이면 `{ cancelled: false }`. `files` 는 `{ id, name, size, image }` 로, 내용은 Mac 에 둔 채 번호만 줘요(취소한 폰이 그 범위의 `files` 에 실어 다시 보냄). `keep: true`(새 폰)면 그 번호를 Mac 을 다시 켠 뒤에도 받고(`fileKeep.mjs` 에 잠가 둠, Mac 화면에는 보이지 않음), 다시 보내거나 `file.drop` 이 올 때까지 남겨요(30일까지). 없으면(옛 폰) 30분 |
| `file.drop` | `{ ids }`(100개까지) | `{ dropped }` | `queue.cancel` 로 돌려받은 파일을 폰이 뺐음. 그 폰이 받은 번호만 지움. 옛 Mac 은 `bad_op` → 폰은 넘어감 |
| `turn.undo` | `{ key \| roomId, entryId }`(`[\w-]{1,80}`) | `{ count }` | 바뀐 파일 카드의 [되돌리기]: Mac 화면의 `ai:undo`·`solo:undo` 와 같은 `orchestrator.undo`·`soloRunner.undo`(편집 도구로 고친 파일만). 그 뒤에 다른 수정이 있으면 `undo_conflict` 와 까닭. 기록 줄의 `undo: { n, kept?, done?, legacy?, skipped?, unsure? }` 가 온 Mac 에서만 단추를 보여서 옛 Mac 에서는 단추가 없음. `n` 은 되돌려지는 파일 수, `kept` 는 그대로 남는 파일이 `changedNames` 의 몇째인지(경로는 보내지 않음, 40개가 넘으면 이 파일들을 앞에 담음). `kept` 가 없으면(옛 Mac) 폰은 단추에 수를 말하지 않고, `unsure`(지금은 충돌)이면 첫 누름에 까닭을 보임. 고친 파일 조각의 `row`(합칠 줄의 폴더 안 경로)·`same`(끝에 처음과 같아짐)은 폰이 Mac 과 같은 줄을 그리게 함(옛 폰은 모르는 칸) |
| `task.log` | `{ key \| roomId, taskId?, toolUseId?, thread?, rev? }` 셋 중 하나는 있어야 함(`[\w.:-]{1,120}`) | `{ log }` 보조 에이전트 상세: `{ id, kind, title?, agentType?, model?, state?, startedAt?, endedAt?, note?(진행 요약), prompt?(4000자), result?(8000자), error?, parts(기록 줄 조각과 같은 규칙, 120개까지, 그 에이전트의 글은 모두, 자리가 모자라면 오래된 글부터 첫머리만, 알림의 `compact`(대화 요약 뒤 이어 감, 원문 `body` 4000자)·`message`(뒤에 받은 말, 원문 `body` 2000자이고 `text` 는 옛 폰용 120자 줄임, 새 폰은 `body` 를 씀)), files?:[{ file, added, removed, created? }](30개), partsDropped?, dropped?(앞에서 뺀 단계 수를 알 때만), source:'claude'\|'codex'\|'none', rev }`. 폰이 가진 `rev` 와 같으면 `{ log:{ same:true, rev } }` 만. `source:'none'` 이면(ACP·기록 없음) 폰이 대화 조각(그 줄 아래의 일)으로 채움. 옛 Mac 은 `bad_op` | `orchestrator.agentLog`(Mac 화면의 `ai:agentLog`·`solo:agentLog`, `ai/agentLog.mjs`: Claude 는 세션의 `subagents/agent-<번호>.jsonl` 끝쪽 3MB, Codex 는 자식 대화 차례). 폰은 상세 화면이 앞에 있고 도는 중일 때만 4초마다 다시 물어요 |
| `tools.catalog` | `{ force?, cursor? }` | `{ at, markets, items, cursor }` 도구 마켓의 목록. 원격 한 번에 다 들지 않으면 `cursor` 를 실어 이어서 물어요(비면 끝) | `tools/ipc.mjs` `catalog`, 줄이기는 `remoteTools.mjs` |
| `tools.search`·`tools.detail` | `{ market, q, cursor? }`·`{ key }` | `{ items, cursor }`·도구 하나(설명, 든 것, 넣을 값) | Mac 의 도구 화면과 같은 함수. 명령은 이름만, 이 Mac 의 경로는 빼요 |
| `tools.logos` | `{ keys }`(40개까지) | `{ [key]: data 주소 \| '' }` | 자리가 모자라 빠진 key 는 답에 없어요(이어서 물음). 큰 그림은 128px 로 줄임 |
| `tools.mine` | — | `{ tools, share:[] }` | 이 Mac 에 추가한 도구 |
| `tools.add` | `{ key, market? }` | `{ tool, next }` | 마켓에 있는 것만 추가. 연결 확인이 6초를 넘으면 `state:'checking'` 으로 답하고 이벤트로 알려요. 20초를 넘으면 아래의 `job` |
| `tools.found` | `{}` | `[{ id, key, kind, title, desc: '', hasLogo, from, hidden? }]` | 이 Mac 의 다른 에이전트 앱에 이미 연결해 둔 것. 값과 경로는 싣지 않아요 |
| `tools.import`·`tools.foundHide` | `{ ids }` | `tools.mine` 과 같음 + `notice`·`true` | 가져오기는 이 Mac 이 해요. `tools.add`·`tools.import`·`tools.update` 가 20초를 넘으면 `{ job }` 으로 답해요. 폰은 같은 요청을 `{ job }` 만 실어 다시 보내 끝날 때까지 기다리고(그동안 바쁨 표시), 끝난 답은 5분 동안 다시 받을 수 있어요 |
| `tools.setOn`·`tools.remove`·`tools.update`·`tools.retry`·`tools.setFields`·`tools.logout` | `{ id, on }`·`{ id }`·…·`{ id, values }` | `tools.mine` 과 같음 | 이 Mac 이 해요 |
| `tools.login` | `{ id }` | `tools.mine` 과 같음 | 이 Mac 의 브라우저에서 로그인이 열리고 폰은 기다리지 않아요. 끝나거나 실패하면 `tools` 이벤트로 상태와 까닭이 와요 |
| `wait.cancel`·`wait.now`·`wait.accept`·`wait.drop` | `{ key | roomId }` | `{ ok }` | 한도 기다림 카드의 [지금 취소]·[지금 다시 시도·이어서 하기·다시 시도]·[그 시각에 이어서 하기]·[그만두기]: `orchestrator.limitAction`(`limitWait.mjs`). 옛 Mac 은 `bad_op` → 폰은 글만 보이고 단추를 숨김 |

- 기록 줄 모양: `{ id, type:'me'|'ai'|'error'|'session'|'shell', text, cut?, at?, stopped?, partial?, questionId?, files?, changed?, note?, took?, parts?, partsDropped?, handoff?, aside?, login? }`. `aside`: 내 대화가 아닌 일(흐름 작업·요약·질문 조사)의 줄이라 폰이 [다시 하기]를 두지 않아요. `login`: 로그인이 풀려 난 오류의 플랫폼(폰이 "Mac에서 로그인해 주세요"로 알림). `took`: 그 차례에 걸린 시간(ms). `parts`: 끝난 차례의 줄인 조각(아래, 답·멈추거나 실패한 줄, 60개까지는 뒤쪽을 남기고 앞의 개수는 `partsDropped`) — 폰이 Mac 처럼 글은 모두, 글 사이의 일은 한 줄로 그리는 데 써요. `parts` 가 없는 줄(옛 Mac·옛 기록)은 폰이 `note` 한 줄을 그대로 그려요. 한 쪽의 JSON 은 UTF-8 바이트로 재서 잠근 body 상한(256KB, base64 로 4/3배)의 3/4에서 봉투 여유를 뺀 만큼이고, 글을 먼저 채운 뒤 조각은 새 줄부터 6만 바이트 안에서 얹어요(안 들어가는 줄은 조각 없이 `note` 만, 그래도 너무 크면 조각을 빼고 한 번 더 보냄). 앞을 뺀 차례(`partsDropped`)에는 전체로 센 종류별 개수 `counts: { kinds:[[종류,개수]…], error, denied, stopped }` 가 함께 가고 폰이 자기 언어로 요약을 만들어요. `handoff` 는 넘겨받은 요청 줄의 `{ title, requester?, state?, stalled?, closed?, card?, fromTask?, posted? }` 이에요(넘긴 항목 전체·요청 글은 Mac 에만). 플랫폼 전환 구분 줄은 `session` 줄의 글 그대로예요. 폰이 그리지 않는 줄(답 초안 등)은 Mac 이 보내지 않아요. 한 쪽의 글은 새 줄부터 온전히(글 하나 20,000자까지) 두고, 자리가 모자란 오래된 줄만 짧게 줄입니다(줄마다 `cut`). `shown: { from, hide }`: 답이 여럿인 차례에서 조각에 이미 보인 앞의 답(답 글의 몇 글자부터 그릴지, 뺄 조각). `shownFrom`·`hideParts` 는 1.0.0 폰용으로 마지막 묶음을 견주지 않은 같은 값이에요.
- **백그라운드 결과 줄(설계 agent-visibility):** 기록 줄에 `auto`(`true` 스스로 답한 차례·`'edit'` 차례 사이 편집·`'resume'` 한도 뒤 이어 간 차례), `autoTask`(스스로 답한 차례가 답한 작업 이름, 어느 작업인지 확실하지 않으면 없음)·`autoMs`(그 작업이 돈 시간), 내 말 줄에 `askRef`(이 답이 보이는 질문 카드의 번호. 폰은 그 번호의 카드(`questions[].id`)를 답과 함께 받았을 때만 말풍선을 빼고, 카드가 없으면 말풍선으로 그려 사람이 쓴 답이 늘 한 번은 보임. 옛 폰은 말풍선도 그림), `bg: { task?, agents?, n, files(5개까지) }`(차례 사이 편집을 누가·어떤 파일), `limit: { resetAt }`(한도로 멈춘 오류 줄, 폰은 조용한 한 줄로), 실패·한도로 끝난 오류 줄에도 `questions`(묻고 답한 질문 카드, 그 줄 위에 그림), `resume: { at, n }`(`session` 줄: 한도가 풀려 이어 감)이 더해져요. `session` 줄에 `auto: true`·`autoTask` 가 있으면 답 뒤에 돌던 Codex 명령이 끝난 것이라 답 위의 끝남 줄과 같은 모양으로만 그려요. 옛 폰은 모르는 칸이라 `text` 를 그대로 그려요. 목록 줄(`solo.list`)에는 `limitWait: { state, resetAt }`·`bgTasks` 가 더해져 폰 목록 꼬리가 "오전 3:40 이어서"·"백그라운드 2"로 보여요. `bgTasks` 는 답이 끝난 뒤에도 도는 Codex 명령까지 세요(그것만 있으면 `busy` 는 없음). `bgOnly: true` 는 답이 끝났고 백그라운드 작업만 남아 `busy` 라는 표시예요. 채널 작업 공간으로 옮긴 작업(`channel`)의 `busy`·`busyAt`·`bgOnly`·`bgTasks` 는 그 채널에서 일하는 것이에요(채널에서 승인·답을 기다리는지는 폰이 요청 목록으로 앎). `commands: true` 는 보관·삭제하면 끊기는 Codex 명령이 있다는 표시이고, `deleteStops: { jobs, repeats }` 는 삭제할 때만 끊기는 것(ACP 의 뒷일)의 수예요. 확인 시트는 이것들로 멈추는 것만 한 문장으로 말해요("하던 일과 백그라운드 작업 2개, 되풀이 1개가 멈춰요."). 옛 Mac 이 `deleteStops: true` 로 보내면 수를 몰라 "멈출 수 있어요"라고 해요.
- **보조 AI 줄:** 조각(`tool`)에 작업 상태 `task: { id, state, endedAt?, bg? }`(`bg`: 답이 끝난 뒤에도 돌아 상태를 작업판이 알려 줌)·`startedAt`·`bg`·진행 요약 `note`·`stats: { tools, tokens, ms }` 가 더해져(보조 AI·백그라운드 명령만) 폰이 차례가 끝난 뒤에도 "돌고 있음 · 2분 10초"·"한도로 멈춤"을 그려요. 보조 에이전트 줄(`group:'agent'`)에는 원래 도구 호출 번호 `ref`(기록 줄은 번호를 `p1`… 로 바꾸므로)와 Codex 자식 대화 번호 `thread` 도 실려 `task.log` 로 상세를 물을 수 있어요. 질문 조각(`question`)의 `ref` 는 그 줄 `questions[].id` 와 짝이라 폰이 답한 질문 카드를 묻던 자리에 그려요. 명령 단계의 기록 줄에도 `ref` 가 있어 작업판의 줄(`toolUseId`)과 이어요.
- 홈 대화를 열 때 화면은 `solo.watch` 의 `recent`(이 Mac 이 이번 실행에서 주고받은 줄)를 아래에, `solo.history` 의 쪽을 그 위에 둡니다. 둘이 겹치는 줄은 Mac 화면처럼 id 로 합칩니다.
- 채널·다이렉트 메시지에 글을 올리는 일은 지금처럼 폰이 방 서버로 직접 합니다(종단간 암호화 그대로). 원격 요청에는 없습니다.
- **변경 사항 보기(읽기만):** `review.list`·`review.diff` 는 폰의 변경 사항 시트(`mobile/src/ui/Review.jsx`)가 씁니다. 폴더·범위 판정은 Mac 화면의 변경 사항 창과 같은 함수입니다(홈 대화는 `soloRunner.fileContext` 로 확인받은 폴더 하나, 채널 작업 공간은 참고 폴더와 추가 폴더·작업 공간 worktree 를 `reviewRoomDirs` 로). 사용자·방 참여·폴더 상태 검사와 git 보호(Seatbelt·훅·필터 끔, 처음 본 `.git` 기억)가 그대로 적용되고, Mac 설정의 "폰에서 작업 공간 사용"를 끄면 다른 원격 요청처럼 `remote_off` 로 거절합니다. 스테이지·되돌리기(`reviewAct`) 길은 원격에 이어 두지 않았고(`review.act` 같은 요청은 `bad_op`), 폰이 보낸 값 가운데 폴더 번호·범위·기준 브랜치·경로·이번 차례의 기록 번호만 받습니다(이번 차례 파일 목록은 폰이 정하지 못하고, Mac 이 그 범위의 자기 기록에서 `changedFiles` 로 실제 경로를 찾아 폴더마다 상대 경로로 맞춥니다)(`reviewInput` 의 확인 그대로: `..`·절대 경로·`.git`·`-` 로 시작하는 브랜치 거절).
- **변경 사항 크기 상한:** 파일은 Mac 화면과 같은 200개까지(넘으면 `more`), 파일 하나의 diff 는 묶음 줄의 UTF-8 바이트가 120KB(`REVIEW_REMOTE_DIFF_BYTES`, Mac 화면은 400KB)를 넘으면 내용 없이 `tooLarge: true` 를 보내고 폰은 "Mac에서 확인해 주세요"를 보입니다. 보내는 값은 묶음의 `header`·`lines` 만이라(한글 3바이트 × 4/3 base64) 상한 안의 diff 도 잠근 body 256KB 안에 들고, 목록은 `PAGE_BYTES` 를 넘으면 뒤의 파일부터 덜어 `more` 에 더합니다(`app/electron/remoteReview.mjs`).
- 새 작업 시트(2026-12 소유자 결정): 플랫폼 칩의 시트는 작업 화면 입력칸의 칩과 같은 부품이에요(플랫폼 줄 → 모델 목록 → 추론 강도 막대, `ModelPane`). 처음 고른 값은 그 플랫폼에서 마지막으로 고른 값(`info` 의 `ais[].last`, D20)이고, 시작할 때 고른 모델과 추론 강도를 함께 보내요(`solo.start` 의 `model`·`effort`). Mac 은 Mac 새 작업 화면의 칩에서 고른 것과 같게 그 작업 칸에 적고 플랫폼마다 마지막 값으로 기억해요(다음 새 작업이 이 값으로 시작). 옛 Mac(`startEffort` 없음)에는 모델만 보내 그 대화에만 저장되고 막대는 숨겨요.
- **사용 한도(`limits` 요청과 계정에 남긴 값):** 폰은 보고 있는 동안 1분마다 한 번 물어요(아직 확인 중인 플랫폼이 있으면 15초). Mac이 꺼져 있을 때를 위해 Mac도 받아 둔 값을 내 열쇠로 잠그고 서명해 계정에 하나 남겨요(`app/core/accountUsage.mjs`·`app/electron/usageUpload.mjs`). 계정의 값은 하나라서 두 Mac이 올리면 나중에 읽은 값이 통째로 이기고, 다른 Mac에만 연결한 플랫폼은 그 값에 없어요(일부러 합치지 않아요). Mac에서 "폰에서 쓰기"를 끄면 그 Mac이 계정에 남긴 값을 지우고, 폰도 꺼진 것을 알게 되는 때 그 Mac에게서 받아 둔 값을 지워요. 서명은 서버가 값을 지어내는 것은 막지만, 전에 올린 값을 다시 주는 것까지 막지는 않아요(보이기만 하는 값이에요).
- 새 작업 시트의 승인 방식 칩·그림 붙이기(PH-018): 입력칸 아래 줄이 Mac 새 작업 화면과 같은 차례예요([그림 붙이기] · [승인 방식 ⌄] ……… [플랫폼 칩]). 승인 방식은 Mac 목록과 같은 이름이고 처음 값은 `ais[].last.mode` 예요. 바꿨을 때만 `solo.start` 의 `mode` 로 보내요(옛 Mac 은 `startMode` 가 없어 칩을 그리지 않음). 위험 표시 방식은 시작한 작업의 칩과 같은 부품·같은 글로 먼저 묻고 `confirm` 을 실어 보내요(`startConfirm` 이 없는 Mac 이면 흐리게 두고 "Mac에서만"). 묻는 글의 "이 Mac"은 폰에서는 그 Mac 의 이름이에요(20자까지). 고른 방식과 확인은 쓰던 글·파일이 있을 때만 이어 쓰고, 비운 채 닫으면 다음에 열 때 지워요. 그림은 작업 입력칸과 같은 부품·같은 128KB 한도로 첫 요청(`solo.send` 의 `image`)에 붙여요.
- 새 작업의 여러 파일(PH-018 후속): 새 Mac(`info.attach`)이면 [파일 첨부]가 종류를 가리지 않고 여러 개를 받아 채널 입력칸과 같은 타일로 보여요(그림은 미리보기, [×]로 빼기). 한도는 Mac 새 작업 화면과 같고(파일 하나 20MB, 한 번에 100개) 넘으면 시트의 오류 줄에 까닭을 적어요. [시작]을 누르면 동의(개인 요청 + 그림이 있으면 `images`, 그 밖의 파일이 있으면 `files`)를 받은 뒤에만 파일을 `solo.file` 조각으로 하나씩 올리고(진행 "Mac에 파일 보내는 중 · 2/5 · 40%"), 받은 첨부 번호를 첫 요청의 `files` 에 실어요. 실패한 뒤 [시작]을 다시 누르면 같은 작업에 Mac 이 이미 받아 준 파일은 (작업, 첨부 타일)마다 기억한 번호를 그대로 쓰고 다시 올리지 않아요(같은 batch, 시트를 새로 열거나 작업이 바뀌면 새 batch, Mac 이 번호를 찾지 못하면 다음엔 다시 올림). 모두 합친 크기가 `attach.total` 을 넘는 파일은 첨부할 때 빼고 까닭을 적어요. Mac 은 그 묶음을 Mac 새 작업 화면의 첨부와 같은 길(`soloFiles.commit` → `solo.chat`)로 넣어 Claude·Codex·ACP 모두 같은 방식으로 읽어요. 실패하면 어느 파일인지 알려요. 옛 Mac 은 예전처럼 그림 한 장, 옛 폰은 `files` 를 보내지 않아 그대로예요.
- 보내지 못한 지시: 글도 그림·파일도 말풍선 줄(↻ 다시 보내기 | ✕ 삭제)에만 있고 입력칸은 비어요. 그사이 새로 쓴 글은 그대로 둬요. 앱을 껐다 켜도 파일까지 그 줄로 돌아오고 저절로 보내지 않아요(파일을 다 읽지 못한 줄의 ↻ 는 글만 보내지 않고 빈 입력칸으로 옮겨 다시 첨부하게 해요). 답만 끊긴 지시는 이미 간 것일 수 있어 입력칸으로 돌리지 않고, 보낼 때의 번호를 지닌 채 확인하는 중인 줄로 두고 ↻ 를 막아요. Mac 이 받은 번호나 기록에 있으면 줄을 조용히 지우고, 없으면 ↻ 를 열어요. ↻ 는 보냈던 Mac 이 켜져 있으면 그 Mac 으로 가고, 다른 Mac 을 보고 있으면 열기 전에 보냈던 Mac 의 기록(`solo.history`·`room.log`)과 견줘요(번호를 모르는 옛 Mac 은 글로 견주고, 읽지 못하면 1분 뒤에 열어요). 화면에는 늘 지금 보는 Mac 의 대화만 있어요: 다른 Mac 을 고르면 앞 대화를 바로 가리고 처음 여는 것처럼 읽고, 다른 Mac 의 소식은 그 Mac 으로 보낸 지시가 갔는지 아는 데만 써요. 답이 온 때 다른 Mac 을 보고 있으면 그 글을 화면에서 빼고 "{mac}에 보냈어요" 한 줄만 알려요. 새 작업과 AI에게 묻기의 [작업으로 맡기기]도 작업을 만든 뒤 보내지 못한 글은 그 작업의 줄로 가고, 작업을 만들지 못했으면 새 작업 시트에 남아요(맡기기 시트가 아직 열려 있으면 그 시트에)(`mobile/src/ui/aiDraft.js`, `startTask.js`).
- 조각으로 나눈 까닭: 원격 메시지 하나는 잠근 body 256KB(2절)라 base64 를 두 번 거치면 푼 바이트로 약 140KB 가 한계예요. 서버를 바꾸지 않고 지금의 잠금·서명·재전송 막기를 조각마다 그대로 쓰도록 128KB 조각으로 나눠요. 서버의 사용자당 10초 4MB 중 절반쯤만 쓰게 폰이 조각 사이를 1초 띄우고(같은 때 오가는 진행·결과가 막히지 않게), `rate_limited`·`timeout`·`busy` 면 쉬었다가 같은 조각을 다시 보내요. 그래서 20MB 파일 하나는 3분쯤 걸려요. 채널 파일 올리기(`/api/rooms/:id/files`)는 방 구성원·방에 묶여 있어 홈 대화에는 쓰지 않았어요.

오류 코드: `remote_off`(Mac 설정에서 꺼짐) · `approvals_off` · `answered`(이미 처리된 승인) · `mac_only`(Mac 에서만 답할 수 있음) · `folder_unconfirmed` · `confirm_needed`(처음 쓰는 폴더·홈 폴더 대화·다른 Claude Code 에서 열린 대화: 폰에서 물어요, 위 `agree`) · `unconfirmed`(같은 까닭이지만 "폰에서도 승인 받기"를 꺼서 묻지 않음) · `bad_request` · `bad_op` · `too_big` · `failed`, 그리고 폰 다리가 만드는 `offline`·`timeout`·`locked`.

- **폰의 서비스 봇(`svcBots.*`):** 폰이 할 수 있는 것은 보기·글 보내기·[지금 하기]·이 Mac 에서 도는 일 멈추기·승인 답하기·자동 실행의 보내기 동의에 답하기·확인할 것에 답하기(바깥 부탁 무시·이번만 승인, 하지 못한 일 다시 보내기, 바뀐 기억 괜찮아요)예요. 승인 창과 카드에는 부른 사람이 쓴 글(`said`, 2만 자까지. 넘으면 다 보이지 않으니 Mac 에서만 답함)이 봇이 적은 까닭과 나뉘어 실려요. 봇 만들기·지우기, 채널에 두기·빼기, 일시 정지, 이름·사진·지시문·에이전트·승인 방식·폴더·저장소, 자동 실행 추가·고치기, 외부 서비스 연결, 기억 고치기를 하는 요청은 없어요(`bad_op`). "폰에서 작업 공간 사용"를 끄면 모두 `remote_off`, 옛 Mac 은 `bad_op`(폰은 Mac 을 업데이트해 달라고만 알림). 봇을 지웠으면 `no_svc_bot` 이고 폰은 입력칸을 꺼요(쓰던 글은 그대로 남음).

### 4.1 일하는 중 지금 보내기(끼워 넣기, 2026-12-20)

Mac 입력칸의 ⌘Enter(지금 보내기)와 같은 실행부를 폰도 써요. 승인·계획 카드에 답을 기다리는 동안에도 됩니다.

- `info.steer: true` 인 Mac 만 받아요. 옛 Mac 이면 폰은 일하는 중에 보낸 말을 늘 대기열에 두고 [지금 보내기]를 그리지 않아요.
- `solo.send`·`room.ask` 의 `now: true`(새 폰이 일하는 중이고 끼워 넣을 수 있을 때, 첨부·그림 없는 글만): 지금 하는 일에 끼워 넣으면 `{ steered:true }`. 기록에는 내 말 줄이 `steered: true` 로 남아요(Mac 의 "진행 중에 보냄"). 못 넣으면 대기열로 보내 `{ queued:true }`. 차례가 막 끝나 바로 새 실행으로 보냈으면 `{ queued:true, idle:true }`(폰은 "끝난 뒤 보낼게요"를 띄우지 않음). 끼워 넣었을 때도 그 폰이 그 작업에 받아 두고 쓰지 않은 파일은 지워요.
- `queue.steer`: 보류하지 않은 첫 대기 요청(입력칸 요청 `chat`·`summary`·`shell`)을 끼워 넣어요(Mac 대기 줄의 [지금 보내기]). `id` 가 있으면 그 요청이 지금도 첫 요청일 때만 넣고, 아니면 `{ steered:false, changed:true }`(빨리 두 번 눌러 다음 요청까지 넣지 않게, 폰은 알림 없이 새 대기 줄을 보여요). 옛 폰은 `id` 가 없어 지금의 첫 요청을 넣어요. 첨부·인용 요청이거나 대기 중에 플랫폼을 바꾼 요청은 넣지 않아요.
- 끼워 넣을 수 있는지는 범위 상태 `extra.steer` 로 알려요: `'now'` 지금 하는 일에 넣음(Claude 열린 세션, Codex 보통 차례, 승인 대기 중 포함) · `'plan'` Codex 계획 카드가 떠 있어 보낸 말이 계획에 고칠 점이 됨(카드를 [계속 계획]으로 닫고 그 말로 계획을 다시 세워 다시 물음) · 없음: 끝난 뒤 보내요(ACP 에이전트, Codex 검토·압축·목표, 질문 조사·요약).
- 대기 요청 수는 `queue` 이벤트로 바뀔 때마다 와요. `queueSteer`·`queueNext` 는 첫 요청을 지금 끼워 넣을 수 있을 때만 있어요.
- 옛 폰은 `now`·`queue.steer` 를 보내지 않고, 모르는 이벤트(`queue`)·칸(`steer`·`steered`·`queueNext`)은 버려요.

- **폰의 도구(`tools.*`):** 도구의 자료와 일은 Mac 이 해요. 폰은 마켓에 있는 도구를 이름으로 추가하고, 켜고 끄고, 값을 넣고, 로그인을 부탁하는 것까지만 해요. 폴더 고르기, 주소나 명령으로 추가, 마켓 추가, 다른 앱에서도 사용은 폰에서 하지 않아요(`bad_op`). 파일 경로·넣은 비밀값·명령의 인자는 싣지 않고, 이미 넣은 비밀값은 `filled` 로만 알려요. `ai.commands` 의 줄에는 도구에서 온 것에 `tool:{ key, title }` 와 `title` 이 붙어요. 시험은 `app/test/toolsRemote.test.mjs`.

## 5. 이벤트(Mac → 폰)

잠긴 본문: `{ t:'event', ev, ...data }`. 진행 이벤트는 그 범위를 보는 폰(그 범위로 요청했거나 watch 한 폰, 30분)에만, 승인·설정 이벤트는 그 사용자의 모든 폰에 갑니다.

`ask` 이벤트(`ask.start` 를 보낸 폰 하나에만): `{ id, state:'answer', text, refs:[{ id, roomId, threadId, roomTitle, authorName, authorIsAi?, svcName?, authorBotAlias?, createdAt, preview }], sent, scope, cards:[{ id, kind:'B'|'C'|'D', summary }] }`(카드는 요약만 8장까지이고 실행 이름·값은 보내지 않아요. 폰은 보기만 하고 "이 일은 Mac 의 상단 막대에서 물어 주세요"라고 안내해요.), `{ id, state:'progress', label }`(Mac 이 정해 둔 진행 글 목록에 있는 `label` 만 보내고, 아니면 보내지 않아요) 또는 `{ id, state:'error', code, message }`. 참고한 곳은 Mac 이 넘긴 글만이고, 폰에서 쓰기(`remoteAi`)를 끄면 이벤트를 보내지 않고 돌던 묻기를 멈춥니다. 질문·읽은 글·답은 서버로 가지 않고, 이 요청·이벤트도 잠겨서 오가요(`mobile/test/integration/remote-ask.test.mjs` 가 서버 틀과 DB 에 평문이 없음을 확인). 옛 Mac 은 모르는 종류로 거절해 폰이 "Mac 앱을 업데이트해 주세요"로 안내합니다.

| ev | data |
|---|---|
| `stream` | `{ scope, items:[{ streamId, begin:true, kind } | { streamId, changes:[조각] } | { streamId, end:true }] }` 150ms 씩 묶음 |
| `activity` | `{ scope, activity:{ label, progress, why? }|null }` why: 질문 조사·요약처럼 종류가 있는 일(폰이 상태 줄 앞에 그 일의 글을 둠). 옛 Mac 은 보내지 않고 옛 폰은 무시해요 |
| `entry` | `{ scope, entry:기록 줄 }` — 답(`ai`)·오류(`error`)·내 말(`me`, 일하는 중 끼워 넣은 말은 `steered:true`)이 기록에 생김. 진행이 끝난 뒤의 답은 `end` 다음에 옴 |
| `error` | `{ scope, message }` |
| `queue` | `{ scope, queued, queueSteer?, queueNext? }` — 대기 요청이 바뀜(수, 첫 요청을 지금 끼워 넣을 수 있는지와 그 번호, 4.1). 글·첨부는 싣지 않아요. `solo.watch`·`room.watch` 의 답에도 같은 칸. 옛 폰은 `EVENTS` 로 걸러 받지 않아요 |
| `options` | `{ scope }` — 그 대화의 모델·승인 방식이 바뀜(Mac 이나 다른 폰에서 고름, 계획을 진행하며 고름). 값은 싣지 않아요: 그 대화를 보고 있는 폰이 `solo.options`·`ws.options` 로 다시 읽어 칩을 바꿔요. 옛 폰은 `EVENTS` 로 걸러 받지 않아요 |
| `approval` | `{ approval:승인 모양 }` |
| `approval_closed` | `{ id, reason:'answered'|'abort', said? }` said: 입력칸에서 보낸 말로 닫힘(그 말을 보낸 폰은 따로 알리지 않음) |
| `settings` | `{ remoteAi, remoteApprovals }` |
| `svcBots` | `{ active:[도는 일 { runId, botId, kind, state, step, startedAt, ask? }], changed? }` — 서비스 봇의 일이 바뀜. `svcBots.*` 요청을 보낸 폰에만 30분 동안, 1초에 한 번까지. `changed:true` 면 폰이 목록·대화를 다시 받고, 걸음만 바뀌었으면 `active` 만 바꿔 그림 |
| `tools` | `{ mine }` — 추가한 도구가 바뀜(추가·켜기·연결 확인·로그인 끝남). `tools.*` 요청을 보낸 폰에만 30분 동안. `mine` 은 `tools.mine` 의 답과 같음 |
| `extra` | `{ scope, extra:{ tasks?, wait?, steer?, at } }` `steer`: `'now'`·`'plan'`·없음(4.1). — 범위 상태가 바뀜(바꿔 끼움, 설계 agent-visibility). `tasks`: 작업판(도는 것 먼저 30줄, 줄마다 `{ id, kind, title, agent?, parent?, state:running·waiting·paused·limit·failed·stopped·done, fg?, startedAt, lastAt, endedAt?, tools?, tokens?, lastTool?, summary?, result?, error?, retry?, toolUseId?, steps:[{ id, label, target, group, status }](20개) }`, 출력 파일·도구 입력/출력은 싣지 않음). `wait`: 한도 기다림 `{ state:scheduled·unknown·offer·confirm·repeat·cancelled·running, resetAt, n, kind, platform, sub?, waitingOn? }`. `at`: 보낸 때의 Mac 시계(폰이 시계 차를 빼고 경과를 셈). `solo.watch`·`room.watch` 의 답에도 같은 `extra` 가 실려 진행이 없어도 처음부터 보여요. 옛 폰은 `EVENTS` 로 걸러 받지 않아요 |
| `ws` | `{ scope:{kind:'room',roomId}, workspace }` — 작업 공간이 바뀜(열기·닫기·차례 끝·플랫폼 전환·흐름 작업 줄). `ws.*` 요청을 보낸 적이 있는 폰에만 보내요 |

조각(Mac 의 `solo:stream`·`ai:stream` 을 폰용으로 줄인 것. 생각 글·diff 본문은 싣지 않고, 도구 입력/출력은 명령 단계만 아래 "명령 출력"대로):
`{ id, kind:'text', text | from+add, sub? }` · `{ id, kind:'thinking', done }` · `{ id, kind:'tool', tool, label, target, status, sub?, input?, output? }` · `{ id, kind:'diff', file, added, removed, status, created? }` · `{ id, kind:'todo', items }` · `{ id, kind:'notice', tone, text }` · `{ id, kind:'approval', approvalId, tool, summary, state, expiresAt }`.
끝난 차례의 줄인 조각(`parts`)은 단계마다 `id, kind, group, label, target, status, sub, parent, ms, exit, done` 과 고친 파일의 `file, added, removed, created`, 생각의 첫 제목 `title`(글 전체는 없음), 할 일 `items`, 질문 `title·state`, 알림 `tone·text`, 승인 `state·summary`, 그림 개수 `images` 와 명령 단계의 `input·output`(아래 "명령 출력") 만 싣고 다른 단계의 입력·출력·diff 본문·그림 참조는 보내지 않아요(조각 번호는 차례 안에서 `p1`·`p2`… 로 새로 매김, `approvalId` 는 그대로. 중간 글도 답처럼 모두 싣고, 글 하나 20,000자·한 차례 60KB 를 넘거나 한 쪽의 자리가 모자라면 새 글부터 온전히 두고 오래된 글을 첫머리만 남겨 `cut` 을 붙임. 글과 단계를 각각 60개까지 두고, 넘으면 마지막 할 일·기다리는 승인·돌고 있는 조각과 그 부모를 먼저 남기고 새것부터 채움). 그래서 폰은 자세히 보기에서도 명령이 아닌 단계의 출력·diff 본문·생각 글을 보이지 않아요(보내지 않는 값). 지금 도는 진행(`solo.watch`·`room.watch` 의 `live`)에는 시작 뒤 흐른 시간 `elapsed`(ms, 폰이 자기 시계로 "작업 중 · 1분 03초"를 셈)와 60개를 넘을 때의 `partsDropped`·뺀 조각 번호 `droppedIds`(폰이 그 조각의 늦은 바뀜을 버림)가 더해지고(중간 글은 끝난 차례처럼 새 글부터 온전히, 지금 쓰는 글은 자르지 않음, 모두 합쳐 120KB 를 넘으면 오래된 단계부터 더 뺌), 새 조각에는 `parent`(보조 AI 안의 일)와 생각의 `title` 이 있어요.
글 조각의 `from+add` 는 앞의 `from` 글자 뒤에 `add` 를 붙이라는 뜻입니다. 길이가 맞지 않으면 놓친 것이 있으므로 다시 watch 합니다(`StreamView.apply` 가 `'stale'`).

**명령 출력(2026-12 소유자 결정):** 명령 단계(`group:'command'`)만 명령 `input` 과 출력 `output` 을 싣습니다. 파일 읽기·고치기·찾기·웹·MCP·보조 AI 같은 다른 단계의 입력·출력은 예전처럼 보내지 않아요(작업판 `extra.tasks` 의 단계도 그대로).
- 출력은 앞 40줄·뒤 40줄만 남기고 가운데를 `… (N줄 생략) …` 한 줄로 바꾸고, 그래도 8KB(UTF-8)를 넘으면 앞뒤 바이트만 남겨 `… (N자 생략) …` 를 넣어요(Mac 언어, `agents.feed.linesOmitted`·`charsOmitted`). 명령은 2KB 까지 같은 방법으로 줄여요(`clipStepText`, `app/electron/remoteAi.mjs`). 거절·멈춤·실패한 단계에서 앱이나 플랫폼이 AI 에게 한 고정 글("담당자가 허용하지 않았습니다. …")은 결과의 맨 앞에 있을 때만 빼고 보내며(가운데의 같은 글은 진짜 출력), 옛 Mac 이 그대로 보내도 폰이 그릴 때 빼요(`shownOutput`, `app/electron/ai/denyText.mjs`). Mac 기록의 출력이 이미 앞뒤 2000자씩이라 대개 그대로예요.
- 사람이 거절하지 않았는데 막힌 단계(앱의 보호 규칙·Claude Code 설정·자동 검토·훅·플러그인)는 `status:'denied'` 와 함께 `blocked: 'app'|'settings'|'review'|'hook'|'plugin'` 이 가고, 폰은 "거절함"이 아니라 "막힘"으로 그려요. 명령이 아닌 단계는 결과를 싣지 않으므로 훅·플러그인·자동 검토가 적은 까닭만 `blockedWhy`(300자까지)로 보내요. 옛 폰은 모르는 칸이라 "거절함"으로 그려요(`blockedBy`, `app/electron/ai/denyText.mjs`).
- 끝난 차례의 조각은 번호가 `p1…` 이라, 명령과 승인한 도구, 막힌 도구에는 원래 번호 `ref` 가 붙어요. 폰은 보조 에이전트의 기록(`task.log`)에서 같은 번호의 일을 찾아 어떻게 승인했는지와 무엇이 막았는지를 그 줄에 붙여요(`moveAsks`, `app/src/lib/askRows.js`).
- 자리: 진행 묶음(`stream`) 하나와 지금 진행(`live`) 하나는 출력 합 24KB, 답 줄(`entry`) 하나는 48KB, 기록 한 쪽은 조각을 다 얹고 남은 자리에서 48KB 까지 실어요. 넘으면 새 단계(기록은 새 줄)부터 남기고 오래된 단계는 `input`·`output` 없이 보내요. 그래도 잠근 body 가 256KB 를 넘으면 먼저 출력을 모두 빼고, 그다음에 조각을 빼요(`emitTo`).
- `output` 칸이 있으면(빈 글이어도) 폰은 받은 것으로 보고 "결과" 칸에 그려요(긴 줄은 접어 넘기고 18rem 높이 안에서 밀어 봐요). 칸이 없는 명령 단계(옛 Mac·자리가 모자라 뺀 오래된 단계)만 "명령 출력은 Mac에서 볼 수 있어요."를 보여요. 명령 `input` 이 없으면 대상(`target`)을 명령처럼 보여요.
- 서버·잠금 층은 바뀌지 않아요: 본문은 그대로 잠겨 오가고(서버는 내용을 모름), body 256KB·10초 4MB 한도 안이에요(진행 묶음은 150ms 마다라 한 폰에 10초 동안 많아야 약 2MB).

승인 모양:
`{ id, scope, roomTitle, ai, tool, kind:'tool'|'plan'|'choice'|'form', canRespond, macOnly? }`(승인에는 기한이 없어요)에 더해, 폰 승인이 켜져 있으면 Mac 승인 창과 같은 내용 `parts?, summary, detail(명령 전문·바뀌는 내용), lines, diff, unseen?, server?, cwd?, outside?, reason?, context, planChoices?(계획), questions?(되묻는 선택지)`.
`macOnly`: `off`(폰 승인 꺼짐, 내용 없음) · `form`(MCP 입력 폼) · `long`(내용이 10만 자를 넘거나 Mac 에서도 잘린 요청) · `always`(한 번만 승인할 수 없는 요청) · `settings`(서비스 봇의 설정 확인 `svcSettings` 와 승인 방식을 넓히는 확인 `svcPermission`. 앞의 것은 전문을 글자 그대로 보고 답해야 하고, 뒤의 것은 허용하면 이 Mac 이 기억하는 보안 설정이라 Mac 에서만. Mac 이 거절하므로 옛 폰도 답할 수 없음) · `blank`(무엇을 하는지 알려 주지 않은 요청. 폰은 [거절]만 보이고 Mac 도 `deny` 만 받아요).
`parts`: 명령·실행 조건·파일·나머지 값을 나눠 담은 칸(모양은 `app/core/askParts.mjs`). 폰은 이것이 있으면 이것만으로 그리고, 없으면(옛 Mac) `detail` 전체를 그대로 보여요. 글에서 표식을 찾아 풀지 않아요. `detail` 은 칸을 모르는 옛 폰용이라 명령 글에 든 `옵션: {`·`Options: {` 는 빈칸 하나를 더 넣어 보내요. `unseen`: 보이지 않는 글자가 있어 `⟨U+…⟩` 로 바꿔 실었음.

답(`approval.respond` 의 answer): 보통 요청 `'once'`·`'deny'`, 계획 `'plan-<방식>'`(받은 `planChoices` 의 값 그대로, 예 `'plan-default'`·`'plan-read-only'`)·`'deny'`, 되묻는 선택지 `{ 질문 id: 글 }`. **"계속 허용"(`room`)·"다시 묻지 않기"(`rule:*`)는 권한을 넓히는 설정이라 Mac 에서만** 고릅니다(`mac_only`). 예외 하나: 서비스 봇의 git 설정 확인(`svcGitConfig`)은 폰에서도 `'once'` 를 받고, 허용하면 Mac 이 그 저장소의 그 설정을 기억해 내용이 바뀔 때까지 다시 묻지 않아요. 한쪽에서 먼저 답하면 Mac 의 대기 목록에서 빠져 다른 쪽의 같은 요청이 닫히고(`approval_closed`), 늦게 온 답은 `answered` 로 거절됩니다.
계획의 선택지는 `[값, 이름, 설명]` 이고 값이 곧 시작할 승인 방식이에요. 폰은 아는 방식이면 자기 말로 이름을 붙이고, 모르는 방식일 때만 받은 이름을 써요(승인한 줄의 `goMode`·`go` 도 같아요). 카드가 떠 있는 사이 방식이 바뀌어 그 값이 지금 카드에 없으면, Mac 은 답을 받지도 거절로 치지도 않고 새 카드를 다시 보내며 `changed` 를 돌려줘요.
폰은 답에 `shows:'parts'` 를 함께 보내요(요청을 `parts` 칸으로 나눠 모두 그린다는 뜻). 이 표시가 없는 옛 폰(v1.0.97 까지)은 카드에 `detail` 의 첫 줄만 보이므로, Mac 은 그 폰의 `'once'` 를 `detail` 이 200자 이내 한 줄이고 보이지 않는 글자가 없고 Codex 의 넓은 권한·접속·터미널 입력 요청이 아닐 때만 받아요. 아니면 `mac_only` 와 "이 요청은 이 폰에 다 보이지 않아요. …" 를 돌려줘요. `'deny'` 는 언제나 받아요. 계획·되묻는 선택지·남의 글 확인은 옛 폰도 내용을 보이므로 그대로예요.

승인 번호는 생성한 Mac 안에서만 구분합니다. 폰은 선택한 Mac의 승인 이벤트만 처리하고, Mac을 바꾸면 열린 승인 화면과 대기 목록을 비운 뒤 선택한 Mac의 목록을 요청합니다. 승인 응답은 화면을 열었을 때의 Mac에만 보냅니다. 목록을 읽는 동안 받은 승인 추가·종료 이벤트도 목록에 반영합니다. 고른 Mac 이 아닌 Mac 의 작업을 보는 화면(`remote.forTask`)은 그 작업의 승인만 따로 받아 보이고 그 Mac 에 답합니다.

Mac 이 모르는 요청(`ws.*` 등)은 `bad_op`("이 Mac 이 모르는 요청이에요.")로 돌아와요. 폰은 그때 그 기능을 숨기거나 "Mac을 최신 버전으로 업데이트하면 폰에서도 바꿀 수 있어요."를 보여요.

## 6. 폰 연결 API(`room.remote`)

```js
const remote = room.remote;                    // MobileRoom 이 만들어 둠(로그아웃하면 비움)
remote.on('macs', (macs) => …);                // 내 Mac 목록(켜짐·꺼짐). remote.mac: 지금 보낼 Mac, remote.pickMac(sid|null)
const own = remote.forTask({ mac });            // 에이전트 작업 하나의 다리: 만든 Mac 하고만 이야기해요(고른 Mac 이 저절로 바뀌어도). 화면을 연 뒤 사람이 직접 고르면 그 Mac, 만든 Mac 이 꺼지면 own.mac 은 null
const info = await remote.info();              // 쓸 수 있는 AI·폴더·폰 승인 여부
const key = await remote.solo.start('claude', info.folders[0]);
const view = new StreamView(await remote.solo.watch(key));
remote.solo.on('stream', async (e) => { if (e.scope.key === key && view.apply(e.items) === 'stale') view.reset(await remote.solo.watch(key)); });
remote.solo.on('entry', (e) => …);             // 답·오류 줄
await remote.solo.send(key, '테스트 돌려 줘', { image: { name: 'a.png', bytes } });
await remote.solo.stop(key);
await remote.room.ask(roomId, '이 채널 정리해 줘'); remote.room.on('stream', …);
remote.approvals.on('request', (a) => …);       // a.detail 에 실행할 명령·바뀌는 내용
remote.approvals.on('closed', ({ id }) => …);
await remote.approvals.respond(a.id, 'once');
```

실패는 `code` 가 붙은 Error 입니다(4절의 코드). 켜진 Mac 이 없으면 보내지 않고 `offline`, 30초 안에 답이 없으면 `timeout`, 연결이 끊기면 기다리던 요청이 `offline` 으로 끝납니다.

### 6.1 내 에이전트 세션 알림(`POST /api/me/agent-push`)

같은 사용자의 Mac 이 홈 세션의 끝남·나를 기다림을 서버에 알리면, 서버가 그 사람 본인의 폰으로만 알림을 보냅니다(원격 요청과 달리 잠그지 않은 짧은 값).

- **부르는 쪽**: Mac 세션만(폰 세션이면 403 `mac_only_push`). 1분에 30번까지(넘으면 `too_fast`).
- **본문 모양**
  - `{ kind: 'agent_done', key, ai, name?, title?, state }`: `state` 는 `done`·`failed`·`limit`·`skipped`(되풀이를 건너뜀)
  - `{ kind: 'agent_needs_you', key, ai, name?, title?, need }`: `need` 는 `approval`·`question`·`plan`
  - `{ kind: 'agent_seen', key }`: Mac 에서 읽었거나 답함. 미뤄 둔 그 세션의 알림을 지워요.
  - `key` 는 홈 세션 이름(`claude:<번호>` 꼴), `ai` 는 플랫폼 번호, `name` 은 플랫폼 표시 이름(한 줄 40자, 옛 Mac 과 맞추려고 받아 검사만 하고 알림에는 쓰지 않음), `title` 은 세션 제목(한 줄 80자).
- **답**: `{ queued: true }` 또는 `{ queued: false, reason }`(`off` 알림 끔·`no_device` 폰 없음·`no_server` 푸시 서버 없음·`repeat` 10초 안에 같은 알림). `agent_seen` 은 `{ ok: true }`.
- **알림 모양**: 제목은 세션 제목만(세션 제목이 없으면 받는 기기 언어의 "에이전트 작업", `push.agent_untitled`), 본문은 상태 글(`push.agent_done`·`push.agent_needs_you`)뿐이에요. 플랫폼 이름은 제목에 넣지 않아요(2026-12-21 소유자 결정). 대화 내용·명령·출력·경로는 받지 않아요.
- **세션 제목**: 줄바꿈·제어·방향·폭 없는 글자를 빼고 한 줄 80자로 정리해 그 알림의 제목에만 써요. 서버는 저장하지 않고 기록(로그)에 남기지 않아요. 알림의 `data` 에도 싣지 않아요(2026-12-20 소유자 결정: 세션 제목 넣기).
- **미루기**: 폰 알림 설정의 "Mac 을 쓰는 중이면 미루기"가 켜져 있고 Mac 이 쓰이는 중이면 2분 미뤄요. 세션마다 하나만 기다리고, 그사이 `agent_seen` 이 오거나 같은 세션의 새 알림이 오면 앞의 것은 버려요.
- **끄기**: 폰 알림 설정의 `agentDone`·`agentNeedsYou` 로 종류마다 끌 수 있어요(모두 끄기 `enabled` 도 따름).

## 7. 보안 판단

- **서버는 중계만**: body 는 사용자 공개 열쇠로 잠긴 값이라 서버(또는 서버 DB·기록을 읽는 사람)는 내용을 모릅니다. 서버는 body 를 저장하지 않고 기록에 남기지 않습니다(시험이 DB 의 모든 표와 서버 기록을 확인). 서버가 아는 것은 누가(같은 사용자) 언제 얼마나 큰 메시지를 어느 기기로 보냈는지입니다.
- **서버가 악의를 가져도**: 같은 사용자의 다른 기기로만 넘기므로 남의 Mac 을 부를 수 없고, 서버가 메시지를 바꾸거나 되돌려 보내거나 다시 보내면 풀리지 않거나 버려집니다. 서버가 내 공개 열쇠로 잠가 만든 요청은 보낸 기기의 서명(3.1)이 없어 Mac 이 실행하지 않습니다. 서버가 메시지를 버리거나 늦출 수는 있습니다(가용성은 못 막음).
- **폰이 털렸을 때**: 폰의 개인 열쇠를 가진 사람은 그 사용자의 Mac 에 원격 요청을 보낼 수 있습니다(폰 화면의 XSS 포함, [모바일 설계](mobile-design.md) 4.4). 그래서 원격 요청은 정해 둔 종류만 받고, Mac 의 설정·보안은 바꾸지 못합니다. 다만 "폰에서도 승인 받기"가 켜져 있으면 폰에서 처음 쓰는 폴더(내 작업이 있던 폴더), 홈 폴더 전체에서 일하는 작업, Claude Code 에서도 열린 작업을 승인할 수 있고, 폴더를 승인하면 그 폴더의 MCP 서버도 함께 켜집니다. "폰에서도 승인 받기"를 끄면 이것도 막혀 Mac 에서 이미 확인한 것만 씁니다. 승인에서는 "계속 허용"을 줄 수 없습니다. 서비스 봇도 내용을 보고 시킬 수는 있지만 만들기·연결·설정·승인 방식은 바꾸지 못합니다(4절). 다만 서비스 봇의 git 설정 확인은 폰에서 허용해도 Mac 이 기억합니다(5절의 답 규칙). 위험을 줄이려면 Mac 설정에서 "폰에서도 승인 받기"(파일 수정·명령 실행 승인) 또는 "폰에서 작업 공간 사용" 전체를 끕니다. 다시 켤 때는 Mac 의 확인 창을 거칩니다.
- **폰 승인은 기본 켜짐**: Mac 의 승인은 "사람이 방금 실제로 누른 입력"(lastRealInput)으로 화면 스크립트의 가짜 누르기를 막지만, 폰의 답에는 그런 경로가 없고 폰의 열쇠로 잠긴 요청인지만 확인합니다. 폰 화면에서 승인 내용을 Mac 승인 창과 같게(명령 전문·바뀌는 내용) 보여 주도록 이벤트에 그대로 싣고, 폰에서 다 보일 수 없는 요청(10만 자 초과·MCP 입력 폼)은 Mac 에서만 답하게 합니다.
- **같은 안전 규칙**: 원격 요청은 Mac 화면과 같은 함수(`solo.prepare`·`solo.chat`·`orchestrator.chat`·승인 `finish`)를 타므로 위험 폴더 차단, 비밀 파일 보호, 남의 질문 조사 때 읽기 전용, 승인 방식이 그대로 적용됩니다.
- **기록**: Mac 의 앱 기록(appLog)에는 `원격 요청: <종류>` 와 승인 결과의 종류(allow·deny·choice)만 남습니다.

## 8. 시험

- `app/test/coreRemote.test.mjs`: 자기 잠금, 변조·방향 섞기·번호/시각 바꾸기·재전송 거절, 보낸 기기의 서명(만들기·확인·변조·다른 열쇠·다른 기기·방향·번호·시각·재전송)
- `mobile/test/integration/remote-sign.test.mjs`: 실제 서버 중계에서 서버가 만든 요청(서명 없음·다른 서명 열쇠·다른 Mac 용)을 Mac 이 거절하고 정상 요청은 실행
- `server/test/remote.test.js`: 같은 사용자만·방향·여러 Mac 고르기·크기·속도·대기열(busy)·저장/기록 없음·mac_status·인증 전 큰 메시지
- `app/test/remoteAi.test.mjs`: 가짜 실행부로 요청 → 이벤트, 스트림 묶기, 설정 꺼짐 거절, 폰 승인 꺼짐 거절, 승인 답 규칙(계속 허용 거절·먼저 온 답 하나), 모르는 요청·폴더 권한 거절, 앱 기록에 내용 없음, 설정 스위치, 여러 파일(`solo.file` 합치기·해시·한도·손상·빠진 조각·다른 폰·옛 Mac `bad_op`, `solo.send` files 의 동의 묶음·남의 번호 거절, 마지막 조각 재전송에 같은 결과·두 번 두지 않음, 실패 뒤 번호 유지·새 batch 의 옛 파일 정리·batch 안 개수 상한, 30분 지우기 타이머·요청마다 치우기, 전체 200MB·400개 상한·없는 작업 거절, 다른 폰이 올린 번호 거절·폰마다 동시 4개·4개가 찼을 때 멈춘 올리기 버리기, 옮긴 뒤 실패한 번호 잊기, 세션 만료 때 비우기)
- `app/test/remoteReview.test.mjs`: 변경 사항 원격 요청의 폴더·범위 확인(홈 key 와 채널 roomId 중 하나), 쓰는 요청 없음(`review.act` 등은 `bad_op`, 소스에도 `reviewAct` 없음), 설정 꺼짐 거절, 한글 diff 의 UTF-8 바이트 상한(글자 수로는 아래·바이트로는 위)과 실제 봉투 256KB 확인, 목록 덜어 내기, 실제 git 저장소로 한글 파일 목록·diff
- `mobile/test/review-sheet.test.mjs`: 다리의 요청 모양, 변경 사항 시트의 목록·diff·의견 칸·상태(저장소 아님·폴더 없음·오류·너무 큼)를 ko·en 으로 그려 확인, 의견 → 보낼 글, 이번 차례 파일 이름, 누르는 칸 44px
- `app/test/solo.test.mjs`: 원격 보내기는 Mac 확인 창 없이, 확인받지 않은 폴더·홈 폴더·다른 앱에서 열린 대화는 폰에서 묻게 돌려보내고 승인한 표가 오면 이어 감
- `mobile/test/remote.test.mjs`: 가짜 소켓·가짜 Mac 으로 요청·결과·스트림·승인 이벤트, Mac 고르기, 끊김·시간 초과, StreamView, MobileRoom 연결, 여러 파일(동의 뒤에만 조각 올리기·조각 하나가 body 상한 안·해시·진행·파일 동의 거절·조각 거절 때 파일 이름, 다시 시도 때 받은 번호 재사용·첫 조각의 batch·`busy` 다시 보내기)
- `mobile/test/ai.test.mjs`: 가짜 remote 로 폰 화면 라우트, 승인 시트(canRespond true/false), Mac 꺼짐 띠·비활성 입력, 스트림 이어 붙이기·'stale' 다시 watch·다시 구독, 승인 대기 목록
- `app/test/remoteSvc.test.mjs`: 폰의 서비스 봇 요청(싣는 칸과 빼는 칸, 쪽 나누기, 같은 번호는 한 번만, 다른 봇·다른 Mac 의 일은 멈추지 않음, 계정이 바뀌면 기억을 비움, 설정 꺼짐·옛 Mac 거절, 바뀜 이벤트)
- `mobile/test/svc-bots.test.mjs`: 폰 서비스 봇 화면의 상태 한 줄·실행 줄·답을 못 받은 지시 맞추기·승인 모으기·확인할 것·지운 봇
- `mobile/test/svc-auto-consent.test.mjs`: 봇 화면에서 자동 실행의 보내기 동의 묻기(보내기·보내지 않기·저장 실패·옛 Mac)

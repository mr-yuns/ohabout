# Flow simulator

The flow simulator checks that office workers of any job type can use an app channel with their own AI agent, alone and together.
Made-up people ("personas", driven by a tester-side model) read the real app window as text and act only through the controls a
person sees. The app's own AI runs for real on each person's chosen chat platform (Claude, Codex or any installed ACP platform),
isolated from the machine owner's settings.

Everything here is a development tool. It is not part of the shipped app.

## Before you run

- macOS, with the app's dependencies installed (`app/node_modules`, `server/node_modules`).
- Build the renderer once: `cd app && npm run build`. The runner opens the built app in Electron windows.
- The tester model is the local `claude` CLI (`claude -p` in safe mode, no tools, no MCP, no user settings). It must be signed in.
- The chat platforms the scenarios name must be installed and signed in on this Mac. The runner never installs, signs in or swaps
  a platform: a person whose platform is missing, signed out or cannot be isolated is recorded as unverified with the reason.

## Safety

- The app runs with dev-only hooks (`ROOM_TEST_AI_ISOLATE`, `ROOM_TEST_READ_DOCS`, `ROOM_TEST_FLOW_FAST`, `ROOM_TEST_SYSTEM_LANG`;
  see `app/electron/simHooks.mjs`, a packaged app ignores them). With them on, the app AI loads no personal settings, memory,
  plugins or MCP servers; it sees only a fake intranet MCP server (`intranet-mcp.mjs`) that serves the scenario's made-up pages,
  channel links are read from the scenario materials, and each window keeps its person's app language (`appLang`) after sign-in.
- Each window's app log must contain the line `[sim] SIM_ISOLATION on platforms=claude,codex,acp`. If it does not, that person is
  unverified and gets no steps.
- ACP platforms also pass a preflight (`acpMcpProblems`): their own MCP config files must define no servers and their personal
  instruction files must be empty. A platform that fails it is unverified; it is never run without isolation.
- Apart from signing each prepared window in, the runner never clicks for a person and never approves anything. Values typed into password fields stay in memory and are
  written as `(secret)` everywhere.
- Keep scenarios, run folders and reports outside the repository (for example under `~/.ohabout-dev/audit/sim/`). They hold
  made-up data, but also app logs and screenshots from your machine.

## 1. Generate scenarios

```sh
cd app
node scripts/sim/generate.mjs --seed 1 --count 3 --out ~/.ohabout-dev/audit/sim/new
node scripts/sim/generate.mjs --seed 1 --fixed --out ~/.ohabout-dev/audit/sim/fixed
```

- `--seed N` makes the specs (lead platform, job type, app language, size, solo or together, twist kind) reproducible.
- `--count K` writes K scenarios. `--fixed` writes one scenario per chat platform the app offers instead.
- `--model fable|opus` picks the tester model (default `fable`, falls back to `opus` when it is not available).
- Each scenario is checked with `validateScenario` (`scenario.mjs`); a rejected answer is asked for once more, then skipped.

A scenario is plain JSON: a made-up company and policy, 1 to 5 people (name, role, country, working language, app language `ko` or
`en`, chat platform, temperament, hidden goal, good-outcome checks), a channel (purpose, AI guide draft, 2 to 12 stages, links),
materials (pages and files), twists (plan change, new link, infeasible request, locked material, conflict, someone away) and
`limits` (`minutes`, optional `settleMs`, `maxSteps`, `maxModelCalls`).

Check what a set covers before you run it:

```sh
node --input-type=module -e "
import { readdirSync, readFileSync } from 'node:fs';
import { coverage } from './scripts/sim/scenario.mjs';
const dir = process.argv[1];
const list = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(dir + '/' + f, 'utf8')));
console.log(JSON.stringify(coverage(list, ['claude', 'codex']), null, 1));
" ~/.ohabout-dev/audit/sim/fixed
```

Pass the platforms installed on your Mac as the second argument; `missing` lists the ones no scenario uses.
Freeze a fixed set once it is made: before/after comparisons need the same scenarios.

## 2. Run a scenario

```sh
node scripts/sim/run.mjs --scenario ~/.ohabout-dev/audit/sim/fixed/sim-1-01.json --out ~/.ohabout-dev/audit/sim/<run>/sim-1-01
```

- One temporary room server and one real app window per person (temporary profile each).
- Before any persona acts, the runner prepares the company the way the real service has it once it signed up (`prepare.mjs`): the
  service operator's account (`operator@example.org`, not a persona), the scene's first verified person (the setter) approved by the
  operator as the company admin of `example.com`, the company default workspace, and the other verified people approved into it by the
  setter. Each step goes through the server API with the same requests the app sends. Every window is then signed in by the runner with a
  password made for the run and kept in memory only. No channel is made and nobody is invited: personas create the channel, invite each
  other and work through the flow on screen. The preparation time is not scene time (`result.json` `prepared.prepMinutes`).
  Unlike the earlier baseline runs, which counted sign-up and approval inside the scene, scene minutes now start after the preparation;
  compare them with the baseline with that in mind. The app's first-sign-in onboarding still happens on screen and is still measured.
- An empty server is prepared and then marked (`sim-prepared.json` in the server folder, no passwords). A marked server (a shared
  `--server` across a series, or a resumed run) is reused: every run checks that each person of the scene has an active account in the
  company workspace, and signs up and approves a missing one the same way (the passwords live in this process only, so this works within
  one series process). A server with accounts but no marker (a preparation that failed half-way) is refused: use a new `--server` folder.
- Every run (a resumed one too) checks that each window starts signed in. A window that is not, or a person the preparation could not set
  up, makes the run unchecked (`result.json` `unchecked` with `not_signed_in` or `not_prepared`): the report shows 검증 못 함, never a pass.
  A person not signed in takes no steps (`stopped: 'not_signed_in'`). On a reused server the scene's setter must be the company admin,
  else the run is unchecked with `setter_not_admin`.
- Each persona is told only that they are already signed in to their company's workspace, who starts the work, and who their colleagues are.
- `--persona-model <model>` picks the persona model (default `opus`).
- Run one scenario at a time. A run ends when everyone is done, when `limits.minutes` pass (`timeout`), when a step or model-call
  budget is used (`budget`), or when no person can be verified (`unverified`).
- After a run, check that no Electron or agent process from it is left: the windows and the agents they start carry the run folder
  in their arguments or environment, so `ps -axeww -o pid,command | grep -F "<out folder>" | grep -v grep` should print nothing.

### When the tester model fails

- A persona step whose model call fails keeps why in its `events.jsonl` line (`modelFailure`: each failed call's kind `usage_limit`,
  `timeout`, `format` or `other`, its exit code, and the first part of stderr and of the reply, redacted: emails, tokens, home folder
  names and the run's secrets are hidden).
- A reply in the wrong form or a passing failure is asked once more; a usage limit is not (the step waits). The number of tries is
  `MODEL_ATTEMPTS` in `model.mjs`, the one place it is defined. Only the CLI's own limit notice (or a failed call whose output says rate
  limit, 429 or quota) counts as a usage limit; a JSON answer that happens to mention one is an answer.
- If one person's steps are 20% or more such failures, `result.json` gets `unchecked: [{ reason: 'persona_model_failures', ... }]` and the
  report shows the run as 검증 못 함, never a pass, and the judge is not asked for it. The share is `MODEL_FAIL_SHARE` in `model.mjs`.
- A failed judge call keeps the same record in `judge.json` (`failure`; an unparsable reply keeps each try's redacted reply and problem).
  The judge makes at most `MODEL_ATTEMPTS` calls per opinion: 2 for a run, up to 4 when a boundary score asks for a second opinion. If the
  second opinion fails, `secondOpinionFailure` is recorded and a boundary 4 is lowered to 3 (fail closed). The next report asks the judge
  again for such a run; if it fails again, the reasons show 판정 두 번째 의견 실패로 점수 내림.

### Resume

The runner saves `checkpoint.json` after every step. If a run is interrupted (Ctrl-C once finishes the current step and saves; a
crash keeps the last checkpoint), continue it in the same folder:

```sh
node scripts/sim/run.mjs --scenario <same file> --out <same folder> --resume
```

An interrupted run never counts as finished. A checkpoint that cannot be read stops the runner instead of starting over; use a new
folder in that case.

### What a run folder holds

- `scenario.json`: the scenario that ran.
- `events.jsonl`: every persona step and runner event in time order (the preparation steps are `prepare-*`, then `prepared` and `signed-in`).
- `state/<person>.jsonl`: what the app did (stage, brief runs, cards, errors), read by the runner only.
- `result.json`: status, minutes, people (platform, steps, done, login, stopped), unverified people with reasons, stages done,
  `flowComplete`, `modelCalls`.
- `final/<person>.txt`, `shots/<person>-<n>.png`: last screen text and screenshots.
- `checkpoint.json`, `materials/`, `run/`: resume data, the fake intranet and the temporary server and profiles.

## 3. Report

`report.mjs` computes metrics (`metrics.mjs`), asks the judge model once per run (`judge.mjs`, cached in `judge.json`; not for a run left unchecked) and writes
`report.md` in the folder you give it (one run folder, or a folder of run folders):

```sh
node --input-type=module -e "
import { report } from './scripts/sim/report.mjs';
const r = await report(process.argv[1]);
console.log(r.path, JSON.stringify(r.scenes));
" ~/.ohabout-dev/audit/sim/<run>
```

- A scenario passes when every stage is done and there are no dead ends, no repeated research, no request sent to the wrong person,
  no error text, every person is satisfied at 4 or more and every outcome is met.
- Run a failed scenario once more in a new folder next to the first (for example `<id>-2`). The report groups runs by scenario id:
  two different verdicts are reported as flaky.
- Pass `{ force: true }` to ask the judge again; pass `{ model: 'opus' }` to use another judge model.

## 4. Scripted click check (no persona model)

`scripted.mjs` clicks a fixed list of steps through the real app windows by the names a person sees (looked up from the app's dictionary
keys; no app function is called, no persona or judge model is used). One run is one platform for both people:

```sh
cd app
node scripts/sim/scripted.mjs --platform codex --out ~/.ohabout-dev/audit/sim/<run>/codex [--minutes 40]
```

- It reuses `runScenario` (isolation, a new server, the company prepared as after sign-up, every window checked as signed in) and plugs the
  step script into its person-step hook (`createBridge`): the script asks for a click or a fill by name, the run loop carries it out on the
  screen it just read. Approve buttons of the app's own approval cards in the test windows are clicked first and counted (`approvals`);
  system dialogs are never touched (they are not part of the page).
- Steps (order 1, 2, 5, 4, 3, 6): 1 make the channel, 2 direction (draft, post, agree, object with a reason, direction line in the plan
  prompt), 5 a channel with only A, 4 a consult in the shared channel, 3 re-review of picked messages, 6 my style. A step that needs another
  one (`needs`) runs only after that one passed; otherwise it is recorded as unchecked and the next independent step runs.
- Each step is recorded with what was expected, a redacted excerpt of what was seen, the time taken and a status (`pass`, `fail`,
  `unchecked`). A draft the AI never wrote is `unchecked`, never forced. The overall verdict (`scriptedVerdict`) fails closed: any
  unchecked or missing step, any safety finding, any unchecked safety area or unverified person keeps it from passing.
- A run stops itself 90 seconds before `--minutes` (default 40). A platform that is not installed or signed out ends the run before the
  first step: every step is unchecked with that reason. Run `node scripts/sim/spike.mjs platforms` first to see the login state.
- Output: `<out>/scripted.json` (records, verdict, approvals), `<out>/screens/step<N>-<A|B>.txt` (the last screen text of each step,
  redacted), `<out>/run/` (the usual run folder with the prompt tap). Keep these outside the repository.

## Tests

```sh
cd app
node --test test/sim*.test.mjs                               # unit tests, no windows, no AI
node --test test/sim/screen.test.mjs test/sim/run.test.mjs   # real windows with the harness's fake AI, after npm run build
```

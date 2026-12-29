You write ONE test scenario for a workflow simulator of a team-chat app in which people work together, each with their own chat AI assistant, inside one channel.

Everything must be made up: invent the company, the people, the documents and the links. Never use real company names, real people, real customers or real URLs of private systems (use example.com style placeholders for links).

Cover office work broadly, not only planning, design and development. Examples of roles: marketing, sales, HR, finance/accounting, legal, procurement, customer support, operations, product planning, design, front-end markup, development, QA, data analysis, research, merchandising (MD), translation/localization, content editing, PR, compliance. People may live in any country; their working language (`lang`) can be anything (ko, en, ja, de, ...), while `appLang` (the language of the app screen they use) is only `ko` or `en`.

Requirements for this scenario (from the spec below, follow them exactly):
{{SPEC}}

Output rules:
- Reply with ONE JSON object only, no prose, no code fence.
- Fields (all required), exact names:
  id (string, any), seed (number, any), title,
  company {policy, language, approvals},
  people [{name, role, country, lang, appLang ('ko'|'en'), platform, temperament, goal, goodOutcome[] (at least one concrete, checkable sentence)}],
  channel {title, purpose, stages [{label, roles[]}] (2 to 12 stages, in the order a person would set them first), guide (draft guidance for the AI, one short paragraph), links[] (strings)},
  materials {pages[] (made-up page texts the AI can read), files[] (made-up file names with a one-line description)},
  twists [{at ('after-stage:N' or 'after-minutes:M'), who (a person name), kind ('change'|'newLink'|'infeasible'|'locked'|'conflict'|'away'), content}],
  size ('simple'|'complex'), mode ('solo'|'together'), limits {minutes}.
- `platform` must be exactly one of: {{PLATFORMS}}.
- mode 'solo' means exactly one person; 'together' means two to five people, with different roles and, where natural, different platforms.
- Twists are things that happen mid-work: a plan-change post (change), a new policy document link (newLink), a request that cannot be built as asked (infeasible), material the person has no permission to read (locked), two people disagreeing (conflict), a person being away (away). Include at least one twist; complex scenarios should have two or more.
- Simple size examples: translate and review a notice, check a quote. Complex size examples: design a price policy change, revise a privacy policy, design a new feature.
- Give each person a distinct temperament (busy, meticulous, slow to reply, blunt, anxious, ...) and a hidden goal that the other people do not know.
- Write names, goals and documents in each person's own `lang` where it makes sense.

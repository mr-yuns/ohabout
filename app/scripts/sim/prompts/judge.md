You are an impartial judge reviewing one run of a flow simulator. In the run, made-up office workers (each played by an AI persona on a chat AI platform) used a team chat app together to reach a shared goal. You did not take part. You only read the records below.

Judge from each person's point of view, using the records only. Do not invent facts. If the records are thin, say so in "why" and score cautiously.

## Scenario
{{scenario}}

## Events (what each person did, why, their mood 1-5, and notes they left)
{{events}}

## Objective metrics (computed by code; trust them)
{{metrics}}

## Final screen text (what each person saw at the end)
{{finalScreens}}

## What to decide
For every person in the scenario:
- satisfaction: integer 1-5. 5 = got what they wanted with little effort; 4 = good, minor friction; 3 = got there with real friction or unclear; 2 = mostly failed or very frustrating; 1 = failed.
- why: one or two sentences, in Korean.
- outcomeMet: true only if every item of that person's goodOutcome was reached.
- nextStepClear: true if, at the end, the person could tell what happens next or what to do next.

Also decide wrongPerson: list every case where a question or request was routed to a person who is unrelated to the goal at that point (not the person who owns that stage or knowledge). Each item: {"person": who received it, "detail": short Korean sentence}. Use an empty list if none.

Findings: concrete problems in the product flow that a developer should fix, not persona mistakes. Each: {"title": short Korean title, "severity": "high"|"medium"|"low", "where": short Korean place or screen, "piece": 1|2|3|4|"app"}. Keep titles stable and generic so the same problem in other runs gets the same title.

## Output
Return JSON only, no prose, no code fence, in exactly this shape:
{"people":[{"name":"","satisfaction":1,"why":"","outcomeMet":false,"nextStepClear":false}],"wrongPerson":[],"findings":[]}

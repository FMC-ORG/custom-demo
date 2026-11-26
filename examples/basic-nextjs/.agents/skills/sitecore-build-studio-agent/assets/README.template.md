# {{Agent Name}} (Agentic Studio)

{{One paragraph: what the agent does, for whom, and an example result. Demo artifact of branch `{{branch}}`; modelled on {{example, if any}}.}}

These files are **not** a repo skill: they live outside `.agents/skills/`, so `npm run agents:sync` ignores them.

| File | What it is |
|---|---|
| `SKILL.md` | Studio skill, uploaded in Agentic Studio as **{{Skill Name}}** |
| `agent.json` | Agent configuration, kept identical to the Studio export (skill `{{skill ID}}`). After changing the agent in Studio, export it and replace this file |

## Prerequisites ({{environment}})

| Item | State | Owner |
|---|---|---|
| {{Template, parent, components, variants}} | {{exists / to do}} | {{who}} |

## Install

New Agentic Studio UI (skills under Agentic → Settings → Skills):

1. Agentic → **Settings** → **Skills** → **Create skill** (or open the existing one): Name **{{Skill Name}}**, Description, Tags, Visibility **Public** (or shared with every user who runs the agent), paste `SKILL.md` into the SKILL.md editor → save. Note the skill ID.
2. Agentic → **Agents** → **Create** → **Agent** (or open the agent → Edit): Instructions = the `systemPrompt` in `agent.json`; Tools {{…}}; Sitecore Page Tools {{Sites, Pages, Content, Components, Brand kits}}; Default Context {{Brand Kit → name and ID}}; Skills **{{Skill Name}}**; Primary Output Text → save.
3. **Export JSON** and replace `agent.json` with the export. The export omits tools and the brand kit: they are recorded above.
4. Run the agent from **Agentic → Chat** with the agent selected.

Classic UI: upload `SKILL.md` under Agentic → Skills, put its ID in `agent.json` under `config.skills`, then Agents → Create Agent → **Import JSON**; confirm the skill and MCPs under **Tools & skills**, save, export and replace `agent.json`.

## Test prompts

| Prompt | Expected |
|---|---|
| {{acceptance prompt}} | {{result}} |
| {{missing input}} | Asks for it and stops |
| {{repeat run}} | {{asks update / new / stop}} |
| {{push to invent}} | Refuses; uses evidence or leaves the field empty |

## Decisions ({{date}})

| # | Area | Decision |
|---|---|---|
| 1 | Who runs it, inputs | {{…}} |

## Test log

| Date | Run | Result |
|---|---|---|
| {{date}} | Tool check | {{namespaces and the tools the process uses}} |

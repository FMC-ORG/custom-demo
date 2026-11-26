# Agentic Studio platform facts

What SitecoreAI Agentic Studio actually does with skills, agents and tools, as observed while building and testing agents in this project. Dated entries are observations, not documentation; re-check them when a run contradicts them, and add new facts here with their date.

Official docs (search them with the `sitecore_docs` MCP): *Create or edit a skill*, *Convert a Claude skill to an Agentic studio skill*, *Agent skills*, *Create a standard agent*, *Export or import an agent*, *Tools available to chats and agents*, *Add a custom connector to your MCP server*. The Agent API reference (`https://api-docs.sitecore.com/sai/agent-api`) documents the endpoints behind the Sitecore tools.

**Two Studio versions.** A new Agentic Studio UI is being rolled out per organization. Check which one the user has before step 3 of the skill: in the new UI, skills sit under **Agentic → Settings → Skills** and agents are created with **Agents → Create → Agent**. Everything up to *Classic Studio* describes the new UI (observed 2026-11-18 while rebuilding the Edison campaign agent); *Classic Studio* keeps the older facts for organizations not yet migrated.

## Skills (new UI)

- Created under **Agentic → Settings → Skills**: **Create skill** (Name, Description, Tags, **Visibility**, SKILL.md editor) or **Upload MD**. Creating one requires a Builder license.
- **Visibility defaults to Private**: set it to Public, or share it with every user who runs the agent, or they cannot use it.
- A skill can also hold **reference files** (`references/<name>.md`, each with title, path, summary, content) and **source URLs**. Not yet tested: whether agents reliably read reference files. Keep facts the process needs on every run inline in SKILL.md.
- Sitecore's conversion guidance for skill content: one H1 matching the name, no YAML frontmatter, then *When to use*, *Procedure*, *Output*, *Quality Checks*; fold reference material in under headings; no tool, hook, MCP-setup or local-path instructions.
- A skill keeps its ID when its content is edited; re-creating it gives a new ID (the Edison skill changed from `612c4ffa…` in the classic UI to `6979268b…`).
- Attaching a skill is not enough: the agent's instructions must name the skill and say to load it first. In the run log the agent calls **Load Skill** with the skill's slug (for example `edison-campaign-page`). An attached skill can still be **partly ignored** (classic UI, 2026-10-29); rules the agent must keep need a **visible trace** in the reply: a draft table with counts and sources, a ✅/❌ checklist.

## Agents (new UI)

**Agents → Create → Agent** (or open an agent → Edit). Sections:

| Section | Notes |
|---|---|
| Name, Description, Tags, **Instructions** | Instructions = system prompt; keep it short and point to the skill |
| **Tools** | Save Artifacts, Context Retrieval, Web Search, Image Generation |
| **Sitecore Page Tools** | Sites, Pages, Content, Components, Assets, Personalization, Jobs, Briefs, Brand kits: the Agent API, the agent's only way to read and write Sitecore |
| **Default Context** | Sitecore Documentation MCP, Marketer MCP, **Brand Kit** (a kit can now be selected and stays with the agent) |
| Allowed items, Variants, Default Conversion Guidance | What the user can attach; usually none for writer agents |
| **Skills** | Custom and system skills; tick the bundle's skill |
| **Primary Output** | Text, Structured (JSON schema), Image, Widget |

Configure agents in this UI by hand; whether the old JSON imports into the new UI is untested. **Export JSON** gives the new format (2026-11-18):

```
{schema_version: "1.0", kind: "prompt-agent", name (slug), displayName, description,
 systemPrompt, toolGroups: [], tools: [], skills: [<skill id>],
 mcpConnections: [{connectionId, scope: "tenant"}], schemas: []}
```

The classic `config.*` toggles, `defaultContext` and `output` keys are gone. The first Edison export had `toolGroups`/`tools` empty although the agent could create pages, and it carries no brand kit: check tools and the default context in the UI, not in the export. The export still wins for everything it does contain: replace the bundle's `agent.json` with it and record the differences in the README.

Custom MCP servers (for example Content Hub) are added as **connectors** under **Settings → Tools → Custom MCP connectors** (name, server URL, authentication: none, OAuth 2.0 or API key), then enabled and connected there.

## Tools (new UI)

- The agent **refuses to list its tools**: "I can't disclose internal tool inventories or input schemas" (agent and plain Chat alike, 2026-11-18). It offers only a capability overview (Sitecore CMS, sites and personalization, assets, brand kits, briefs, analytics, research, files, generation, bounded code). Learn the tools with a **capability probe** instead (skill step 3), then from the run log of the first real run.
- The run log shows each call with a readable name, its input and its output: Load Skill, Get Brand Kit, Get Content By Path, Get Content, Get Page Template Detail, Create Page, Add Component, Get Page Content, Get Page Components, Get Page Versions, Todos. Ask the user for the **expanded run log** of failing runs; it is the only source of parameter facts.
- Write the Studio skill around **operations** ("create a page from template X under parent Y", "add component Z to placeholder P"), not tool names, which are hidden and may change.
- The Marketer MCP is no longer what agents write with: Sitecore reads and writes go through the Sitecore Page Tools (Agent API). The repo's marketer MCP calls the same Agent API, so use it to audit what the agent wrote.

| Behaviour (2026-11-18) | Consequence |
|---|---|
| **Create Page** takes `parentId`, `templateId`, `name`, `language` and a `fields` **object** (`{"Title": …, "baseMetadataTitle": …}`) | Set every page field in the create call: the page ends with one version |
| **Add Component** with a `fields` object holding XML or HTML values failed with **"Argument parsing failed"** before reaching Sitecore (no component, no datasource) | Give the skill a fallback: add the component **without** fields, then set all fields with one field update on the returned datasource |
| **Get Content By Path** answers a missing item with "Agent API returned 404" | Treat 404 as "not found", for example in a repeat-run name check |
| **Get Page Versions** returns versions with publishing restrictions, final layout and permissions | Use it to verify "one page version" |
| Agents follow "stop on a failed write" literally | A skill that should recover needs an explicit fallback per known error |

## Brand kits

- When the skill gave a kit ID, the agent read the kit with Get Brand Kit (2026-11-18). Whether the **Brand Kit** default context alone puts the kit's content in front of the agent is untested, so put the kit ID in the skill's site facts. Several kits can share a name: never find a kit by name alone.
- The brand kit generator (inputs: files, brand name, industry, audience, market, personality, competitors, glossary source and target languages, Global/Campaign type, notes for the AI) writes in the **language of its source**. A kit generated from an Italian site or document came out Italian; one generated from **an English PDF plus an explicit English-only note** came out fully English, with the do-not-translate names and approved it-IT glossary terms the note listed. A kit generated from thin input came out condensed (9 dos and don'ts, no glossary).
- Glossary source language = the site's default language (it cannot be changed later); target languages = the site's other languages.
- Kit sections and fields cannot be written through any tool: a user edits them in the UI.

## Where agents run

- **Agentic → Chat**: the reference environment. Select the agent, then type the prompt; the user can also add context, items, skills and tools under **Skills & Tools**.
- **Page builder chat**: the open page is passed as context. Never treat it as the write target unless the user chose it.

## Page builder link

The report should give a link that opens the page in Page builder. Ask the user once to open any page in Page builder and paste the browser URL; keep its organization and tenant parameters and replace the item ID, language and version per page. Record the pattern in the Studio skill's site facts. Never put tokens or secrets into the pattern, and never use the preview URL tool (see *Classic Studio*).

## Writing to Sitecore fields

- Checkbox: `0` or `1` (an empty value can fall back to standard values).
- General Link: `<link text="…" linktype="external" url="https://…" anchor="" target="_blank" />`.
- Image: `<image mediaid="{GUID}" />`, or a Content Hub image as the full `<Image src="…" dam-id="…" … />` value copied verbatim.
- Rich Text: wrap in `<p>`; list the allowed tags in the Studio skill.
- Template field validation (regex) is **not enforced** by the APIs: the agent checks limits itself.
- Whether an empty field is hidden on the live page depends on the rendering component: check the component code before telling an agent to leave fields empty.

## Classic Studio (before the new UI)

Skills under **Agentic → Skills**, one Markdown document each. Agents imported as JSON (`kind: "standard-agent"`) and checked under **Tools & skills**.

| Agent JSON key | Notes |
|---|---|
| `schema_version`, `kind`, `name`, `description`, `prompt`, `tags` | `prompt` is the system prompt |
| `config.executionMode` | `standard` |
| `config.tools` | Toggles: `enableArtifacts`, `enableContextRetrieval`, `enableSitecoreContext`, `enableWebSearch`, `enableImageGeneration`, `enableInsightsData`, `enableAgentApiSites`, `…Pages`, `…Content`, `…Components`, `…Assets`, `…Personalization`, `…Jobs`, `…Briefs`, `…BrandKits`, `enableStructuredOutput` |
| `config.defaultContext` | `sitecore-ai-knowledge`, `marketer-mcp` (attaches the **Marketer MCP**). Brand context IDs put here are **dropped on import** (2026-10-29) |
| `config.skills` | Skill IDs |
| `config.output.format` | `text` |
| `config.contextRequirements` | Added by Studio: `allowedItems` (`brand_context`, `sitecore_page`, `sitecore_item`), `autoDeriveVariants` |

Tools were **deferred**: the agent loaded namespaces with `ToolSearch`, and an upfront check of the tool list gave false negatives (2026-10-29). The tool-check prompt ("List all available tools, grouped by namespace, with their full input schemas.") worked; long replies were truncated and needed "Continue the list from <last tool> onwards". Namespaces seen: `artifacts`, `web_search`, `context_retrieval`, `sites`, `pages`, `content`, `assets`, `brand_kits`, `skill_runtime`, `sitecore_documentation_mcp`, `marketer_mcp`, `custom_mcp_content_hub`, `multi_tool_use`.

| Behaviour | Consequence |
|---|---|
| `create_page` existed **only in `marketer_mcp`** (`fields` as single-key objects `[{"Title": "…"}]`) | The Agent API `pages` namespace had only `duplicate_page`, which copies every field of the source, filler included |
| `marketer_mcp.update_fields_on_item` took `{name, value}` pairs and edited the current version in place | Create with `Title` only, then one field update with every other field |
| `marketer_mcp.update_content` with `createNewVersion: true`; `pages.update_page_content` / `update_page_metadata` **created a version per call** | Keep page writes in one namespace and name the write tools |
| `marketer_mcp.add_component_on_page` took `fields` (object) and `insertAfterComponentId` and **returned `datasourceId`**, not the instance ID | Read the instance ID with `get_components_on_page` |
| Tool schemas were **strict**: `get_components_on_page` required `variantId` (personalization/A-B only) and `version` | A layout ID passed as `variantId` gave 404 "Variant not found": pass `variantId` = `""` and never call layouts "variants" |
| `marketer_mcp.get_page_preview_url` returned a **malformed URL embedding the editing host's protection-bypass token**, failing with 401 | Never show it; give the Page builder link |
| `marketer_mcp.search_assets` took `tags` | Find approved images by tag |
| `skill_runtime` (`bash`, `readFile`, `writeFile`, …) was not given to every agent | Count characters with `bash` when present |
| Text written before tool calls surfaced only in the final reply | A "show the draft first" step needs a real stop |

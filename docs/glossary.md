# Glossary

## Vocabulary

| Term | Meaning |
| --- | --- |
| Agent definition | The setup a session runs with: name, job description, skills, permission rules, MCP server names, bypass opt-in, model and thinking level. The `agent-definitions` plugin lists them; a plugin contributes some and the user adds or edits others |
| Subagent | A session the agent starts with the `Agent` tool; its text and tool calls nest under that tool call |
| Thread | A run the user starts and drives: an ad-hoc tab or a meta run. The `dia-threads` sidebar list shows them by project |
| Draft | A new thread the user has not sent yet: its target, text and settings, kept until it is sent or discarded. The sidebar's Drafts section lists them (ADR-0083) |
| Routine | A run a `dia-schedules` schedule starts |
| Run | The code term for any of the above (`RunSummary`, `RunSummaryStatus`) |
| Checkout | A project's own directory (`Project.directory`), as opposed to a worktree made from it. `dia-checkout-sync` keeps it at `origin`'s default branch (ADR-0106) |
| Issue adapter | A plugin that registers with `dia-issue-adapters` to list and read a project's issues from one tracker. `dia-github-issues` is the first (ADR-0122) |
| Status bar | The row along the bottom of the dia window that shows entries from `StatusBarItemsSlot` (ADR-0090) |

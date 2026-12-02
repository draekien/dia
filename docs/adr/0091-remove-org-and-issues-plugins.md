---
status: "accepted"
date: 2026-12-03
decision-makers: William Pei
---

# Remove the org and issues plugins, and build threads next

## Context and Problem Statement

`plugins/dia-org` runs an org of hired agents, the Executive assistant, objectives and job titles (ADR-0033, ADR-0071, ADR-0080). `plugins/dia-issues` stores the issues and objectives the org assigns (ADR-0069, ADR-0072). The user is not satisfied with either, and every `api` bump and shared-contract change has to keep both compiling and passing tests. No other plugin imports `dia-org`; only `dia-org` and `dia-example` import `dia-issues`. The work planned on top of them (#39, #41 to #44, #46) has not started. What should dia do with the two plugins while it concentrates on threads?

## Decision Drivers

* Threads (ADR-0081) are the experience dia will build next.
* Code that ships has to compile, pass tests and follow plugin API changes.
* The org can be rebuilt later from git history and the superseded ADRs.

## Considered Options

* Delete `plugins/dia-org` and `plugins/dia-issues`.
* Keep both and set `"load": "manual"` (ADR-0084).
* Add an `experimental` manifest field and a Settings control that keeps experimental plugins off.

## Decision Outcome

Chosen option: "Delete `plugins/dia-org` and `plugins/dia-issues`", because neither plugin is used by the threads experience, and deleting them removes their upkeep.

* `plugins/dia-org` and `plugins/dia-issues` are deleted. `plugins/dia-example` stops using `dia-issues`.
* Plugins that `dia-org` composed but that other plugins also use stay: `dia-agent-definitions`, `dia-run-queue`, `dia-runs`, `dia-inbox`, `dia-run-messaging`, `dia-tools`, `dia-worktrees`.
* The tab owner marker and `SidebarSectionsSlot` (ADR-0081) stay; `dia-creator` uses the owner marker.
* Data the two plugins wrote under the user data directory stays on disk. dia does not read or delete it.
* `docs/prds/org.md`, `docs/plans/2026-10-28-org.md` and the org-only design docs are deleted. Git history keeps them. `docs/glossary.md` keeps its terms that are not about the org or issues.
* ADR-0033, ADR-0034, ADR-0035, ADR-0036, ADR-0053, ADR-0054, ADR-0064, ADR-0071, ADR-0076 and ADR-0080 are superseded by this ADR. ADR-0069, ADR-0072, ADR-0073 and ADR-0081 are amended: their parts about the org and issues no longer apply, and their other parts stay.

### Consequences

* Good, because plugin API changes no longer have to update the org or issues code and tests.
* Good, because the sidebar shows threads and pages that threads use, without Org, Assistant or Issues pages.
* Bad, because tabs that `dia-org` owned stay hidden: the thread list leaves out owned tabs (ADR-0081), and no plugin lists them now.
* Bad, because `dia-runs` `recover` still resumes a stored `dia-org` run whose status is `running` and that has a session id, in a tab no plugin lists. A run stored without a session id is marked interrupted instead.
* Bad, because bringing the org back means restoring it from git history and updating it to the plugin API of that time.

## Pros and Cons of the Options

### Delete `plugins/dia-org` and `plugins/dia-issues`

* Good, because no code remains to maintain.
* Bad, because the user cannot turn the org on without restoring code.

### Keep both and set `"load": "manual"`

* Good, because the user can load the org from Settings › Plugins.
* Bad, because the choice is not saved across restarts (ADR-0084).
* Bad, because the code still has to follow every plugin API change.

### Add an `experimental` manifest field

* Good, because other unfinished plugins could use it.
* Bad, because it needs a manifest field, a stored setting and a Settings control.
* Bad, because the org code still has to follow every plugin API change.

## More Information

Supersedes ADR-0033, ADR-0034, ADR-0035, ADR-0036, ADR-0053, ADR-0054, ADR-0064, ADR-0071, ADR-0076 and ADR-0080. Amends ADR-0069, ADR-0072, ADR-0073 and ADR-0081.

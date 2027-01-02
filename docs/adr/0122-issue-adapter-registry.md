---
status: accepted
date: 2027-01-03
decision-makers: William Pei
---

# Issue adapters register with `dia-issue-adapters`, and a message carries an issue as an `IssueAttachment` snapshot

## Context and Problem Statement

A user wants to read the issues of a project inside dia and start work from one. The issues live in a tracker (GitHub first, others later), and a message to an agent has to carry the issue text. How do trackers plug in, and what does a message carry?

## Decision Drivers

* A second tracker must load beside the first without changing the plugin that shows issues.
* The text the agent receives must equal what the user read before attaching the issue.
* A thread must show the issue as a chip after a reload, with no tracker call.
* A failing tracker must not hide another tracker's issues.

## Considered Options

* A registry plugin, `dia-issue-adapters`, that adapters register with, and an `IssueAttachment` snapshot in the `Attachment` union
* Reading issues inside the agent through its own `gh` access, with a reference in the message
* Expanding the issue to text in the message at send time

## Decision Outcome

Chosen option: "A registry plugin, `dia-issue-adapters`, that adapters register with, and an `IssueAttachment` snapshot in the `Attachment` union", because it follows ADR-0086, needs no change to the plugin that shows issues for a second tracker, and keeps the sent text identical to the text the user read.

* `dia-issue-adapters` provides `IssueAdaptersKey`. An adapter calls `register(ctx, { label, list, get })` in its setup scope; the adapter id is the plugin's name. `list` and `get` never fail: a failure is `Unavailable` with one line for the user, and a directory the adapter does not serve is `NotApplicable`.
* The registry keeps one feed per directory in an `RcMap` (30 s idle release), re-lists every 60 s while subscribed, and clips each issue to 20 comments of 2,000 characters and a 20,000-character body, setting `truncated`.
* `IssueAttachment` joins `ContentAttachment` and `PathAttachment` in the `Attachment` union in `dia-agent-adapters`. It holds the issue snapshot taken when the user attaches it. An agent adapter renders it into message text; `dia-claude-code` appends `issueAttachmentText`.
* `dia-github-issues` is the first adapter. It reads issues with `gh issue list` and `gh issue view` in the project's `origin` repository.
* A later change adds a composer trigger list slot to `dia-chat` for the `#` picker, and the Issues right-panel tab.

### Consequences

* Good, because a second tracker registers without changing `dia-issue-adapters`.
* Good, because a thread's event log keeps the snapshot, so its chip renders after a reload with the adapter unloaded.
* Bad, because a build without `IssueAttachment` cannot decode a stored queue snapshot or event log that holds one. A build with it decodes every older record.
* Bad, because a session restored from the Agent SDK transcript shows the issue as text, not a chip: that transcript stores only the sent text and image blocks.
* Bad, because the closed `Attachment` union names one tracker-independent kind, so the schema sits in `dia-agent-adapters`. A second non-file kind would justify an open `ReferenceAttachment`.

## Pros and Cons of the Options

### A registry plugin with an `IssueAttachment` snapshot

* Good, because sent text equals read text, and no tracker call is needed to draw a chip.
* Bad, because every match on `Attachment` gains an arm.

### A reference in the message, read by the agent

* Good, because the message is short.
* Bad, because it fails where the agent has no `gh` access, and the user cannot see what the agent reads.

### Expand to text at send time

* Good, because it changes no schema.
* Bad, because the transcript shows the whole issue body, not a chip.

## More Information

The design is `docs/designs/issue-adapters.md`.

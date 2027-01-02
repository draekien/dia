---
status: "accepted"
date: 2026-12-09
decision-makers: William Pei
---

# Update the shipped skills in an existing meta repo by a three-way merge, and resolve conflicts in a Creator thread

## Context and Problem Statement

dia ships two skills into the meta repo (ADR-0025): `plugin/skills/building-dia-plugins/SKILL.md` and `plugin/skills/writing-meta-skills/SKILL.md`. Before this decision, `ensureMetaFiles` (`plugins/dia-meta/meta-repo.ts`) wrote each `SKILL.md` only when it was missing, so a meta repo created by an earlier dia never received a changed skill, for example the "Renderer entry" section added with ADR-0099 (issue draekien/dia#313). The user may have edited either file. How does a new shipped copy reach an existing meta repo without losing the user's edits?

## Decision Drivers

* An edit the user made to a shipped skill must survive every dia update.
* A change dia ships must not be dropped silently, including when the user has not yet resolved an earlier conflict.
* Every change to the meta repo stays a reviewable git commit (ADR-0025).
* dia must not commit over the user's uncommitted work.

## Considered Options

* Replace a `SKILL.md` only when the user has not edited it
* dia-owned marker sections inside each `SKILL.md`
* A three-way merge at dia start; a conflict opens a Creator thread (ADR-0088) that the user merges
* A three-way merge at dia start; a conflict is resolved by one model call (`generateText`) and committed

## Decision Outcome

Chosen option: "A three-way merge at dia start; a conflict opens a Creator thread", because it keeps the user's edits, brings every shipped change in, and puts every conflict resolution on a branch the user reviews before merging.

* The base of a merge is the shipped text the meta repo's copy last took in. dia-meta records it in `<dataDir>/shipped-skills.json`, outside the meta repo. For a meta repo created before this decision, the base is the file at the newest non-merge commit authored by `dia <dia@localhost>`.
* `Git` gains `mergeText` (`git merge-file -p`) and `fileAt` (`git show <rev>:<path>`), so `PLUGIN_API_VERSION` became `0.0.55`.
* A clean merge is written and committed as `dia` with `docs: update the built-in meta repo skills`. A copy with uncommitted changes is skipped.
* A conflict starts one Creator thread through `CreatorThreadStarterKey`, exported by dia-creator from `plugins/dia-creator/threads.ts`. dia-meta records the thread's shipped text and starting copy, and starts no further thread for that skill while the copy is unchanged.
* The design is the `update-shipped-meta-skills` design spec (deleted, in git history).

This decision amends ADR-0025: dia writes a shipped `SKILL.md` when it is missing and also merges later shipped copies into it.

### Consequences

* Good, because a user who edited a shipped skill still receives new sections of it.
* Good, because the records stay out of the meta repo's history.
* Bad, because dia cannot tell a merged Creator thread from another edit: after a thread is raised, the first change to that `SKILL.md`, merged thread or not, is taken as the resolution, and dia's change for that version is not merged in. dia logs `Took a changed copy as the resolution` with the skill name, and the thread's branch stays available to merge.
* Bad, because a crash between starting a thread and recording it can start a second thread for the same conflict at the next start.

## Pros and Cons of the Options

### Replace a `SKILL.md` only when the user has not edited it

* Good, because it needs no merge.
* Bad, because a user who edited a skill never receives a later change to it, which is the case issue draekien/dia#313 reports.

### dia-owned marker sections inside each `SKILL.md`

* Good, because dia replaces only its own section, with no merge.
* Bad, because it changes the file format of both skills, and an edit the user makes inside the markers is lost.

### A three-way merge; a conflict opens a Creator thread

* Good, because a clean merge needs no action from the user, and a conflict is resolved on a branch the user reviews.
* Bad, because dia-meta depends on dia-creator providing `CreatorThreadStarterKey`; while it is not provided, a conflict stays queued.

### A three-way merge; a conflict is resolved by one model call

* Good, because it needs no thread.
* Bad, because the model's resolution is committed without the user reviewing it.

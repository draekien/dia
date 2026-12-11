# A skills directory created while followed can emit a skill whose SKILL.md is still empty

**Date:** 2026-12-12

## Context

CI run `48870462143` failed a `plugins/dia-skills/directory.test.ts` test that creates a skill in a missing skills directory and took the first non-empty skill list that `directorySkills` emitted. The list held the skill with `description: ''`.

## Reasoning / Learning

When a missing skills directory is created, `pathChanges` starts a new watch on it and emits once the watch is installed, without `DEBOUNCE`; `directorySkills` reads the skills on that emission. If the read runs after `SKILL.md` is created and before its text is written, it emits the skill with `description: ''`. The write's change event then emits the full skill.

## Implication

A test that waits for a skill created in a missing directory must wait for the expected content (`nextMatching(emitted, hasWrittenSkill)` in `plugins/dia-skills/directory.test.ts`), not for the first non-empty list.

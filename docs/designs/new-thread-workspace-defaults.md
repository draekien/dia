# New-thread workspace defaults

Scope: module (three plugins touched: `dia-worktrees` owns the settings, `dia-threads` gains a per-project settings page, `dia-chat` reads the defaults on the new-thread page and hosts dia's default on its Settings › Threads page). Stacked on PR #358, which adds Settings › Threads.

`dia-worktrees` keeps the user's default workspace for a new thread (the checkout or a worktree, and the branch a worktree starts from) for dia as a whole and for each project, and resolves the default for one project.

## Success criteria (from Understand)

1. With the dia default set to Worktree, a new draft in a project with no override shows `Worktree from <origin/HEAD branch>`.
2. A project override of Checkout makes a new draft in that project show the checkout branch, even when the dia default is Worktree.
3. A project override base `origin/feat/x` makes the draft show `Worktree from origin/feat/x`.
4. A typed dia default base that the project lacks falls back to origin/HEAD (`BranchList.defaultBase`).
5. Flipping the switch or picking a base in a draft still overrides the defaults for that draft only.
6. Settings survive an app restart (stored on the Host).

## User journey

1. Settings › Threads: a "New threads" section below Session details shows **Workspace** (Checkout | Worktree) and **Worktree base** (Repository default (origin/HEAD) | Branch name… with a text field). Choosing Checkout/Worktree or Repository default saves at once. The Branch name field saves on blur or Enter when its trimmed value is non-empty; an empty value on blur and Escape both revert to the saved value.
2. Settings › Projects: each row is now a button. Clicking `skills` shows the project page, breadcrumb `Settings › Projects › skills`, with a "← Projects" button, the directory, and every entry of `ProjectSettingsSlot`. dia-worktrees' entry "New threads" shows the same two rows, each with a first option "Use dia default (<current dia value>)", so the user sees what the project inherits. The base picker lists "Use dia default (…)", "Repository default (origin/HEAD)" and the project's branches (dia-git `ReadBranches`, ordered by `baseChoices`). While branches load, or when `ReadBranches` fails, it lists the saved choice only, with the failure reason under it. A saved name the project lacks stays listed, marked "not in this project". The "New threads" section is not shown for a project with `isGitRepo` false.
3. New thread in `skills`: the composer's workspace control shows the resolved default: the checkout branch, or `Worktree from <base>`.

## Interface

### `plugins/dia-worktrees/calls.ts` (exported via `plugin.json` `exports`)

```ts
export const WORKTREES_PLUGIN = 'dia-worktrees'

/** Start a worktree from the repository's default base (`origin/HEAD`, else the checked-out branch). */
export const RepositoryDefaultBase = Schema.TaggedStruct('RepositoryDefaultBase', {})
/** Start a worktree from branch `name`; a project without that branch uses the repository default. */
export const NamedBase = Schema.TaggedStruct('NamedBase', { name: Schema.Trimmed.check(Schema.isNonEmpty()) })
export const WorktreeBaseSetting = Schema.Union([RepositoryDefaultBase, NamedBase])

/** Where a new thread works by default. */
export const NewThreadWorkspace = Schema.Literals(['Checkout', 'Worktree'])

/** dia's default for every project. */
export const WorkspaceDefaults = Schema.Struct({ workspace: NewThreadWorkspace, base: WorktreeBaseSetting })

/** One project's override; a null field uses dia's default for that field. */
export const ProjectWorkspaceOverride = Schema.Struct({
  workspace: Schema.NullOr(NewThreadWorkspace),
  base: Schema.NullOr(WorktreeBaseSetting)
})

/** Every saved default, with an override for each project that has one. */
export const WorkspaceSettings = Schema.Struct({
  defaults: WorkspaceDefaults,
  projects: Schema.Record(ProjectId, ProjectWorkspaceOverride)
})

export const FollowWorkspaceSettings = Rpc.make('FollowWorkspaceSettings', { payload: {}, success: WorkspaceSettings, stream: true })
export const SetWorkspaceDefaults = Rpc.make('SetWorkspaceDefaults', { payload: { defaults: WorkspaceDefaults } })
/** Saves project `projectId`'s override; an override with both fields null removes it. */
export const SetProjectWorkspaceOverride = Rpc.make('SetProjectWorkspaceOverride', {
  payload: { projectId: ProjectId, override: ProjectWorkspaceOverride }
})
```

`DEFAULT_WORKSPACE_SETTINGS = { defaults: { workspace: 'Checkout', base: RepositoryDefaultBase.make({}) }, projects: {} }` — today's behaviour.

### `plugins/dia-worktrees/workspace-settings.ts` (Host, not exported)

`makeWorkspaceSettings(dataDir)` → `{ follow, setDefaults, setProjectOverride }`, a `SubscriptionRef` over `<dataDir>/settings.json`, shaped like `dia-text-generation/settings.ts`: missing file → defaults (info log), undecodable → defaults (warning), failed write → error log, nothing published. `host.ts` serves the three RPCs from it outside `whenProvided([GitKey])`, so settings work while git is absent.

### `plugins/dia-worktrees/workspace-defaults.ts` (exported, pure)

```ts
/** The worktree a new thread in `projectId` starts with by default, or null to work in the checkout. `base` is the configured branch name, or null for the repository default. The return type is written structurally because `WorktreeStart` lives in `@shared`, which an exported module cannot import; it is assignable to `WorktreeStart`. Each field resolves on its own: `workspace = override.workspace ?? defaults.workspace`, `base = override.base ?? defaults.base`; a project with no entry uses `settings.defaults`. */
export const defaultWorktree = (settings: WorkspaceSettings, projectId: ProjectId): { readonly base: string | null } | null

/** The branch name a worktree in `projectId` starts from by settings (`NamedBase.name` after the same per-field resolution), or null for the repository default. */
export const configuredBase = (settings: WorkspaceSettings, projectId: ProjectId): string | null
```

### `plugins/dia-chat/hooks/use-workspace-settings.ts` (renderer)

`useWorkspaceSettings(): WorkspaceSettings | undefined` reads a module-level `Atom.make(followHost(WORKTREES_PLUGIN, FollowWorkspaceSettings, {}))` with `useAtomValue`. It returns `undefined` until the Host answers, and `DEFAULT_WORKSPACE_SETTINGS` when the Host answers that dia-worktrees is not serving. This is the read pattern of `text-generation-settings.tsx`. dia-worktrees' own settings sections live in `new-thread-settings.tsx` (`WorkspaceDefaultsSection`, `ProjectWorkspaceSection`) and build their atom with `makeWorkspaceSettingsAtom(ctx)`. The project base picker reads branches with `hooks/use-branch-list.ts`.

`plugin.json` gains `"exports": ["calls.ts", "workspace-defaults.ts"]`; both files go into the `include` of `tsconfig.plugin-exports.json` and `tsconfig.web.json` (ADR-0059 and `plugin-exports.test.ts`: an exported module imports only `effect`, `@dia/plugin`, `@dia-plugin/*` and relative files, type imports included, so no atom, `followHost` or `@shared` import lives in one). `calls.ts` imports `ProjectId` from `@dia/plugin`. `DEFAULT_WORKSPACE_SETTINGS` lives in `calls.ts`.

### `plugins/dia-threads/slots.ts`

`Project` is added to the `@dia/plugin` exports (`src/host/plugin-api.ts`) so the exported `slots.ts` can type the prop.

```ts
/** A section of the Settings › Projects › <project> page. */
export interface ProjectSettingsSection extends ListEntryFields {
  readonly component: ComponentType<{ readonly project: Project }>
}
export const ProjectSettingsSlot = ListSlot.make<ProjectSettingsSection>('threads.projectSettings')
```

`ProjectsSettings` takes `SettingsPageProps`; the shown project is `requestedSection` when it names a user project. A `requestedSection` that names no user project (removed since) shows the list and calls `onSectionShown(undefined)`. Clicking a row calls `onSectionShown({ id: projectId, label: displayName })`; "← Projects" calls `onSectionShown(undefined)`.

### `plugins/dia-worktrees/renderer.ts`

Adds `WorkspaceDefaultsSection` to `ThreadsSettingsSectionsSlot`, and `ProjectWorkspaceSection` to `ProjectSettingsSlot`.

### `plugins/dia-chat/slots.ts`

```ts
/** A section of the Settings › Threads page, below Session details. */
export interface ThreadsSettingsSection { readonly id: string; readonly order: number; readonly component: ComponentType }
export const ThreadsSettingsSectionsSlot = ListSlot.make<ThreadsSettingsSection>('chat.threadsSettingsSections')
```

`ThreadsSettingsPage` draws each entry inside a `PluginBoundary`, after Session details.

### Draft (`src/renderer/src/lib/drafts.ts`)

```ts
/** The draft follows the project's default workspace. */
export const DefaultWorkspace = Schema.TaggedStruct('DefaultWorkspace', {})
/** The user picked a workspace in this draft: `worktree` null for the checkout. */
export const ChosenWorkspace = Schema.TaggedStruct('ChosenWorkspace', { worktree: Schema.NullOr(WorktreeStart) })
export const DraftWorkspace = Schema.Union([DefaultWorkspace, ChosenWorkspace])
// Draft: `worktree` is replaced by
workspace: DraftWorkspace.pipe(Schema.withDecodingDefaultType(Effect.succeed(DefaultWorkspace.make({}))))
```

A draft saved before this change has no `workspace` key and decodes as `DefaultWorkspace`; its saved `worktree` key is dropped, so an old draft with Worktree on now follows the project default (agreed in Understand). `emptyDraft` and `pickTarget` set `DefaultWorkspace.make({})`; `WorkspaceMenu.onWorktreeChange` sets `ChosenWorkspace.make({ worktree })`. `chat.tsx`'s `config.worktree` is the tab's `PaneConfig`, not the draft's, and is unchanged.

### New-thread page (`dia-chat`)

- `useBranches(directory | null)` moves from `workspace-menu.tsx` to `plugins/dia-chat/hooks/use-branches.ts` and is called by `NewThreadPage` (null, reading nothing, while the workspace control is not shown); `WorkspaceMenu` takes `branches` and `onBranchesChanged` props instead of reading them. The menu's effect that wrote `defaultBase` into the draft is removed.
- `worktree = !showsWorkspace ? null : draft.workspace._tag === 'ChosenWorkspace' ? draft.workspace.worktree : defaultWorktree(settings, project.projectId)`, so a non-git project or a session without a `WorktreesKey` provider never gets a worktree whatever the defaults say.
- `WorkspaceMenu` takes `configuredBase: string | null` (from `configuredBase(settings, projectId)`). Flipping the switch on calls `onWorktreeChange({ base: configuredBase })`; flipping it off calls `onWorktreeChange(null)`.
- `worktreeBase(worktree, list)` returns `list?.defaultBase ?? null` when `worktree.base` is null; otherwise `worktree.base` when `list` is undefined or lists a branch of that name, else `list.defaultBase`. The label and Send both use it. `sendToProject` resolves once: `sent = worktree === null ? null : { base: worktreeBase(worktree, list) }`, passes `sent` as `CreateTab.worktree`, and saves `ChosenWorkspace.make({ worktree: sent })` in the same `saveDraft` that sets `sentAs`, so the Setup steps condition (`draft.sentAs !== null && worktree !== null`) reads what was sent even if the defaults change afterwards. For a git project the page holds Send (the same `blocked` flag as a missing model) while a `DefaultWorkspace` draft has no settings yet, and while a worktree draft's branch list is `Loading`, so a configured name is always checked against the list and a null base resolves to `defaultBase`. If the list failed to load, Send passes the name unchecked; a project without that branch then fails the create and the page shows its reason, as it does for any create failure.

## Tests

- `workspace-defaults.test.ts`: `defaultWorktree` for no override, a workspace-only override, a base-only override (criteria 1–3).
- `workspace-menu.test.ts`: `worktreeBase` returns a listed name, falls back to `defaultBase` for an unlisted name, keeps the name while the list is unknown, and gives `defaultBase` for a null base (criterion 4).
- `workspace-settings.test.ts`: missing file, undecodable file, write then reopen (criterion 6), override with both fields null removes the entry.
- `drafts` decoding: an old draft with `worktree` and no `workspace` decodes as `DefaultWorkspace`.
- `workspace-menu-default-base.test.tsx` is rewritten: the menu no longer writes the base; it shows the resolved base it is given.
- `projects-settings.test.tsx`: clicking a row shows the project page with a `ProjectSettingsSlot` entry; an unknown section shows the list.
- New-thread page: a draft with `ChosenWorkspace` keeps its choice when the defaults change (criterion 5); with dia default Worktree, a non-git project gets no workspace control and sends `worktree: null`; flipping the switch on in a Checkout-default project with a `NamedBase` setting starts from that name.

No plugin API (`api` in `plugin.json`) or `PROTOCOL_VERSION` bump: the new RPCs are plugin RPCs, not `DiaRpcs`, and `ProjectSettingsSlot` is a dia-threads export.

## Design Rationale

**Settings live in dia-worktrees on the Host.** Worktree creation is that plugin's knowledge; the `settings.json` + `SubscriptionRef` pattern from dia-text-generation is reused. Host storage survives renderer `localStorage` clears (criterion 6).

**Two-variant draft workspace instead of a `chosen` flag.** A flag next to `worktree` would admit `chosen: false, worktree: {…}`, a state with no meaning (Define Errors Out of Existence).

**Override fields are independently nullable.** A project can inherit the workspace and override only the base, matching the per-row "Use dia default" option.

**The resolver does not take the branch list.** Falling back from a missing branch name is the same rule for a chosen and a default base, so it lives in `worktreeBase`, which already turns a base into the branch the menu shows.

**`ProjectSettingsSlot` owned by dia-threads.** The Projects page belongs to dia-threads; worktree settings belong to dia-worktrees. A list slot (ADR-0061) lets the owner of each setting draw it without dia-threads importing dia-worktrees.

## Refinement Record

**Applied (round 1)**
- *Correctness* (major) — the atom needs `followHost`, so it moved out of the pure `workspace-defaults.ts` into `workspace-settings-atom.ts`; the `None` → default mapping and the `plugin.json` `exports` change are stated.
- *Correctness* (major) — `emptyDraft` is listed as a draft constructor; `chat.tsx`'s `config.worktree` named as unaffected.
- *Information Hiding* (minor) — `Schema.Record` keyed by `ProjectId`.
- *Correctness* (minor) — a removed project in `requestedSection` shows the list.
- *Wording* (minor) — old drafts lose their saved `worktree` choice.
- *Tests* (minor) — Tests section added; the auto-fill test is rewritten.

**Applied (round 2)**
- *Correctness / ADR-0059* (blocker) — an exported module cannot import `@dia/renderer-plugin`; the atom moved to `dia-chat/hooks/use-workspace-settings.ts` and dia-worktrees' settings page; `tsconfig.plugin-exports.json` include named.
- *Correctness* (major) — `worktree` stays null when `showsWorkspace` is false.
- *Correctness* (major) — flipping the switch on uses `configuredBase`, replacing the removed auto-fill.
- *Wording* (minor) — the `Atom<WorkspaceSettings>` signature went away with the hook returning `WorkspaceSettings`.
- *Information Hiding* (minor) — per-field resolution stated.
- *Tests* (minor) — `worktreeBase` null-base case stated and tested.

**Applied (round 3)**
- *Correctness / ADR-0059* (blocker) — exported modules cannot import `@shared`, even for types; `ProjectId` comes from `@dia/plugin` and `defaultWorktree` returns a structural type.
- *User journey* (major) — Branch name field save timing stated (blur or Enter, revert on empty or Escape).
- *Correctness* (major) — Send resolves the worktree once and saves it as `ChosenWorkspace` with `sentAs`, so Setup steps and the payload agree.
- *User journey* (minor) — project-page base picker loading, failure, non-git and missing-name cases stated.
- *Correctness* (minor) — a Send before the list loads used the name unchecked. Superseded by `/code-review`: Send is now held until the settings and branch list load.

**Rejected (round 1)**
- *Define Errors Out of Existence* (minor) — make override fields `Schema.optional`. Rejected: `{}` is then as representable as `{ null, null }`; the host's `setProjectOverride` removing an all-null entry is the enforcement, and `defaultWorktree` treats a missing entry and an all-null one the same.

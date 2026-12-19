# Babysit a dia PR

Read this on entering **Babysit**. Every command runs from the repository root. `<n>` is the PR number.

## Wait for CI

`ci` (`.github/workflows/ci.yml`) is the only workflow that runs on a pull request. Its job `test` runs `pnpm typecheck`, `pnpm lint` and `pnpm test` on `windows-latest`. Start the watch as a background command, so the session is re-invoked when it exits:

```sh
gh pr checks <n> --repo draekien/dia --watch --interval 60
```

Exit 0 means every check passed. On a non-zero exit, read the failure:

```sh
gh pr checks <n> --repo draekien/dia --json name,bucket,link
gh run view <run id from the link> --repo draekien/dia --log-failed
```

Decide from the failing step's log whether the failure is in code the branch changed (`git diff --name-only origin/main...HEAD`). Fix and push, then start the watch again.

## Wait for everything else

Once CI has passed, start this as a background command. It exits when the PR's state, merge state, comment count, review count or head commit changes:

```sh
SNAP='[.state,.mergeStateStatus,(.comments|length),(.reviews|length),.headRefOid]|@tsv'
BASE=$(gh pr view <n> --repo draekien/dia --json state,mergeStateStatus,comments,reviews,headRefOid --jq "$SNAP")
while [ "$(gh pr view <n> --repo draekien/dia --json state,mergeStateStatus,comments,reviews,headRefOid --jq "$SNAP")" = "$BASE" ]; do sleep 120; done
gh pr view <n> --repo draekien/dia --json state,mergeStateStatus,comments,reviews,headRefOid --jq "$SNAP"
```

The last line prints the new snapshot. Act on what changed:

| Changed field | Meaning | Next step |
| --- | --- | --- |
| `state` is `MERGED` | the user merged | **Clean up** |
| `state` is `CLOSED` | closed without merging | report it and end the run |
| `mergeStateStatus` is `DIRTY` | conflict with `main` | the conflict rule in **Babysit** |
| `comments` or `reviews` count | a new comment or review | read the threads below |
| `headRefOid` | a new commit was pushed | wait for CI again |

When the background command reaches its time limit, start it again with a fresh `BASE`.

## Read, reply to and resolve review threads

List the threads with their comment IDs:

```sh
gh api graphql -f query='query{repository(owner:"draekien",name:"dia"){pullRequest(number:<n>){reviewThreads(first:50){nodes{id isResolved comments(first:20){nodes{databaseId author{login} path line body}}}}}}}' --jq '.data.repository.pullRequest.reviewThreads.nodes[]|select(.isResolved|not)'
```

Top-level PR comments, outside a thread: `gh pr view <n> --repo draekien/dia --comments`.

Reply in a thread, naming the commit for a fix:

```sh
gh api repos/draekien/dia/pulls/<n>/comments/<databaseId>/replies -f body="Fixed in <sha>."
```

Resolve the thread after the fix is pushed:

```sh
gh api graphql -f query='mutation{resolveReviewThread(input:{threadId:"<thread id>"}){thread{isResolved}}}'
```

Leave a thread open when you disagree with it, and reply with the reasoning instead.

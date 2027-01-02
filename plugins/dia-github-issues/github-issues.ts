import {
  AdapterFound,
  type AdapterIssueLookup,
  type IssueAdapter,
  type IssueListing,
  IssueUnavailable,
  Listed,
  NotApplicable
} from '@dia-plugin/dia-issue-adapters/issue'
import { DateTime, Duration, Effect, Option, Schema, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import { type GithubRepository, parseGithubRemote } from './remote'

/** How long one `gh` or `git` process may run before it is killed and the read is `Unavailable`. */
export const GH_TIMEOUT = Duration.seconds(30)

const FORCE_KILL_AFTER = Duration.seconds(5)
const NOT_SIGNED_IN_EXIT_CODE = 4
const LIST_LIMIT = '100'
const UNKNOWN_AUTHOR = 'unknown'

const Login = Schema.Struct({ login: Schema.String })
const Label = Schema.Struct({ name: Schema.String })

const GhListedIssue = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  labels: Schema.Array(Label),
  createdAt: Schema.DateTimeUtcFromString
})
const decodeListed = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(GhListedIssue)))

const GhComment = Schema.Struct({
  author: Schema.NullOr(Login),
  body: Schema.String,
  createdAt: Schema.DateTimeUtcFromString
})
const GhIssue = Schema.Struct({
  ...GhListedIssue.fields,
  url: Schema.String,
  author: Schema.NullOr(Login),
  body: Schema.String,
  comments: Schema.Array(GhComment)
})
const decodeIssue = Schema.decodeUnknownEffect(Schema.fromJsonString(GhIssue))

interface Output {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

const firstLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '') ?? 'GitHub CLI failed'

const unavailable = (message: string) => IssueUnavailable.make({ message })

const UNEXPECTED_OUTPUT = 'Unexpected GitHub CLI output'

/**
 * The GitHub {@link IssueAdapter}: reads the open issues of a directory's `origin` repository with
 * `gh issue list` and one issue with `gh issue view`, through the platform `ChildProcessSpawner`
 * with `GH_PROMPT_DISABLED=1`. A directory whose `origin` is missing, unparsable or not on
 * `github.com` lists as `NotApplicable`. A process still running after {@link GH_TIMEOUT} is
 * killed and the answer is `Unavailable`.
 */
export const makeGithubIssues = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const run = (
    command: string,
    args: ReadonlyArray<string>,
    cwd: string | undefined
  ): Effect.Effect<Output, string> =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner
          .spawn(
            ChildProcess.make(command, args, {
              ...(cwd === undefined ? {} : { cwd }),
              env: { GH_PROMPT_DISABLED: '1' },
              extendEnv: true,
              forceKillAfter: FORCE_KILL_AFTER
            })
          )
          .pipe(Effect.mapError(() => 'GitHub CLI not found'))
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
            handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
            handle.exitCode
          ],
          { concurrency: 'unbounded' }
        ).pipe(Effect.mapError(() => 'GitHub CLI failed'))
        return { exitCode: Number(exitCode), stdout, stderr } satisfies Output
      })
    ).pipe(
      Effect.timeoutOrElse({
        duration: GH_TIMEOUT,
        orElse: () => Effect.fail('GitHub CLI timed out')
      })
    )

  const repositoryOf = (directory: string): Effect.Effect<Option.Option<GithubRepository>> =>
    run('git', ['-C', directory, 'remote', 'get-url', 'origin'], undefined).pipe(
      Effect.map((output) =>
        output.exitCode === 0 ? parseGithubRemote(output.stdout) : Option.none()
      ),
      Effect.orElseSucceed(() => Option.none())
    )

  const gh = (
    directory: string,
    repository: GithubRepository,
    args: ReadonlyArray<string>
  ): Effect.Effect<string, string> =>
    run('gh', [...args, '-R', `${repository.owner}/${repository.repo}`], directory).pipe(
      Effect.flatMap((output) => {
        if (output.exitCode === 0) return Effect.succeed(output.stdout)
        return Effect.fail(
          output.exitCode === NOT_SIGNED_IN_EXIT_CODE
            ? 'Not signed in to GitHub. Run gh auth login'
            : firstLine(output.stderr)
        )
      })
    )

  const list = (directory: string): Effect.Effect<IssueListing> =>
    Effect.gen(function* () {
      const repository = yield* repositoryOf(directory)
      if (Option.isNone(repository)) return NotApplicable.make({})
      const stdout = yield* gh(directory, repository.value, [
        'issue',
        'list',
        '--state',
        'open',
        '--limit',
        LIST_LIMIT,
        '--json',
        'number,title,labels,createdAt'
      ])
      const issues = yield* decodeListed(stdout).pipe(Effect.mapError(() => UNEXPECTED_OUTPUT))
      return Listed.make({
        issues: issues
          .map((issue) => ({
            id: String(issue.number),
            key: `#${issue.number}`,
            title: issue.title,
            labels: issue.labels.map((label) => label.name),
            createdAt: DateTime.toEpochMillis(issue.createdAt)
          }))
          .sort((a, b) => b.createdAt - a.createdAt)
      })
    }).pipe(Effect.catch((message: string) => Effect.succeed(unavailable(message))))

  const get = (directory: string, id: string): Effect.Effect<AdapterIssueLookup> =>
    Effect.gen(function* () {
      const repository = yield* repositoryOf(directory)
      if (Option.isNone(repository)) {
        return unavailable('This project has no GitHub origin remote')
      }
      const stdout = yield* gh(directory, repository.value, [
        'issue',
        'view',
        id,
        '--json',
        'number,title,labels,createdAt,url,author,body,comments'
      ])
      const issue = yield* decodeIssue(stdout).pipe(Effect.mapError(() => UNEXPECTED_OUTPUT))
      return AdapterFound.make({
        issue: {
          id: String(issue.number),
          key: `#${issue.number}`,
          title: issue.title,
          labels: issue.labels.map((label) => label.name),
          createdAt: DateTime.toEpochMillis(issue.createdAt),
          url: issue.url,
          author: issue.author?.login ?? UNKNOWN_AUTHOR,
          body: issue.body,
          comments: issue.comments.map((comment) => ({
            author: comment.author?.login ?? UNKNOWN_AUTHOR,
            body: comment.body,
            at: DateTime.toEpochMillis(comment.createdAt)
          }))
        }
      })
    }).pipe(Effect.catch((message: string) => Effect.succeed(unavailable(message))))

  return { label: 'GitHub', list, get } satisfies IssueAdapter
})

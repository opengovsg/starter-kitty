# `@opengovsg/logging`

Structured logging for Node.js services, built on [pino](https://getpino.io/).
Every service that uses it writes the same newline-delimited JSON format, with syslog-style levels and field names that match Datadog's defaults.
It also has scoped loggers, typed audit events, a size guard for `context`, and configurable error formatting.

The package reads no environment variables.
Your app passes in all deployment config.

## Install

```sh
pnpm add @opengovsg/logging
```

## Setup

Call `createLogging` once in your app with values from your own environment, and export the result.
Config is fixed when you call it, and it builds one pino instance.
`env`, `service` and `version` are required.
`level` defaults to `info` and `pretty` defaults to `false`.
`createLogging` never throws.

```ts
// src/logger.ts in your app
import { createLogging } from '@opengovsg/logging'

export const createBaseLogger = createLogging({
  // Required. The package has no defaults for deployment identity.
  env: process.env.ENVIRONMENT ?? 'development',
  service: 'widgets-api',
  version: process.env.APP_VERSION ?? '0.0.0',
  // Optional.
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  pretty: process.env.NODE_ENV !== 'production',
})
```

### Trace correlation

You don't need to configure anything in this package for trace correlation.
When dd-trace is running, its log injection (`DD_LOGS_INJECTION`, on by default) adds `dd.trace_id` from the active span to every pino line.
It reads the active span for each line, so it also works in jobs, queue consumers and cron.
Datadog uses that field to link logs to traces.

dd-trace must start before pino loads.
On Node.js 20.6 or later, preload it with:

```sh
node --import dd-trace/initialize.mjs app.js
```

This starts the tracer and registers its ESM loader before this package imports pino.

The optional `traceId` logger option sets a top-level `trace_id`, for log sinks other than Datadog APM that need one.
For an ID minted by a gateway and passed between systems, use `correlationId`.

## Usage

Import your app's factory and create a logger.
There are two kinds, depending on whether you are handling a request:

```ts
import { createBaseLogger } from '~/logger'

// Inside an HTTP handler.
const logger = createBaseLogger({
  path: '/api/widgets',
  source: req.headers.get('x-source'),
  clientIp: req.headers.get('cf-connecting-ip'),
  userAgent: req.headers.get('user-agent'),
})

// `context` keys are written as given. Use snake_case.
logger.info({ message: 'Widget fetched', action: 'getWidget', context: { widget_id: widgetId } })

// Outside a request: startup, background jobs, cron, CLI.
const startupLogger = createBaseLogger.system({ path: 'redis:startup' })
startupLogger.info({ message: 'Redis connected', action: 'boot' })
```

On a request logger, `clientIp` and `userAgent` are required keys, so leaving one out is a type error.
Both accept `string | null | undefined`, so you can pass `headers.get(...)` directly, or `undefined` when you have no value.
Startup code and jobs have no client, so `.system(...)` does not take these keys.

`source`, `traceId`, `clientIp`, `userAgent` and `clientVersion` accept `null`.
A `null` or `undefined` value is left out of the line rather than written as `null`.

## Wire schema

Every line is one flat JSON object with `snake_case` keys, matching [Datadog's](https://docs.datadoghq.com/logs/log_configuration/pipelines/) default attributes.
Each field has one wire name, for example `user_id` and never `uid`, `userId` or `user`.
The TypeScript options are camelCase (`userId`) and the logger converts them.

| Group      | Fields                                                        | Set by                       |
| ---------- | ------------------------------------------------------------- | ---------------------------- |
| Controlled | `timestamp`, `level`, `message`, `action`, `error`, `context` | the logger                   |
| Base       | `env`, `service`, `version`                                   | `createLogging`              |
| Scope      | see below                                                     | `createBaseLogger(...)` call |
| Context    | anything                                                      | your app, inside `context`   |

The scope fields are `path`, `source`, `user_id`, `trace_id`, `correlation_id`, `device_id`, `client_ip`, `user_agent`, `client_version` and `server_version`.
When both `clientVersion` and `serverVersion` are set, the logger also writes `is_latest_version`.

```json
{
  "timestamp": 1782639721123,
  "level": "INFO",
  "message": "Widget fetched",
  "env": "production",
  "service": "widgets-api",
  "version": "1.4.2",
  "path": "/api/widgets",
  "source": "trpc",
  "user_id": "u_1",
  "action": "getWidget",
  "context": { "widget_id": "w_123" }
}
```

- `env`, `service` and `version` are Datadog's unified service tags.
  They are required and have no defaults, so every deployment states its identity explicitly.
- Datadog reads `level` as the log status without a remapper, because `level` is in its default status attribute list.
- `timestamp` is Unix epoch milliseconds as a number.
  The logger does not format it, and your log sink displays it.
- There is no option for extra base fields.
  Host tags such as `region` and `zone` come from the Datadog agent, which keeps the number of top-level fields, and Datadog cost, bounded.

### Message and context

Pass a fixed `message` and put values in fields.
Don't build the message from values.
Business data goes in `context`, and the `message` stays a constant string you can group by.

```ts
// Good
logger.info({ message: 'order created', context: { order_id: orderId } })

// Bad: every order gets its own message, so grouping and search stop working
logger.info({ message: `order ${orderId} created` })
```

The logger does not check `context` keys.
Use `snake_case` to match the rest of the line and Datadog facets.
`action` and `error` are top-level fields, so the types forbid them inside `context`.

If `context` serialises to more than 200,000 bytes of UTF-8, the logger replaces it with a marker.
It then writes a warning with the size, followed by the original JSON split across further warning lines that each stay under the limit, so you can still recover it.
If `context` cannot be serialised, for example because it is circular, the logger replaces it with a marker and writes one error line.
The limit exists because, in testing, lines over 262,118 bytes were split across several lines and became invalid JSON.

### Scoping

`action` is optional and names the current operation.
`scope` sets the action for later lines, and an `action` passed to a single call overrides it.
Each line carries only the most specific action, not a history of parent actions.

```ts
const scoped = logger.scope({ action: 'createUser' })
scoped.info({ message: 'validating', action: 'validateEmail' })
// => action: "validateEmail"
scoped.info({ message: 'saving' })
// => action: "createUser"
```

These methods return a new logger and leave the original unchanged, so they are safe for request scoping:

- `scope({ action, context? })` sets the action and merges `context` into the existing context.
  Unlike `pino.child`, it merges context instead of replacing it.
- `withContext({ context })` merges `context` into the existing context.
- `withBindings({ userId })` sets the top-level `user_id`, for when you learn who the user is partway through a request.
  Unlike `withContext`, the value goes on the top level, where audit events look for the actor.
  The other scope fields, such as `client_ip`, `user_agent` and `path`, stay the same.

These methods change the logger in place and return it, for chaining:

- `setAction({ action })`
- `setContext({ context })`
- `setBindings({ userId })`, the in-place version of `withBindings`.
  The `user_id` stays bound for the rest of the logger's life.

> [!WARNING]
> If you share one logger across concurrent requests, for example as a module-level singleton, the `set*` methods leak action and context from one request into another.
> Use `scope` and `withContext` for per-request changes.
> A leaked `user_id` from `setBindings` attributes audit events to the wrong user, so only call it on a logger created for one request.

## Choosing a level

Ask whether someone needs to act on the line.
Levels follow RFC 5424 (syslog) order.

| Level    | Use when                                                                                                               | Takes `error`? |
| -------- | ---------------------------------------------------------------------------------------------------------------------- | -------------- |
| `error`  | An operation failed and someone probably needs to investigate. May page.                                               | Yes            |
| `warn`   | Something went wrong but was handled, for example by a retry or fallback, and needs no immediate action.               | Optional       |
| `notice` | An important or auditable business event, such as an ownership transfer, a permission change or a login. Not an error. | No             |
| `info`   | A routine, expected event that is part of normal activity, such as a handled request or a record read.                 | No             |
| `debug`  | Detail that is only useful while debugging. Usually off in production.                                                 | No             |

Use `notice` for any event you would later need to answer "who did what to which resource".

`notice` ranks below `warn`, so a configured `level` of `warn` or `error` drops `notice` lines.
Keep the production `level` at `notice` or lower, ship every line to your log sink, and filter there.
Otherwise the logger discards audit lines before they leave the process.

## Error formatting

`warn` and `error` accept any thrown value as `error`.
The logger first converts a thrown string or plain object into an `Error`.
Then the `serializeError` function set on the factory turns it into the `error` field.

The package defines no error classes, and the default `serializeError` does not know about any framework.
It writes `{ ...ownEnumerableProps, kind, message, stack, cause }`, where `kind` (Datadog's `error.kind`) is the error's class name.
Other own properties of the error, such as a tRPC `code`, appear under `error` but don't change `kind`.

To use a framework value as `kind`, such as a tRPC `code` or a NestJS `HttpException` status, pass your own `serializeError` to the factory:

```ts
import { createLogging, serializeError } from '@opengovsg/logging'

export const createBaseLogger = createLogging({
  env,
  service,
  version,
  // Wrap the default and use the tRPC `code` as `kind`.
  serializeError: err => ({ ...serializeError(err), kind: (err as { code?: string }).code ?? err.name }),
})
```

The logger does not read an error's `context` property.
To put error metadata in the top-level `context`, pass it yourself: `logger.error({ error, context: { ... } })`.

## Audit events

`logger.audit` writes compliance audit events, which record who did what to which important resource.
The events come from a fixed list of categories and events, such as authentication, user management and data access.
Each event has a fixed shape:

- The types require each event's mandatory fields.
- The helper reads shared identity (`user_id`, `client_ip`) from the logger's scope.
- Every audit line has `audit: true`, which your log sink can use to route it to immutable storage, plus `category` and `event`.

```ts
const logger = createBaseLogger({
  path: '/login',
  clientIp: req.headers.get('cf-connecting-ip'),
  userAgent: req.headers.get('user-agent'),
})

logger.scope({ action: 'verifyOtp' }).audit.authn.loginSucceeded({
  userId: 'u_1',
  role: 'admin',
  privileged: true,
  username: 'jane',
  sessionId: 's_1',
})
```

This writes the following line (base fields and `timestamp` left out):

```json
{
  "level": "NOTICE",
  "message": "Login succeeded",
  "audit": true,
  "category": "authn",
  "event": "loginSucceeded",
  "action": "verifyOtp",
  "path": "/login",
  "user_id": "u_1",
  "client_ip": "1.2.3.4",
  "user_agent": "Mozilla/5.0 ...",
  "context": { "role": "admin", "privileged": true, "username": "jane", "session_id": "s_1" }
}
```

- You call `logger.audit.<category>.<event>(input)`.
  The method path matches the `category` and `event` values on the line.
- Shared fields go on the top level: `userId` becomes `user_id`, not `context.user_id`.
  Event-specific fields go in `context` with `snake_case` keys.
- Each event has a fixed level, either `notice` or `warn`.
  Most events are `notice`, and handled security denials are `warn`.
  No audit event is `error`, because an audit event does not mean an operation failed.
  Keep the production `level` at `notice` or lower so audit lines are not dropped (see [Choosing a level](#choosing-a-level)).
- `audit` exists only on the server `Logger`, not on `BasicLogger`, so shared and browser code cannot write audit events.
  The logger builds it on first use, so requests that write no audit events pay nothing.
- No event has a field for passwords, raw tokens or raw API keys.
  Open fields (`context`, `params`, `filters`, `oldValue`, `newValue`) and free text such as a failed login's `username` log whatever you pass, which can include a password typed into the wrong box, so clean those values before passing them.
  Identifiers that may be personal data, such as `user_id` and `username`, are logged as is, and the log sink should mask them.
- If an event needs a scope field such as `user_id`, `client_ip` or `user_agent` and the logger does not have it, the logger still writes the event, plus a `warn` line `"Audit event missing required scope field"`.
  If you learn the user after creating the logger, for example on self-signup, bind them with `withBindings({ userId })`.
- A `.system(...)` logger has no client, so its audit events don't need `client_ip` or `user_agent`.
  They still need an actor.
  A background job binds its own name as the actor, for example `createBaseLogger.system({ path: 'jobs/feed' }).withBindings({ userId: 'metrics-feed' })` ([ADR-0011](../../docs/adr/0011-system-loggers-audit-without-a-client.md)).

[ADR-0007](../../docs/adr/0007-fixed-shape-audit-helpers.md) explains the design.

Every event also accepts `context?`, which merges extra fields into `context`, and `messageOverride?`, which replaces the event's default message.
The tables below leave these two out.

### `authn`: authentication and sessions

| Event               | Level    | Required fields                                                                   |
| ------------------- | -------- | --------------------------------------------------------------------------------- |
| `loginSucceeded`    | `notice` | `userId`, `role`, `privileged` _(optional: `username`, `sessionId`)_              |
| `loginFailed`       | `notice` | `username`, `reason`, `attemptCount`, `privileged` _(optional: `userId`, `role`)_ |
| `sessionCreated`    | `notice` | `userId`, `sessionId`                                                             |
| `sessionTerminated` | `notice` | `userId`, `sessionId`, `reason`                                                   |
| `sessionTimedOut`   | `notice` | `userId`, `sessionId`                                                             |
| `tokenReused`       | `warn`   | `tokenId` _(optional: `sessionId`)_                                               |

### `userManagement`: users and permissions

These events act on a target account, `targetUserId`, written as `context.target_user_id`.
The target is usually a different user from the actor, which is the scope's `user_id`.
Log which fields or roles changed and the IDs involved, never the values.

| Event                | Level    | Required fields                        |
| -------------------- | -------- | -------------------------------------- |
| `accountCreated`     | `notice` | `targetUserId`                         |
| `accountModified`    | `notice` | `targetUserId`, `changedFields`        |
| `accountDeactivated` | `notice` | `targetUserId` _(optional: `reason`)_  |
| `accountDeleted`     | `notice` | `targetUserId`                         |
| `roleChanged`        | `notice` | `targetUserId`, `oldRoles`, `newRoles` |
| `mfaSettingChanged`  | `notice` | `targetUserId`, `change`               |
| `apiKeyChanged`      | `notice` | `targetUserId`, `keyId`, `action`      |
| `passwordReset`      | `notice` | `targetUserId`, `initiatedBy`          |

### `dataAccess`: reads, downloads and exports

These events need `user_id` and `client_ip` in the scope.
Log what was accessed, such as the resource type, ID and classification, never the data itself.

| Event              | Level    | Required fields                                                                            |
| ------------------ | -------- | ------------------------------------------------------------------------------------------ |
| `dataAccessed`     | `notice` | `resourceType`, `resourceId`, `accessType`, `classification`                               |
| `recordDownloaded` | `notice` | `resourceId`, `classification`, `sizeBytes`, `method` _(optional: `resourceType`, `role`)_ |
| `bulkExported`     | `notice` | `destination`, `classification`, `recordCount` _(optional: `filters`)_                     |

### `configChange`: application and security settings

These events need `user_id` and `client_ip` in the scope.
Log what changed, and the old and new values only when they are not sensitive.
Never log secrets.

| Event                   | Level    | Required fields                                              |
| ----------------------- | -------- | ------------------------------------------------------------ |
| `securityConfigChanged` | `notice` | `setting` _(optional: `oldValue`, `newValue`)_               |
| `policyChanged`         | `notice` | `policyType` _(optional: `summary`, `oldValue`, `newValue`)_ |

### `apiUsage`: API tokens and sensitive endpoints

API calls often use a machine token with no signed-in user, so `userId` is optional on every event.
Pass it only for a key that belongs to a user.
Each event still requires a `tokenId` or `keyId`, so every line names who made the call.

There are no anomaly or abuse events, because the app cannot tell at log time that a call is unusual.
Detect that in your log sink or SIEM from these lines.

| Event                       | Level    | Required fields                                                |
| --------------------------- | -------- | -------------------------------------------------------------- |
| `tokenIssued`               | `notice` | `tokenId` _(optional: `userId`, `scopes`)_                     |
| `tokenRefreshed`            | `notice` | `tokenId` _(optional: `userId`)_                               |
| `tokenInvalidated`          | `notice` | `tokenId`, `reason` _(optional: `userId`)_                     |
| `sensitiveEndpointAccessed` | `notice` | `endpoint`, `method`, `keyId` _(optional: `userId`, `params`)_ |

### `failures`: handled security denials

These events record security checks that blocked something.
They are `warn` because the check worked.
Log application errors with `logger.error()`, not here.

| Event                       | Level  | Required fields                                                |
| --------------------------- | ------ | -------------------------------------------------------------- |
| `accessDenied`              | `warn` | `resource`, `reason` _(optional: `userId`, `attemptedAction`)_ |
| `privilegeEscalationDenied` | `warn` | `attemptedRole`, `reason` _(optional: `targetUserId`)_         |
| `sensitiveActionBlocked`    | `warn` | `blockedAction`, `reason`                                      |

### `resource`: creating, changing and deleting records

These events cover changes to business records such as forms, projects and documents.
Use `dataAccess` for reads and exports, and `userManagement` for user accounts.
These events need `user_id` and `client_ip` in the scope.
Log the resource type, ID and the names of changed fields, never the contents.

| Event                  | Level    | Required fields                                                                    |
| ---------------------- | -------- | ---------------------------------------------------------------------------------- |
| `created`              | `notice` | `resourceType`, `resourceId`                                                       |
| `updated`              | `notice` | `resourceType`, `resourceId`, `changedFields`                                      |
| `deleted`              | `notice` | `resourceType`, `resourceId` _(optional: `reason`)_                                |
| `ownershipTransferred` | `notice` | `resourceType`, `resourceId`, `fromOwnerId`, `toOwnerId` _(optional: `ownerType`)_ |

## API reference

The generated API reference is on the [documentation site](https://kit.open.gov.sg/api/).

# @opengovsg/starter-kitty-logging

## 0.6.1

### Patch Changes

- [#113](https://github.com/opengovsg/starter-kitty/pull/113) [`a5196cd`](https://github.com/opengovsg/starter-kitty/commit/a5196cddb87788b386208750b79c2ced06bae283) Thanks [@karrui](https://github.com/karrui)! - fix(logging): measure the context guard in UTF-8 bytes

  The context guard compared the serialised context's UTF-16 length with the 200,000 cap, but log lines are written as UTF-8. Multi-byte text such as CJK could pass the guard at about 3x the cap and get split by the transport. The guard now measures UTF-8 bytes. Each "Removed context" chunk also stays within the cap after it is re-escaped, and the chunks still reconstruct the original.

## 0.6.0

### Minor Changes

- [#109](https://github.com/opengovsg/starter-kitty/pull/109) [`a1ebeb8`](https://github.com/opengovsg/starter-kitty/commit/a1ebeb8f7601ee5de91e72b9c3b6e7f270fb8d05) Thanks [@karrui](https://github.com/karrui)! - Audit events on a `.system(...)` logger no longer require `client_ip` or `user_agent`, which a request-less logger cannot have. They still require `user_id`: bind the system actor with `withBindings({ userId })`. Request loggers are unchanged. See ADR-0011.

## 0.5.1

### Patch Changes

- [#90](https://github.com/opengovsg/starter-kitty/pull/90) [`fa61d99`](https://github.com/opengovsg/starter-kitty/commit/fa61d9917399b0fa4e9c83de6402c95b9721eb12) Thanks [@dextertanyj](https://github.com/dextertanyj)! - Instantiate Pino through its default export so dd-trace log injection works in ESM applications.

## 0.5.0

### Minor Changes

- [#81](https://github.com/opengovsg/starter-kitty/pull/81) [`ffe374b`](https://github.com/opengovsg/starter-kitty/commit/ffe374b877840bd4d28ba48f0a238a752a858173) Thanks [@karrui](https://github.com/karrui)! - `traceId` is now optional on request loggers (`LoggerOptions`).
  Trace correlation should come from dd-trace log injection (`DD_LOGS_INJECTION`, on by default), which stamps `dd.trace_id` from the active span onto every line - resolved per line, so it also works across jobs, queues, and cron, where no request headers exist.
  Passing `traceId` still binds a root `trace_id` for non-APM sinks; existing callers are unaffected.

## 0.4.0

### Minor Changes

- [#78](https://github.com/opengovsg/starter-kitty/pull/78) [`f13df7c`](https://github.com/opengovsg/starter-kitty/commit/f13df7c240882574893174db5a5aa14ebdd70d66) Thanks [@karrui](https://github.com/karrui)! - Make `userId` optional across the `apiUsage` audit group. These events run on
  machine/bearer-token requests that often have no authenticated user, so
  requiring `user_id` in scope emitted a spurious "missing required scope field"
  diagnostic. `user_id` is now optional throughout - dropped from `requiredScope`
  and promoted from the payload only when supplied (for a user-bound key).

  Each event still carries a required non-user principal so no API-usage line is
  anonymous: `tokenId` on the token lifecycle events, and a new required `keyId`
  (the API credential id, emitted as `context.key_id`) on
  `sensitiveEndpointAccessed`.

  Breaking for existing callers: `sensitiveEndpointAccessed` now requires a
  `keyId` argument. `tokenIssued`'s `userId` changes from required to optional
  (a safe widening).

## 0.3.0

### Minor Changes

- [#76](https://github.com/opengovsg/starter-kitty/pull/76) [`446d796`](https://github.com/opengovsg/starter-kitty/commit/446d796ae64f05b825f86dad1b925e0f6f7c2b23) Thanks [@karrui](https://github.com/karrui)! - Add `Logger.withBindings({ userId })` and `Logger.setBindings({ userId })` to
  bind the acting user at the root of an existing logger - for identity learned
  mid-request (e.g. self-signup), so actor-scoped audit events attribute the
  actor instead of warning. `withBindings` returns a new logger; `setBindings`
  mutates in place, so the actor persists for the rest of the logger's lifecycle.

## 0.2.0

### Minor Changes

- [#74](https://github.com/opengovsg/starter-kitty/pull/74) [`ed16afe`](https://github.com/opengovsg/starter-kitty/commit/ed16afefce63ef4e84e7e63e349a2598a5a454c3) Thanks [@karrui](https://github.com/karrui)! - Promote `userId` to the canonical `user_id` facet on `sessionCreated` and
  `sessionTerminated`, aligning them with their sibling `sessionTimedOut`. These
  session events establish or operate on the bound identity, so `user_id` cannot
  be assumed present in request scope: `sessionCreated` is the very call that
  binds it, and termination may run outside a request (admin revoke, sweep).
  Identity is therefore payload-borne - `userId` is now a required input field,
  promoted to `user_id`, and only `client_ip` is required in scope.

  Breaking for existing callers: `sessionCreated` and `sessionTerminated` now
  require a `userId` argument.

## 0.1.1

### Patch Changes

- [#71](https://github.com/opengovsg/starter-kitty/pull/71) [`b7891dd`](https://github.com/opengovsg/starter-kitty/commit/b7891dd490a1120fa0cd93bd8bccfaadadcd9594) Thanks [@karrui](https://github.com/karrui)! - Merge the logger's scoped context into audit lines

  `logger.scope({ context }).audit.*({ context })` now merges the scoped context
  into the emitted audit line (low to high: scoped, event fields, per-call),
  instead of dropping it. The merged context passes the same Context guard as a
  routine line. See ADR-0008.

## 0.1.0

### Minor Changes

- [#64](https://github.com/opengovsg/starter-kitty/pull/64) [`b347b81`](https://github.com/opengovsg/starter-kitty/commit/b347b814bc2108f8c6b68337c5f377a5530e94e6) Thanks [@karrui](https://github.com/karrui)! - Add the `apiUsage` audit category — `logger.audit.apiUsage.*`: `tokenIssued`,
  `tokenRefreshed`, `tokenInvalidated`, and `sensitiveEndpointAccessed`. Token
  identifiers are references, never the token value. Anomaly/abuse detection is
  deliberately excluded — that is a sink/SIEM concern over these lines, not
  something the app knows at log time.

- [#63](https://github.com/opengovsg/starter-kitty/pull/63) [`c8cd4a6`](https://github.com/opengovsg/starter-kitty/commit/c8cd4a6c2c520ecb81721dd8298120b52fd2ec9b) Thanks [@karrui](https://github.com/karrui)! - Add the `configChange` audit category — `logger.audit.configChange.*`:
  `securityConfigChanged` and `policyChanged` (the org-level policy changes —
  ACLs, retention, logging, password/access policy — deferred from
  `userManagement`). Admin actions: the actor (`user_id`) and `client_ip` are
  read from scope; events log the setting/policy and non-sensitive old/new values.

- [#62](https://github.com/opengovsg/starter-kitty/pull/62) [`c9f8cdb`](https://github.com/opengovsg/starter-kitty/commit/c9f8cdb623fee421ac7de03e918b5bce7a5f58dd) Thanks [@karrui](https://github.com/karrui)! - Add the `dataAccess` audit category — `logger.audit.dataAccess.*`:
  `dataAccessed`, `recordDownloaded`, and `bulkExported`. Downstream events — the
  actor (`user_id`) and `client_ip` are read from scope. They log _what_ was
  accessed (resource type/id, classification, size, export destination/filters),
  never the data itself; the data "action taken" is named `accessType` to avoid
  clashing with the Controlled `action` field.

- [#65](https://github.com/opengovsg/starter-kitty/pull/65) [`11d7e20`](https://github.com/opengovsg/starter-kitty/commit/11d7e20addedb38deab861c992694b3aca3682b6) Thanks [@karrui](https://github.com/karrui)! - Add the `failures` audit category — `logger.audit.failures.*`: `accessDenied`,
  `privilegeEscalationDenied`, and `sensitiveActionBlocked`. These are _handled_,
  security-relevant denials and fire at `warn` (the control worked).
  `accessDenied` may be unauthenticated, so its actor is optional. Application
  _errors_ still go through the base `error()`, and anomaly detection remains a
  sink concern.

- [#61](https://github.com/opengovsg/starter-kitty/pull/61) [`da9e13e`](https://github.com/opengovsg/starter-kitty/commit/da9e13e17fcc7982171aa9c61b0854559bc7b35b) Thanks [@karrui](https://github.com/karrui)! - Add the fixed-shape **audit helper layer** — `logger.audit.<category>.<event>`
  (ADR-0006) — with the first two categories, `authn` and `userManagement`. Each
  event has a type-enforced shape, stamps the Controlled `audit`/`category`/`event`
  wire fields, separates actor (scope `user_id`) from target
  (`context.target_user_id`), fires at a per-event `notice`/`warn`, and performs no
  value transformation (secrets are unrepresentable; PII is a sink concern). Each
  event's default message can be overridden via `messageOverride`. `.audit` is on
  the server `Logger` only (not `BasicLogger`), built lazily.

- [#66](https://github.com/opengovsg/starter-kitty/pull/66) [`4a8bb2b`](https://github.com/opengovsg/starter-kitty/commit/4a8bb2b043c7f3cbd7722c3ee037484d548b4788) Thanks [@karrui](https://github.com/karrui)! - Add the `resource` audit category — `logger.audit.resource.*`: `created`,
  `updated`, `deleted`, and `ownershipTransferred`. This is the **mutation** side
  of generic business entities (forms, projects, documents, …), complementing
  `dataAccess` (read/export) and `userManagement` (accounts). Downstream actions:
  the actor (`user_id`) and `client_ip` are scope-read; `ownershipTransferred`
  records the previous/new owner as `context.from_owner_id`/`to_owner_id` (owners
  are generic — user, team, org — not necessarily users) while the top-level
  `user_id` stays the actor who performed it. Logs field names on update, never
  values.

- [#58](https://github.com/opengovsg/starter-kitty/pull/58) [`439883a`](https://github.com/opengovsg/starter-kitty/commit/439883abc2b19254c77f171583157fef5d93b699) Thanks [@karrui](https://github.com/karrui)! - Add `@opengovsg/starter-kitty-logging`: a framework-agnostic structured logging
  core built on pino. It standardises a flat, Datadog-aligned newline-delimited
  JSON wire schema (custom syslog levels, the `env`/`service`/`version` unified-
  tagging trio), a scoped logger with a per-line `action` and contextual metadata,
  an oversized-context guard, and pluggable error serialisation — a
  framework-neutral default (`serializeError`) overridable per factory via
  `LoggingConfig.serializeError`.

  The package reads zero environment variables. Call `createLogging({ env, service,
version, level?, pretty? })` once at boot — `env`, `service`, and `version` are
  required (deployment identity must be explicit) — and re-export the returned
  **immutable** factory. Construct request loggers from it (client identity
  required) or `factory.system(...)` for request-less contexts (startup, jobs,
  cron). The public type is the `Logger` interface; the implementation is internal.

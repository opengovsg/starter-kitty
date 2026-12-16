# `@opengovsg/validators`

[zod](https://zod.dev/) validators for user input that commonly leads to path traversal, open redirects, XSS and SSRF.
Each validator has its own subpath export, so you import only what you use.

## Install

```sh
pnpm add @opengovsg/validators zod
```

`zod` (`^3.25.0 || ^4.0.0`) is a peer dependency, so the package uses your app's copy.

| Import path                                | Exports                                              | Runs in          |
| ------------------------------------------ | ---------------------------------------------------- | ---------------- |
| `@opengovsg/validators/path`               | `createPathSchema`                                   | Node.js          |
| `@opengovsg/validators/email`              | `createEmailSchema`                                  | Node.js, browser |
| `@opengovsg/validators/url`                | `UrlValidator`, `RelUrlValidator`, `createUrlSchema` | Node.js, browser |
| `@opengovsg/validators/webhook-url`        | `webhookUrlSchema`                                   | Node.js, browser |
| `@opengovsg/validators/server/webhook-url` | `WebhookUrlValidator`                                | Node.js only     |

The root entry `@opengovsg/validators` re-exports everything except `WebhookUrlValidator`.

## Path validation

```ts
import { createPathSchema } from '@opengovsg/validators/path'
import { z } from 'zod'

const pathSchema = createPathSchema({ basePath: '/app/content' })

const contentSubmissionSchema = z.object({
  fullPermalink: pathSchema,
  title: z.string(),
})
```

The schema resolves `fullPermalink` against the Node.js process's working directory and rejects it unless the result is inside `/app/content`.
A sibling that shares the prefix, such as `/app/content-private`, is rejected.
The parsed value is the resolved absolute path.

## Email validation

```ts
import { createEmailSchema } from '@opengovsg/validators/email'
import { z } from 'zod'

const emailSchema = createEmailSchema({ domains: [{ domain: 'gov.sg', includeSubdomains: true }] })

const formSchema = z.object({
  name: z.string(),
  email: emailSchema,
})
```

`email` must be a valid address on `gov.sg` or one of its subdomains.
Omit `domains` to accept any domain.

## URL validation

`UrlValidator` checks a URL against an allowlist of protocols and hosts.
Use it for redirect targets and other URLs your app navigates to.

```ts
import { UrlValidator } from '@opengovsg/validators/url'

const validator = new UrlValidator({
  whitelist: {
    protocols: ['https'],
    hosts: ['open.gov.sg'],
  },
})

validator.parse(userSuppliedRedirectUrl) // returns a URL, or throws UrlValidationError
validator.parse(userSuppliedRedirectUrl, 'https://open.gov.sg/home') // returns the fallback instead of throwing
```

Relative URLs are invalid unless you also set `baseOrigin`, for example `baseOrigin: 'https://open.gov.sg'`.
The fallback goes through the same validation, so it must also pass the allowlist.

Without options, the validator allows `http` and `https` URLs to any host.
Always pass `hosts` when validating redirects, or the validator will not stop open redirects.
By default the path may only contain letters, digits, `.`, `-`, `_` and `/`.
Change this with `whitelist.allowedCharactersInPath`, and pass an empty string to allow any character.
The validator also rejects paths that start with `//` and Next.js dynamic route paths such as `/[id]`.

`RelUrlValidator` validates a relative post-login redirect against the current origin:

```ts
import { RelUrlValidator } from '@opengovsg/validators/url'

const validator = new RelUrlValidator(window.location.origin)
window.location.pathname = validator.parsePathname(redirectUrl, '/home') // '/home' if redirectUrl is invalid
```

`createUrlSchema(options)` takes the same options as `UrlValidator` and returns a zod schema you can compose into a larger schema.

To tell validation failures apart from other errors, check `error.name === 'UrlValidationError'`.
The error classes are exported as types only, so `instanceof` does not work against them.

## Webhook URL validation

`WebhookUrlValidator` protects outbound requests to user-supplied URLs, such as webhook destinations.
`UrlValidator` allows only hosts you list.
`WebhookUrlValidator` instead allows any public host and blocks private and internal network targets.

Validate a webhook URL in two places: when the user saves it, and every time your server sends to it.

`webhookUrlSchema` is a synchronous check that works in the browser and on the server, so you can use it for form feedback.
`WebhookUrlValidator` resolves DNS with `node:dns/promises`, so it lives under the `/server/webhook-url` subpath.
Import it only from server code, since browser and edge bundles cannot include it.

### 1. When the URL is saved

Use `webhookUrlSchema` wherever your app accepts a webhook URL, so an obviously unsafe URL never reaches storage:

```ts
import { webhookUrlSchema } from '@opengovsg/validators/webhook-url'
import { z } from 'zod'

const saveWebhookConfigSchema = z.object({
  url: webhookUrlSchema,
  events: z.array(z.string()),
})

export const saveWebhookConfig = async (input: unknown) => {
  const { url, events } = saveWebhookConfigSchema.parse(input) // throws ZodError for a blocked URL
  await db.webhookConfig.upsert({ url: url.href, events })
}
```

The schema accepts only `http` and `https` URLs whose host is a domain name.
It rejects every IP literal, public or private, including IPv6, IPv4-mapped IPv6, and decimal, octal or hex IPv4 encodings.
It also rejects `localhost`, `*.localhost` (RFC 6761) and single-label hostnames.

The schema cannot catch a domain that resolves to a private address.
For example, `metadata.google.internal` is a valid domain that resolves to the cloud metadata address `169.254.169.254`.
The send-time check in step 2 catches these.

On the server without zod, `new WebhookUrlValidator().validate(rawUrl)` runs the same check and returns a `URL` or throws `WebhookUrlValidationError`.

### 2. When sending a webhook

Use `WebhookUrlValidator.fetch` to deliver every event.
Each call repeats the synchronous checks, resolves the hostname, and rejects the request if any resolved A or AAAA record is a blocked address.
This catches a hostname that resolved to a public address when saved but resolves to an internal one now.
Blocked addresses are the IANA special-purpose ranges, such as private, loopback, link-local, carrier-grade NAT, multicast and documentation ranges.
IPv6 ranges that embed an IPv4 address, such as 6to4 and Teredo, are blocked whole.
Addresses under the well-known NAT64 prefix `64:ff9b::/96` are checked by their embedded IPv4 address, so DNS64 on IPv6-only hosts keeps working.
`fetch` then sends the request with `redirect: 'error'`, so it never follows a redirect.

```ts
import { WebhookUrlValidator } from '@opengovsg/validators/server/webhook-url'

const webhookValidator = new WebhookUrlValidator()

export const sendWebhook = async (config: { url: string; events: string[] }, payload: unknown) => {
  try {
    const response = await webhookValidator.fetch(config.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      // The destination rejected the request. Apply your usual retry and backoff.
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'WebhookUrlValidationError') {
      // The URL now resolves to a blocked address, or the destination redirected.
      // Don't retry. Disable the webhook or ask the user for the final destination URL.
    }
    throw error
  }
}
```

`fetch` enforces the protection on every delivery, so the save-time check in step 1 only gives earlier feedback.
A redirect response throws `WebhookUrlValidationError`, which asks for the final destination URL.

`fetch` does not pin the connection to the IP it checked.
The request resolves the hostname again when it connects, so a DNS server that returns a public address for the check and an internal one for the connection can still get through.
If attacker-controlled DNS is in your threat model, send webhook traffic through an egress proxy that enforces the blocklist on the connection itself.

Check `error.name === 'WebhookUrlValidationError'` rather than using `instanceof`, because the error class is exported as a type only.

### Using a different HTTP client

Use `WebhookUrlValidator.fetch` unless you need another client, for example for retries, streaming, or an existing wrapper with its own interceptors.
In that case, call `validateAsync` to run the same checks and then send the request yourself:

```ts
import ky from 'ky'

const validatedUrl = await webhookValidator.validateAsync(config.url)
const response = await ky.post(validatedUrl, { json: payload, redirect: 'error' })
```

Your client must then reject redirects itself.
`ky` passes `redirect: 'error'` through to `fetch`, as above.
`axios` follows redirects by default and needs `maxRedirects: 0` to stop.
Check your client's behaviour rather than assuming it matches `fetch`.

## API reference

The generated API reference is on the [documentation site](https://kit.open.gov.sg/api/).

---
'@opengovsg/rate-limit': patch
---

fix(rate-limit): isolate limiter windows and bucket IP actors by /64

- Redis keys now include the window: `rate-limit:<prefix>:<points>:<duration>:` and `rate-limit-burst:<prefix>:<points>:<duration>:`. Before this, two limiters from the same factory with no explicit `prefix` shared one counter, so the shorter window kept resetting the stricter one. Existing counters start fresh after the upgrade.
- `createLocalRateLimiter` now normalizes an `actor` that parses as an IP address, the same way the global limiter does: IPv4 per address, IPv6 per /64. Rotating addresses within a /64 no longer gets a fresh allowance on anonymous routes keyed by client IP.

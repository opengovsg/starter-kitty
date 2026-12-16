---
'@opengovsg/rate-limit': patch
---

fix(rate-limit): isolate limiter windows sharing a prefix

- Redis keys now include the window: `rate-limit:<prefix>:<points>:<duration>:` and `rate-limit-burst:<prefix>:<points>:<duration>:<burstPoints>:<burstDuration>:`. Before this, two limiters from the same factory with no explicit `prefix` shared one counter, so the shorter window kept resetting the stricter one. Existing counters start fresh after the upgrade.
- The docs now say to pass a client IP actor through `normalizeIp` before calling the local limiter, so IPv6 clients cannot rotate through their /64 to get a fresh allowance per address.

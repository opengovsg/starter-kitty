---
'@opengovsg/rate-limit': patch
---

feat(rate-limit): accept ioredis 6 as a peer dependency

The optional `ioredis` peer range is now `^5.0.0 || ^6.0.0`, so apps on ioredis 6 no longer get a peer dependency warning. ioredis 5 clients keep working as before.

ioredis 6 needs Node.js 20 or newer and speaks RESP3 by default. The limiter's counters behave the same on either protocol.

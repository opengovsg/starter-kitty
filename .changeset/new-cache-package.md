---
'@opengovsg/cache': minor
---

Add `@opengovsg/cache`, a typed cache stored in an injected ioredis client.
Entities fix the key attributes and value type of each kind of cached value, and `getOrSet` refreshes entries probabilistically before they expire to avoid cache stampedes.

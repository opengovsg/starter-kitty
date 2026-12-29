---
"@opengovsg/testcontainers": patch
---

feat(testcontainers): accept Vitest 5 as a peer dependency

The optional `vitest` peer range is now `^4.1.0 || ^5.0.0`, so apps on Vitest 5 can install the package without a peer dependency conflict. Vitest 4.1 keeps working as before.

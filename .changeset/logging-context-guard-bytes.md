---
'@opengovsg/logging': patch
---

fix(logging): measure the context guard in UTF-8 bytes

The context guard compared the serialised context's UTF-16 length with the 200,000 cap, but log lines are written as UTF-8. Multi-byte text such as CJK could pass the guard at about 3x the cap and get split by the transport. The guard now measures UTF-8 bytes. Each "Removed context" chunk also stays within the cap after it is re-escaped, and the chunks still reconstruct the original.

---
'@opengovsg/validators': patch
---

fix(validators): tighten path, URL and webhook URL validation

- `createPathSchema` no longer accepts sibling paths that share the base path as a string prefix. With base path `/var/www`, `/var/www-private` is now rejected.
- `UrlValidator` with `disallowHostnames` checks the host in linear time. A very long dot-free host used to block the event loop for seconds.
- `WebhookUrlValidator` now blocks IPv6 ranges that embed an IPv4 address (local-use NAT64, 6to4, Teredo, IPv4-compatible and IPv4-translated), plus site-local, multicast, discard-only, benchmarking and documentation ranges. Addresses under the well-known NAT64 prefix `64:ff9b::/96` are checked by their embedded IPv4 address, so DNS64 on IPv6-only hosts keeps working.
- `WebhookUrlValidator.validateAsync` and `fetch` throw the same message whether the host did not resolve or resolved to a blocked address, and no longer include the resolved IP. Apps that show this message to users can no longer leak internal DNS results.
- The docs now say plainly that `fetch` does not pin the connection to the validated IP.
- The published package no longer includes compiled test files.

// IANA IPv4 special-purpose registry ranges that must never be reachable via a
// user-supplied webhook destination: https://www.iana.org/assignments/iana-ipv4-special-registry
export const BLOCKED_IPV4_CIDRS: readonly string[] = [
  '0.0.0.0/8', // "this" network
  '10.0.0.0/8', // RFC 1918 private
  '100.64.0.0/10', // carrier-grade NAT (RFC 6598)
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local, includes cloud metadata (169.254.169.254)
  '172.16.0.0/12', // RFC 1918 private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // documentation (TEST-NET-1)
  '192.168.0.0/16', // RFC 1918 private
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // documentation (TEST-NET-2)
  '203.0.113.0/24', // documentation (TEST-NET-3)
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved
  '255.255.255.255/32', // broadcast
]

// IANA IPv6 special-purpose registry ranges: https://www.iana.org/assignments/iana-ipv6-special-registry
// Ranges that embed an IPv4 address (local-use NAT64, 6to4, Teredo, IPv4-compatible/translated) are
// blocked whole, since a gateway or relay on the server's network could route them to an internal
// IPv4 host. The well-known NAT64 prefix is unwrapped instead (see ip-utils), since DNS64 resolvers on
// IPv6-only hosts synthesize it for every IPv4-only destination.
export const BLOCKED_IPV6_CIDRS: readonly string[] = [
  '::/96', // unspecified, loopback and deprecated IPv4-compatible addresses
  '::ffff:0:0:0/96', // IPv4-translated (SIIT)
  '64:ff9b:1::/48', // NAT64 local-use
  '100::/64', // discard-only
  '2001::/32', // Teredo
  '2001:2::/48', // benchmarking
  '2001:db8::/32', // documentation
  '2002::/16', // 6to4
  '3fff::/20', // documentation
  'fc00::/7', // unique local (private)
  'fe80::/10', // link-local
  'fec0::/10', // deprecated site-local
  'ff00::/8', // multicast
]

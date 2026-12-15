import { lookup as nodeLookup } from 'node:dns/promises'

import { isBlockedIp } from '@/server/webhook-url/ip-utils'
import { WebhookUrlValidationError } from '@/webhook-url/errors'

export interface DnsLookupResult {
  address: string
  family: number
}

export type DnsLookupFn = (hostname: string) => Promise<DnsLookupResult[]>

export const defaultDnsLookup: DnsLookupFn = hostname => nodeLookup(hostname, { all: true, verbatim: true })

/**
 * Resolves a webhook hostname on the server and validates every resolved IP address against the
 * blocked private/reserved ranges (catching a hostname that resolves to a safe IP at save time but an
 * internal IP at delivery time, or that has both safe and unsafe A/AAAA records). The caller's HTTP
 * request resolves the hostname again, so this does not stop a DNS server that answers differently
 * between the two lookups.
 *
 * @throws {@link WebhookUrlValidationError} if the hostname cannot be resolved, or if any resolved
 * address falls within a blocked range.
 * @returns The list of resolved IP addresses, all validated as safe.
 */
export const resolveAndValidateHost = async (
  hostname: string,
  lookup: DnsLookupFn = defaultDnsLookup,
): Promise<string[]> => {
  // One message for both failures, without the resolved address: this text is often shown to
  // whoever submitted the URL, and must not let them probe the server's internal DNS.
  const error = new WebhookUrlValidationError(`Webhook host "${hostname}" did not resolve to an allowed address`)

  let results: DnsLookupResult[]
  try {
    results = await lookup(hostname)
  } catch {
    throw error
  }

  if (!results.length || results.some(result => isBlockedIp(result.address))) {
    throw error
  }

  return results.map(result => result.address)
}

import { isIP } from 'node:net'
import { diagnosticContext } from './diagnostic-context'

/**
 * The address of the client, as reported by our own reverse proxies. Every
 * proxy adds the address it received the request from to the right of
 * `X-Forwarded-For`; entries further left come from the client and prove
 * nothing. `TRUSTED_PROXY_HOPS` is the number of our proxies in front of the
 * app: 1 by default, 0 when clients connect to it directly.
 */
export function clientAddress(headers: Headers): string {
  const configured = Number(process.env.TRUSTED_PROXY_HOPS || 1)
  const hops = Number.isInteger(configured) && configured >= 0 ? configured : 1
  const forwarded = headers.get('x-forwarded-for')?.split(',') ?? []
  const reported = hops > 0 ? forwarded.at(-hops)?.trim() : undefined
  if (reported && isIP(reported)) return reported
  return diagnosticContext(headers)?.actorIp ?? 'unknown'
}

import { and, eq, isNull, or, sql, type SQL } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { openText, sealText, tokenHash } from '@beaconhs/crypto'
import { extractRows, type Database } from './client'

/**
 * Matches the token of a printed URL: by its hash, or by the stored value while a
 * row is not sealed yet. A sealed row has a hash, so its stored value never matches.
 */
export function storedTokenIs(value: PgColumn, hash: PgColumn, token: string): SQL {
  return or(eq(hash, tokenHash(token)), and(isNull(hash), eq(value, token)))!
}

const LOOKUP_TOKENS = [
  ['people', 'badge_token', 'badge_token_hash'],
  ['training_certificates', 'verify_token', 'verify_token_hash'],
  ['training_skill_certificates', 'verify_token', 'verify_token_hash'],
] as const

/**
 * Seals the tokens and push keys stored before sealing. Needs the BYPASSRLS role,
 * because the tables force row security. Safe to run again.
 */
export async function sealStoredTokens(db: Pick<Database, 'execute'>): Promise<number> {
  const rows = async (query: SQL) => extractRows(await db.execute(query))

  // A second key would leave rows that only one of the two can open.
  const [existing] = await rows(sql`
    select value from (
      select badge_token as value from people
      union all select verify_token from training_certificates
      union all select verify_token from training_skill_certificates
      union all select auth from webpush_subscriptions
    ) stored
    where value like 'sealed:%'
    limit 1
  `)
  if (existing) openText(String(existing.value))

  let sealed = 0
  for (const [table, column, hashColumn] of LOOKUP_TOKENS) {
    const value = sql.identifier(column)
    const hash = sql.identifier(hashColumn)
    for (const row of await rows(sql`
      select id, ${value} as value from ${sql.identifier(table)}
      where ${value} is not null and ${hash} is null
    `)) {
      const token = openText(String(row.value))
      await db.execute(sql`
        update ${sql.identifier(table)}
        set ${value} = ${sealText(token)}, ${hash} = ${tokenHash(token)}
        where id = ${row.id} and ${value} = ${row.value}
      `)
      sealed += 1
    }
  }
  for (const row of await rows(sql`
    select id, p256dh, auth from webpush_subscriptions
    where p256dh not like 'sealed:%' or auth not like 'sealed:%'
  `)) {
    await db.execute(sql`
      update webpush_subscriptions
      set p256dh = ${sealText(openText(String(row.p256dh)))},
          auth = ${sealText(openText(String(row.auth)))}
      where id = ${row.id} and auth = ${row.auth}
    `)
    sealed += 1
  }
  return sealed
}

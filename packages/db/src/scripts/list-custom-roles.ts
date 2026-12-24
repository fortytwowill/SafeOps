// List custom roles that hold one permission but not another, across tenants, so
// an administrator can decide whether each role should gain a new permission.
// It only reads.
//
// Run with:
//   cd packages/db && bun --env-file=../../.env src/scripts/list-custom-roles.ts \\
//     incidents.read.all incidents.manage

import { drizzle } from 'drizzle-orm/postgres-js'
import { createSuperClient } from '../client'
import { listCustomRoles } from '../role-permissions'
import { PERMISSION_CATALOGUE } from '../schema'

async function main() {
  const [holding, lacking] = process.argv.slice(2)
  const known: readonly string[] = PERMISSION_CATALOGUE
  if (!holding || !lacking || !known.includes(holding) || !known.includes(lacking)) {
    throw new Error('Usage: list-custom-roles.ts <held permission> <missing permission>')
  }
  const { sql } = createSuperClient({ max: 1 })
  try {
    const roles = await listCustomRoles(drizzle(sql), { holding, lacking })
    if (roles.length > 0) console.table(roles)
    console.log(`${roles.length} custom role(s) hold ${holding} without ${lacking}.`)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

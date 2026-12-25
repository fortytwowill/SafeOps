import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SOURCE = fileURLToPath(new URL('..', import.meta.url))

// Call sites of the BYPASSRLS login per file. Lower a number when a site goes.
// Raising one, or adding a file, needs a reason the application role cannot do
// it: a query on the global tables (tenants, user, platform_settings) that only
// reads belongs on `db`.
const REVIEWED: Record<string, number> = {
  'app/(app)/account/actions.ts': 1,
  'app/(app)/admin/settings/page.tsx': 1,
  'app/(app)/admin/users/_actions.ts': 1,
  'app/(app)/hazard-assessments/risk-matrix/_actions.ts': 1,
  'app/(app)/platform/tenants/new/page.tsx': 1,
  'app/(app)/platform/tenants/page.tsx': 1,
  'app/(app)/platform/tenants/seed-templates/page.tsx': 3,
  'app/(app)/platform/users/[id]/page.tsx': 1,
  'app/(app)/platform/users/_actions.ts': 8,
  'app/(app)/platform/users/page.tsx': 1,
  'app/api/health/ready/route.ts': 1,
  'app/api/internal/domain-events/[id]/route.ts': 2,
  'app/verify/[token]/page.tsx': 1,
  'app/verify/person/[token]/page.tsx': 1,
  'app/verify/person/[token]/record/[recordId]/page.tsx': 1,
  'app/verify/person/[token]/skill/[assignmentId]/page.tsx': 1,
  'components/email-log/detail-view.tsx': 1,
  'components/email-log/list-view.tsx': 1,
  'components/sms-log/detail-view.tsx': 1,
  'components/sms-log/list-view.tsx': 1,
  'lib/actions.ts': 1,
  'lib/ai-config.ts': 4,
  'lib/api/auth.ts': 2,
  'lib/auth.ts': 3,
  'lib/db-maintenance-config.ts': 3,
  'lib/direct-printing.ts': 1,
  'lib/email-config.ts': 3,
  'lib/feedback-config.ts': 2,
  'lib/impersonation-actions.ts': 1,
  'lib/sms-config.ts': 3,
  'lib/wopi-access.ts': 1,
}

function callSites(directory: string): [string, number][] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return callSites(path)
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return []
    const count = readFileSync(path, 'utf8').match(/\b(withSuperAdmin\(|superDb\.)/g)?.length
    return count ? [[path.slice(SOURCE.length), count]] : []
  })
}

describe('bypass login in the web app', () => {
  it('is used only at the reviewed sites', () => {
    expect(Object.fromEntries(callSites(SOURCE).sort())).toEqual(REVIEWED)
  })
})

// Every first-party sentence a person can read must have a catalogue key (docs/adr/0008). Findings are fixed by
// cataloguing the text in the overlays, translating it at creation with ctx.locale, or (only for text that never
// reaches a user: logs, operator CLI, config errors) listing it in safeops-copy-allowlist.json with a reason.
import { describe, expect, it } from 'vitest'
import { findCopyFindings, userFacingLiterals } from '../../scripts/safeops-copy-audit'
import allowlist from './safeops-copy-allowlist.json'

describe('first-party copy', () => {
  it('finds the kinds of literal it is meant to find', () => {
    expect(userFacingLiterals("const a = { title: 'Open the register' }")).toHaveLength(1)
    expect(userFacingLiterals("toast.error('Could not save the record')")).toHaveLength(1)
    expect(userFacingLiterals("const a = { title: 'ok', name: 'fire_extinguisher' }")).toEqual([])
    expect(userFacingLiterals("throw new Error('Bad thing happened')")).toEqual([])
    expect(
      userFacingLiterals(
        "try {} catch (error) { x(error.message) } throw new Error('Bad thing happened')",
      ),
    ).toHaveLength(1)
  })

  it('has a catalogue key for every sentence a user can read', () => {
    expect(
      findCopyFindings().map(({ path, line, text }) => `${path}:${line}: ${text.slice(0, 90)}`),
    ).toEqual([])
  })

  it('keeps every allowlist entry justified', () => {
    for (const entry of allowlist as ReadonlyArray<{ file: string; reason: string }>)
      expect(entry.reason.length).toBeGreaterThan(10)
  })
})

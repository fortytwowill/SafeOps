import { describe, expect, it } from 'vitest'
import { renderCorrectiveActionSummaryEmail } from './corrective-action-email'

describe('corrective-action summary email', () => {
  it('renders safe rich text instead of showing its markup as code', () => {
    const rendered = renderCorrectiveActionSummaryEmail(
      {
        reference: 'CA-1',
        title: 'Guard repair',
        severity: 'high',
        status: 'in_progress',
        assignedTo: 'Alex',
        assignedBy: 'Sam',
        location: 'Plant 1',
        assignedOn: '2026-08-01',
        dueOn: '2026-08-20',
        message: null,
        description: '<p>Replace <strong>damaged</strong> guard</p><script>alert(1)</script>',
        rootCause: '<ul><li>Wear</li></ul>',
        actionTaken: '<p>Part ordered</p>',
        url: 'https://example.test/corrective-actions/1',
      },
      'en',
    )

    expect(rendered.html).toContain('<strong>damaged</strong>')
    expect(rendered.html).not.toContain('&lt;p&gt;')
    expect(rendered.html).not.toContain('<script')
    expect(rendered.html).toContain('Location')
    expect(rendered.text).toContain('Assigned to: Alex')
    expect(rendered.text).toContain('Assigned by: Sam')
    expect(rendered.text).toContain('Replace damaged guard')
    expect(rendered.text).not.toContain('<p>')
  })

  it('renders first-party labels in the reader’s language', () => {
    const input = {
      reference: 'CA-1',
      title: 'Missing guardrail',
      severity: 'high',
      status: 'open',
      assignedTo: 'Operator',
      assignedBy: 'Supervisor',
      location: 'Site A',
      assignedOn: '2026-12-01',
      dueOn: '2026-12-15',
      message: null,
      description: null,
      rootCause: null,
      actionTaken: null,
      url: 'https://example.test/corrective-actions/1',
    }

    const fr = renderCorrectiveActionSummaryEmail(input, 'fr')
    expect(fr.text).toContain('MESURE CORRECTIVE')
    expect(fr.text).toContain('Gravité : élevé')
    expect(fr.text).toContain('Statut : ouvert')
    expect(fr.text).toContain('Affecté à : Operator')
    expect(fr.text).toMatch(/Voir le dossier\s: https:\/\/example\.test\/corrective-actions\/1/)
    expect(fr.html).toContain('Ouvrir la mesure corrective')

    const es = renderCorrectiveActionSummaryEmail(input, 'es')
    expect(es.text).toContain('ACCIÓN CORRECTIVA')
    expect(es.text).toContain('Severidad: alto')
    expect(es.html).toContain('Abrir la acción correctiva')
  })
})

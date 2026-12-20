// Canonical form templates — first-class library shipped with every tenant.
// Seeded into the first tenant by the dev seed and cloned on-demand into any
// tenant from the "Start from template" gallery at /apps/templates/new.
//
// Each entry is the persistence shape: { key, name, category, moduleBinding,
// description, schema }. Add new canonical templates by appending here — the
// gallery and seed both pick them up automatically.

import { localized } from '@beaconhs/i18n/messages'
import type { FormSchemaV1 } from './schema/forms'

type CanonicalTemplate = {
  key: string
  name: string
  category: string
  moduleBinding: string
  description: string
  schema: FormSchemaV1
}

const SUBMIT_WORKFLOW: FormSchemaV1['workflow'] = {
  steps: [
    {
      key: 'submit',
      title: localized('Submit'),
      assignee: { type: 'expression', expr: '$submitter' },
    },
  ],
}

// Working at Heights Rescue Plan -------------------------------------------
const wahRescueSchema: FormSchemaV1 = {
  schemaVersion: 1,
  title: localized('Working at Heights Rescue Plan'),
  description: localized(
    'Pre-job rescue plan for any work at height. Documents fall hazards, rescue equipment, rescue team roles, and sign-off.',
  ),
  sections: [
    {
      id: 'task',
      title: localized('Task'),
      fields: [
        {
          id: 'task_description',
          type: 'text',
          label: localized('Task description'),
          required: true,
        },
        { id: 'site', type: 'site_picker', label: localized('Site'), required: true },
        { id: 'work_date', type: 'date', label: localized('Work date'), required: true },
        {
          id: 'height_above_ground_m',
          type: 'number',
          label: localized('Height above grade (m)'),
          required: true,
        },
        { id: 'duration_hours', type: 'number', label: localized('Expected duration (hours)') },
        { id: 'supervisor', type: 'person_picker', label: localized('Supervisor'), required: true },
        {
          id: 'workers',
          type: 'multi_person_picker',
          label: localized('Workers at height'),
          required: true,
        },
      ],
    },
    {
      id: 'fall_hazards',
      title: localized('Fall hazards'),
      fields: [
        {
          id: 'fall_hazards',
          type: 'long_text',
          label: localized('Fall hazards identified'),
          required: true,
        },
        {
          id: 'fall_arrest_method',
          type: 'select',
          label: localized('Fall arrest method'),
          required: true,
          validation: {
            options: [
              { value: 'guardrails', label: localized('Guardrails') },
              { value: 'travel_restraint', label: localized('Travel restraint') },
              { value: 'fall_arrest_harness', label: localized('Fall-arrest harness + lanyard') },
              { value: 'safety_net', label: localized('Safety net') },
              { value: 'scaffold_platform', label: localized('Scaffold platform') },
            ],
          },
        },
        {
          id: 'anchor_points',
          type: 'long_text',
          label: localized('Anchor points (location + rating)'),
          required: true,
        },
        {
          id: 'controls',
          type: 'long_text',
          label: localized('Controls in place'),
          required: true,
        },
      ],
    },
    {
      id: 'rescue_equipment',
      title: localized('Rescue equipment'),
      description: localized(
        'List every piece of equipment available on-site for self-rescue / assisted rescue.',
      ),
      repeating: true,
      fields: [
        { id: 'equipment_name', type: 'text', label: localized('Equipment'), required: true },
        { id: 'location', type: 'text', label: localized('Location / storage') },
        { id: 'last_inspected', type: 'date', label: localized('Last inspected') },
        {
          id: 'photo',
          type: 'photo',
          label: localized('Photo'),
          config: { multiple: false, maxFiles: 1 },
        },
      ],
    },
    {
      id: 'rescue_team',
      title: localized('Rescue team'),
      description: localized(
        'Who does what when a rescue is required. Every role assigned to a competent person.',
      ),
      repeating: true,
      fields: [
        {
          id: 'role',
          type: 'select',
          label: localized('Role'),
          required: true,
          validation: {
            options: [
              { value: 'rescue_lead', label: localized('Rescue lead') },
              { value: 'first_aid', label: localized('First aid') },
              { value: 'comms', label: localized('Communications') },
              { value: 'rigging', label: localized('Rigging / lowering') },
              { value: 'liaison_ems', label: localized('EMS liaison') },
            ],
          },
        },
        {
          id: 'assigned_to',
          type: 'person_picker',
          label: localized('Assigned to'),
          required: true,
        },
        {
          id: 'training_current',
          type: 'yes_no_comment',
          label: localized('Training current?'),
          required: true,
        },
      ],
    },
    {
      id: 'sign_off',
      title: localized('Sign-off'),
      fields: [
        {
          id: 'supervisor_signature',
          type: 'signature',
          label: localized('Supervisor signature'),
          required: true,
        },
        {
          id: 'worker_signature',
          type: 'signature',
          label: localized('Worker signature'),
          required: true,
        },
        { id: 'signed_date', type: 'date', label: localized('Signed date'), required: true },
      ],
    },
  ],
  workflow: SUBMIT_WORKFLOW,
}

// Deliberately NOT canonical templates:
// • JSHA — a first-class native module at /hazard-assessments (multi-section
//   sign-off, hazard library, atmospheric readings); a gallery copy would be
//   confusing alongside it.
// • Lift Plan — a per-tenant built-in seeded by
//   packages/db/src/seed/lift-plan-template.ts, surfaced at
//   /inspections?bound=lift_plan.
// • Toolbox Talk — a per-tenant built-in seeded by
//   packages/db/src/seed/toolbox-template.ts (key 'toolbox-talk') and
//   auto-pinned to the sidebar.
export const CANONICAL_TEMPLATES: CanonicalTemplate[] = [
  {
    key: 'wah_rescue_v1',
    name: 'Working at Heights Rescue Plan',
    category: 'wah',
    moduleBinding: 'wah',
    description:
      'Pre-job rescue plan for any work at height: fall hazards, rescue equipment, rescue team roles & training, sign-off.',
    schema: wahRescueSchema,
  },
]

export function getCanonicalTemplate(key: string): CanonicalTemplate | undefined {
  return CANONICAL_TEMPLATES.find((t) => t.key === key)
}

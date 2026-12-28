import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const app = (path: string) => readFileSync(new URL(`../app/(app)/${path}`, import.meta.url), 'utf8')

// Actions that link a file id sent by the browser. Each one must check the file
// before the write named here. Add a new action to this list.
const ACTIONS: [file: string, action: string, write: string][] = [
  ['corrective-actions/_actions.ts', 'attachCaPhotos', '.insert(caPhotos)'],
  ['documents/[id]/_actions.ts', 'attachFileVersion', '.insert(documentVersions)'],
  ['documents/[id]/_master-actions.ts', 'importDocumentMaster', '.update(documents)'],
  ['equipment/_actions.ts', 'setEquipmentPhoto', '.update(equipmentItems)'],
  ['equipment/[id]/_file-actions.ts', 'attachEquipmentFile', '.update(attachments)'],
  [
    'equipment/inspections/_actions.ts',
    'addCriterionPhotos',
    '.update(equipmentInspectionRecordCriteria)',
  ],
  ['hazard-assessments/_actions.ts', 'attachPhotos', '.insert(hazidAssessmentPhotos)'],
  ['hazard-assessments/_actions.ts', 'captureExternalAssessmentApp', '.insert(formResponses)'],
  ['incidents/[id]/page.tsx', 'attachPhotos', '.insert(incidentAttachments)'],
  ['inspections/records/[id]/page.tsx', 'addCriterionPhotos', '.update(inspectionRecordCriteria)'],
  [
    'inspections/records/[id]/page.tsx',
    'attachRecordPhotos',
    '.insert(inspectionRecordAttachments)',
  ],
  ['journals/_actions.ts', 'attachJournalPhotos', '.insert(journalEntryPhotos)'],
  ['people/_actions/files.ts', 'addPersonFile', '.insert(personFiles)'],
  ['ppe/_inspection-actions.ts', 'recordPpeInspection', '.insert(ppeInspectionAttachments)'],
  ['ppe/[id]/page.tsx', 'addCertificate', '.insert(ppeAnnualRecords)'],
  ['training/courses/[id]/studio/_actions.ts', 'addCourseFile', '.insert(trainingCourseFiles)'],
  ['training/courses/[id]/studio/_actions.ts', 'updateLesson', '.update(trainingLessons)'],
  ['training/courses/[id]/studio/_actions.ts', 'importLessonPptx', '.update(trainingLessons)'],
  ['training/library/_actions.ts', 'updateContentItem', '.update(trainingContentItems)'],
  ['training/library/_actions.ts', 'importContentItemPptx', '.update(trainingContentItems)'],
  ['training/records/_actions.ts', 'addTrainingRecordFile', '.insert(trainingRecordFiles)'],
  ['training/skills/_actions.ts', 'attachSkillFile', '.insert(trainingSkillAssignmentFiles)'],
  [
    'training/skills/types/_files-actions.ts',
    'addSkillTypeFile',
    '.insert(trainingSkillTypeFiles)',
  ],
]

describe('actions that attach a file check that the caller can open it', () => {
  it.each(ACTIONS)('%s: %s', (file, action, write) => {
    const source = app(file)
    const start = source.indexOf(`async function ${action}(`)
    expect(start).toBeGreaterThan(-1)
    const end = source.indexOf(write, start)
    expect(end).toBeGreaterThan(start)
    expect(source.slice(start, end)).toMatch(
      /await (canLinkAttachments|assertCanLinkAttachments|requireLinkable(Pptx)?Attachment)\(\s*ctx,/,
    )
  })
})

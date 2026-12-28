import { z } from 'zod'
import { vizDef } from '@beaconhs/analytics'

export const AI_CARD_PROMPT_MAX_LENGTH = 8_000
const MAX_SETTINGS_BYTES = 16_384

const zKey = z.string().max(120)
const zColor = z.enum(['green', 'amber', 'red', 'grey', 'teal', 'blue', 'slate'])
const zFormat = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('threshold'),
    column: zKey,
    op: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'between']),
    value: z.number(),
    value2: z.number().optional(),
    color: zColor,
  }),
  z.object({
    type: z.literal('colorScale'),
    column: zKey,
    min: z.number(),
    max: z.number(),
    mid: z.number().optional(),
    minColor: zColor,
    midColor: zColor.optional(),
    maxColor: zColor,
  }),
  z.object({ type: z.literal('discrete'), column: zKey, map: z.record(zKey, zColor) }),
])
const zScalar = z.union([z.string(), z.number(), z.boolean(), z.null()])

const zCardDisplay = z.object({
  kind: z.enum(['question', 'ai', 'metric']).default('question'),
  vizType: z.string().refine((key) => vizDef(key) !== undefined),
  // Renderers read these values as they are, so only known shapes may be stored.
  vizSettings: z
    .object({
      conditionalFormats: z.array(zFormat).max(50).optional(),
      colors: z.record(zKey, z.string().regex(/^[#\w-]{1,40}$/)).optional(),
    })
    .catchall(z.union([zScalar, z.array(zScalar)]))
    .refine((settings) => JSON.stringify(settings).length <= MAX_SETTINGS_BYTES)
    .default({}),
  config: z
    .discriminatedUnion('kind', [
      z.object({
        kind: z.literal('ai'),
        prompt: z.string().max(AI_CARD_PROMPT_MAX_LENGTH),
        output: z.enum(['summary', 'bullets', 'insights']),
      }),
      z.object({
        kind: z.literal('metric'),
        dims: z.record(zKey, zKey).refine((dims) => Object.keys(dims).length <= 20),
      }),
    ])
    .nullable()
    .default(null),
})

/** The stored display part of a Card, or null when the caller sent something else. */
export function parseCardDisplay(input: unknown): z.infer<typeof zCardDisplay> | null {
  return zCardDisplay.safeParse(input).data ?? null
}

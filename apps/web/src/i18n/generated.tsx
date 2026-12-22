import { useMessages, useTranslations } from 'next-intl'
import { useCallback, type ReactNode } from 'react'
import type { AppMessages } from '@beaconhs/i18n/messages'
import { generatedMessageKey } from './generated-key'

export type GeneratedMessageKey = keyof AppMessages['Generated']
export type GeneratedMessageValues = Record<string, unknown>

export function useGeneratedTranslations() {
  const translate = useTranslations('Generated')
  return useCallback(
    (key: GeneratedMessageKey, values?: GeneratedMessageValues): string =>
      translate(key, values as never),
    [translate],
  )
}

export function useGeneratedValueTranslations() {
  const messages = useMessages() as { Generated?: Record<string, unknown> }
  const translate = useGeneratedTranslations()
  return useCallback(
    <Value,>(value: Value): Value => {
      if (typeof value !== 'string') return value
      const key = generatedMessageKey(value) as GeneratedMessageKey
      return (messages.Generated?.[key] === undefined ? value : translate(key)) as Value
    },
    [messages.Generated, translate],
  )
}

export function GeneratedText({
  id,
  values,
}: {
  id: GeneratedMessageKey
  values?: GeneratedMessageValues
}) {
  const translate = useGeneratedTranslations()
  return <>{translate(id, values)}</>
}

/** Translate a registry/config value when it is known system copy. */
/**
 * Label for a stored enum value ("pending_review"). `StatusLabels` is keyed by the raw value, so a
 * status "open" never borrows the translation of the "Open" button.
 */
export function useEnumLabel() {
  const messages = useMessages() as { StatusLabels?: Record<string, string> }
  const labels = messages.StatusLabels
  const translateValue = useGeneratedValueTranslations()
  return useCallback(
    (value: string): string =>
      labels && Object.hasOwn(labels, value)
        ? labels[value]!
        : translateValue(value.replace(/_/g, ' ')),
    [labels, translateValue],
  )
}

export function EnumLabel({ value }: { value: string }) {
  const enumLabel = useEnumLabel()
  // The hook lets globals.css undo a parent's `capitalize` outside English.
  return <span data-enum-label="">{enumLabel(value)}</span>
}

export function GeneratedValue({ value }: { value: ReactNode }) {
  if (typeof value !== 'string') return <>{value}</>
  return <TranslatedGeneratedValue value={value} />
}

function TranslatedGeneratedValue({ value }: { value: string }) {
  const translateValue = useGeneratedValueTranslations()
  return <>{translateValue(value)}</>
}

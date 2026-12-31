'use client'

import {
  useGeneratedTranslations,
  GeneratedValue,
  useGeneratedValueTranslations,
} from '@/i18n/generated'

import { GeneratedText } from '@/i18n/generated'

// Channel × category matrix editor. The initial state is hydrated from the
// notification_preferences rows on disk; any (category, channel) combo without
// a row defaults to enabled (matches dispatcher behaviour).

import { useMemo, useState, useTransition } from 'react'
import { Loader2, Save } from 'lucide-react'
import { Button, Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@beaconhs/ui'
import { toast } from '@/lib/toast'
import {
  CATEGORY_LABELS,
  CHANNEL_LABELS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  type NotificationCategory,
  type NotificationChannel,
} from './_constants'
import { saveNotificationPreferences } from './actions'

type Cell = { category: NotificationCategory; channel: NotificationChannel; enabled: boolean }

export function PreferencesForm({ initial }: { initial: Cell[] }) {
  const tGeneratedValue = useGeneratedValueTranslations()
  const tGenerated = useGeneratedTranslations()
  const initialMap = useMemo(() => {
    const m = new Map<string, boolean>()
    for (const c of initial) m.set(`${c.category}:${c.channel}`, c.enabled)
    return m
  }, [initial])

  const [state, setState] = useState<Record<string, boolean>>(() => {
    const obj: Record<string, boolean> = {}
    for (const category of NOTIFICATION_CATEGORIES) {
      for (const channel of NOTIFICATION_CHANNELS) {
        const key = `${category}:${channel}`
        obj[key] = initialMap.has(key) ? initialMap.get(key)! : true
      }
    }
    return obj
  })
  const [pending, startTransition] = useTransition()

  function toggle(category: NotificationCategory, channel: NotificationChannel) {
    const key = `${category}:${channel}`
    setState((s) => ({ ...s, [key]: !s[key] }))
  }

  function save() {
    const prefs: Cell[] = []
    for (const category of NOTIFICATION_CATEGORIES) {
      for (const channel of NOTIFICATION_CHANNELS) {
        prefs.push({ category, channel, enabled: state[`${category}:${channel}`] ?? true })
      }
    }
    startTransition(async () => {
      const res = await saveNotificationPreferences({ prefs })
      if (res.ok) {
        toast.success(tGenerated('m_1c87b580610c45'))
      } else {
        toast.error(tGeneratedValue(res.error ?? tGenerated('m_0278951c14f8a4')))
      }
    })
  }

  return (
    <div className="space-y-4">
      <div className="shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <GeneratedText id="m_108b41637f364f" />
              </TableHead>
              <GeneratedValue
                value={NOTIFICATION_CHANNELS.map((ch) => (
                  <TableHead key={ch} className="text-center">
                    <GeneratedValue value={CHANNEL_LABELS[ch]} />
                  </TableHead>
                ))}
              />
            </TableRow>
          </TableHeader>
          <TableBody>
            <GeneratedValue
              value={NOTIFICATION_CATEGORIES.map((category) => {
                const meta = CATEGORY_LABELS[category]
                return (
                  <TableRow key={category}>
                    <TableCell className="align-top">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        <GeneratedValue value={meta.title} />
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        <GeneratedValue value={meta.description} />
                      </div>
                    </TableCell>
                    <GeneratedValue
                      value={NOTIFICATION_CHANNELS.map((channel) => {
                        const key = `${category}:${channel}`
                        const checked = state[key] ?? true
                        return (
                          <TableCell key={channel} className="text-center align-top">
                            <label className="inline-flex cursor-pointer items-center justify-center">
                              <input
                                type="checkbox"
                                className="h-4 w-4 cursor-pointer rounded border-slate-300 text-teal-700 focus:ring-teal-600 dark:border-slate-700 dark:text-teal-400"
                                checked={checked}
                                onChange={() => toggle(category, channel)}
                                aria-label={tGenerated('m_088c617bb509a4', {
                                  value0: meta.title,
                                  value1: CHANNEL_LABELS[channel],
                                })}
                              />
                            </label>
                          </TableCell>
                        )
                      })}
                    />
                  </TableRow>
                )
              })}
            />
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          <GeneratedText id="m_0f7558da0e44a6" />
        </p>
        <Button type="button" onClick={save} disabled={pending}>
          <GeneratedValue
            value={
              pending ? (
                <Loader2 size={14} className="mr-1.5 animate-spin" />
              ) : (
                <Save size={14} className="mr-1.5" />
              )
            }
          />
          <GeneratedText id="m_1e4be3ab19587f" />
        </Button>
      </div>
    </div>
  )
}

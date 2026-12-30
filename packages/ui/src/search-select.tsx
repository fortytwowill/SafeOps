'use client'

// SearchSelect — a slick, mobile-first searchable select / typeahead.
//   • Desktop: Mantine Combobox dropdown with a search box + keyboard nav.
//   • Mobile (<lg): an iOS/Android-style bottom sheet that slides up, with a
//     big search field and large tap targets + safe-area padding.
// Animated (framer-motion), portal'd sheet, Esc + click-out + scroll-lock.
// Supports disabled options and optgroup-style headers (via SelectOption.group).
// This is the single dropdown implementation behind both the people picker and
// the generic <Select> — there are no native <select> dropdowns in the app.

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Combobox, useCombobox } from '@mantine/core'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { useUiText } from './text-context'
import { cn, FIELD_CLASSES } from './utils'
import { useVisualViewport } from './use-visual-viewport'

export type SelectOption = {
  value: string
  label: string
  hint?: string
  /** Rendered greyed-out and non-selectable. */
  disabled?: boolean
  /** Group header label (from <optgroup>); options sharing a group are batched. */
  group?: string
}

export function SearchSelect({
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  disabled = false,
  clearable = false,
  emptyLabel,
  sheetTitle,
  ariaLabel,
  className,
  triggerClassName,
  searchable,
  remote = false,
  loading = false,
  statusMessage,
  statusTone = 'muted',
  onSearchChange,
  invalid = false,
  id,
}: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  disabled?: boolean
  /** Adds a first option for the empty value (e.g. "No site"). */
  clearable?: boolean
  emptyLabel?: string
  /** Title shown at the top of the mobile bottom sheet. */
  sheetTitle?: string
  ariaLabel?: string
  /** Classes for the outer wrapper (layout / width). */
  className?: string
  /** Classes for the trigger button (height / text size overrides). */
  triggerClassName?: string
  /** Force the search box on/off. Defaults to auto: shown when >7 options or any groups. */
  searchable?: boolean
  /** Preserve server ordering and forward search text instead of filtering stale local rows. */
  remote?: boolean
  /** Announces a remote lookup without disabling an already selected value. */
  loading?: boolean
  /** Remote error or refinement guidance rendered below the option rows. */
  statusMessage?: string
  /** Visual treatment for the remote status message. */
  statusTone?: 'muted' | 'error'
  /** Called when the in-menu search changes or resets. */
  onSearchChange?: (query: string) => void
  /** Renders the trigger in an error state. */
  invalid?: boolean
  id?: string
}) {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const [isDesktop, setIsDesktop] = useState(true)
  const [mounted, setMounted] = useState(false)
  const typedRef = useRef(false)
  const combobox = useCombobox({
    loop: false,
    onDropdownOpen: () => {
      typedRef.current = false
      setQuery('')
      onSearchChange?.('')
    },
  })
  const open = combobox.dropdownOpened
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = combobox.searchRef
  const listRef = useRef<HTMLDivElement>(null)
  const viewport = useVisualViewport(open)

  useEffect(() => {
    setMounted(true)
    const mq = window.matchMedia('(min-width: 1024px)')
    const update = () => setIsDesktop(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  const localizedOptions = useMemo(
    () =>
      options.map((option) => ({
        ...option,
        label: t(option.label),
        hint: option.hint ? t(option.hint) : undefined,
        group: option.group ? t(option.group) : undefined,
      })),
    [options, t],
  )
  const localizedEmptyLabel = emptyLabel ? t(emptyLabel) : t('None')
  const localizedPlaceholder = t(placeholder ?? 'Select…')
  const localizedSearchPlaceholder = t(searchPlaceholder ?? 'Search…')
  const localizedSheetTitle = sheetTitle ? t(sheetTitle) : undefined
  const localizedStatusMessage = statusMessage ? t(statusMessage) : undefined
  const allOptions = useMemo<SelectOption[]>(
    () =>
      clearable
        ? [{ value: '', label: localizedEmptyLabel }, ...localizedOptions]
        : localizedOptions,
    [clearable, localizedEmptyLabel, localizedOptions],
  )
  const selected = localizedOptions.find((o) => o.value === value)
  const showEmpty = clearable && value === '' && !!emptyLabel
  const display = selected?.label ?? (showEmpty ? localizedEmptyLabel : localizedPlaceholder)
  const isPlaceholder = !selected && !showEmpty

  const showSearch = searchable ?? (allOptions.length > 7 || allOptions.some((o) => o.group))

  const filtered = useMemo(() => {
    if (remote) return allOptions
    const q = query.trim().toLowerCase()
    if (!q) return allOptions
    return allOptions.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.hint?.toLowerCase().includes(q) ||
        o.group?.toLowerCase().includes(q),
    )
  }, [allOptions, query, remote])

  function choose(v: string) {
    onChange(v)
    combobox.closeDropdown()
  }

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 60)
    return () => {
      window.clearTimeout(timer)
      const trigger = triggerRef.current
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open, isDesktop])

  // Highlight the current value on open, then the first match once the user types
  // (also after clearing the search again).
  // Keyed on the option values so a parent re-render keeps the arrow position.
  const filteredKey = JSON.stringify(filtered.map((o) => o.value))
  const { selectActiveOption, selectFirstOption } = combobox
  useEffect(() => {
    if (!open) return
    if (typedRef.current) selectFirstOption()
    else selectActiveOption()
  }, [filteredKey, open, query, selectActiveOption, selectFirstOption])

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [query])

  // Mobile sheet: Escape, Tab trap and scroll lock. Arrows and Enter are Mantine's.
  const { closeDropdown } = combobox
  useEffect(() => {
    if (!open || isDesktop) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Tab' && menuRef.current) {
        const controls = Array.from(
          menuRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled])',
          ),
        )
        const first = controls[0]
        const last = controls.at(-1)
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        closeDropdown()
      }
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, isDesktop, closeDropdown])

  // An open list owns Escape, so a surrounding drawer stays open.
  const claimEscape = (e: React.KeyboardEvent) => {
    if (open && e.key === 'Escape') e.preventDefault()
  }

  const optionList = (
    <>
      <Combobox.Options className="py-1">
        {filtered.length === 0 && !loading ? (
          <Combobox.Empty className="px-3 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
            {t('No matches')}
          </Combobox.Empty>
        ) : null}
        {filtered.map((o, i) => {
          const active = o.value === value
          const prevGroup = i > 0 ? filtered[i - 1]?.group : undefined
          const header = o.group && o.group !== prevGroup ? o.group : null
          return (
            <div key={o.value || `__opt-${i}`} role="presentation">
              {header ? (
                <div className="px-4 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide text-slate-400 uppercase lg:px-3 dark:text-slate-500">
                  {header}
                </div>
              ) : null}
              <Combobox.Option
                value={o.value}
                active={active}
                aria-selected={active}
                disabled={o.disabled}
                onMouseEnter={() => !o.disabled && combobox.selectOption(i)}
                className={cn(
                  'flex h-12 w-full items-center gap-2.5 rounded-none px-4 py-0 text-left text-[15px] transition-colors lg:h-9 lg:px-3 lg:text-sm',
                  o.disabled
                    ? 'cursor-not-allowed bg-transparent text-slate-300 opacity-100 dark:text-slate-600'
                    : cn(
                        'bg-transparent hover:bg-transparent active:bg-slate-100 data-combobox-selected:bg-teal-50 dark:hover:bg-transparent dark:active:bg-slate-700 dark:data-combobox-selected:bg-teal-950/50',
                        active
                          ? 'font-medium text-teal-900 dark:text-teal-300'
                          : 'text-slate-700 dark:text-slate-200',
                      ),
                )}
              >
                <span className="min-w-0 flex-1 truncate">
                  {o.label}
                  {o.hint ? (
                    <span className="ml-1.5 text-xs text-slate-400 dark:text-slate-500">
                      {o.hint}
                    </span>
                  ) : null}
                </span>
                {active ? <Check size={17} className="shrink-0 text-teal-600" /> : null}
              </Combobox.Option>
            </div>
          )
        })}
      </Combobox.Options>
      {loading || localizedStatusMessage ? (
        <div
          role={statusTone === 'error' ? 'alert' : 'status'}
          className={cn(
            'border-t border-slate-100 px-3 py-2 text-xs dark:border-slate-800',
            statusTone === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-slate-500 dark:text-slate-400',
          )}
        >
          {loading ? t('Searching…') : localizedStatusMessage}
        </div>
      ) : null}
    </>
  )

  const searchBox = (largeText: boolean) => (
    <div className="px-3 pt-3">
      <Combobox.Search
        value={query}
        onChange={(e) => {
          const next = e.currentTarget.value
          typedRef.current = true
          setQuery(next)
          onSearchChange?.(next)
        }}
        onKeyDown={claimEscape}
        placeholder={localizedSearchPlaceholder}
        aria-label={localizedSearchPlaceholder}
        aria-busy={loading || undefined}
        leftSection={<Search size={16} className="text-slate-400 dark:text-slate-500" />}
        classNames={{
          // 16px below sm — anything smaller makes iOS Safari zoom on focus.
          input: cn(FIELD_CLASSES, 'pr-3 pl-9', largeText ? 'h-11 sm:text-base' : 'h-9'),
        }}
      />
    </div>
  )

  return (
    <div className={cn('relative', className)}>
      <Combobox
        store={combobox}
        onOptionSubmit={choose}
        position="bottom-start"
        offset={6}
        width="target"
        zIndex={80}
        keepMounted={false}
      >
        <Combobox.Target targetType="button" withAriaAttributes={false}>
          <button
            ref={triggerRef}
            type="button"
            id={id}
            onClick={() => combobox.toggleDropdown()}
            onKeyDown={claimEscape}
            disabled={disabled}
            aria-label={ariaLabel}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-invalid={invalid || undefined}
            className={cn(
              FIELD_CLASSES,
              'flex h-10 items-center gap-2 py-0 text-left shadow-sm',
              open && 'border-teal-500 ring-2 ring-teal-500/25',
              triggerClassName,
            )}
          >
            <span
              className={cn(
                'min-w-0 flex-1 truncate',
                isPlaceholder && 'text-slate-400 dark:text-slate-500',
              )}
            >
              {display}
            </span>
            <ChevronDown
              size={16}
              className={cn(
                'shrink-0 text-slate-400 transition-transform dark:text-slate-500',
                open && 'rotate-180',
              )}
            />
          </button>
        </Combobox.Target>

        {/* Desktop dropdown — portaled so no overflow-hidden ancestor can clip it. */}
        {isDesktop ? (
          <Combobox.Dropdown className="min-w-48 overflow-hidden rounded-xl border border-slate-200 bg-white p-0 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            {showSearch ? searchBox(false) : null}
            <div ref={listRef} className={cn('max-h-64 overflow-y-auto', showSearch && 'mt-1')}>
              {optionList}
            </div>
          </Combobox.Dropdown>
        ) : null}

        {/* Mobile bottom sheet */}
        {mounted && !isDesktop
          ? createPortal(
              <AnimatePresence>
                {open ? (
                  <div
                    className="fixed inset-0 z-[80]"
                    style={
                      viewport
                        ? {
                            top: viewport.top,
                            left: viewport.left,
                            width: viewport.width,
                            height: viewport.height,
                            right: 'auto',
                            bottom: 'auto',
                          }
                        : undefined
                    }
                  >
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.15 }}
                      className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
                      onClick={() => closeDropdown()}
                    />
                    <motion.div
                      ref={menuRef}
                      role="dialog"
                      aria-modal="true"
                      aria-label={localizedSheetTitle ?? localizedPlaceholder}
                      initial={{ y: '100%' }}
                      animate={{ y: 0 }}
                      exit={{ y: '100%' }}
                      transition={{ type: 'spring', damping: 34, stiffness: 340, mass: 0.8 }}
                      style={{ maxHeight: '92%' }}
                      className="absolute inset-x-0 bottom-0 flex flex-col rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-center justify-center pt-2.5">
                        <span className="h-1.5 w-10 rounded-full bg-slate-300" />
                      </div>
                      <div className="flex items-center justify-between px-4 pt-2 pb-1">
                        <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {localizedSheetTitle ?? t('Select')}
                        </span>
                        <button
                          type="button"
                          onClick={() => closeDropdown()}
                          aria-label={t('Close')}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <X size={18} />
                        </button>
                      </div>
                      {showSearch ? searchBox(true) : null}
                      <div
                        ref={listRef}
                        className="mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom))]"
                      >
                        {optionList}
                      </div>
                    </motion.div>
                  </div>
                ) : null}
              </AnimatePresence>,
              document.body,
            )
          : null}
      </Combobox>
    </div>
  )
}

import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Mantine's text-field look, on the native element. Mantine's `Input` adds a
 * wrapper `<div>` that breaks the `space-y-*` layouts around these fields (ADR 0015).
 * The `dark:` repeats keep a caller's light-only `bg-white` from winning in dark mode.
 */
export const FIELD_CLASSES = [
  // text-base below sm: anything under 16px makes iOS Safari zoom the
  // whole viewport when the field is focused.
  'w-full rounded-(--mantine-radius-default) border px-3 py-2 text-base sm:text-sm',
  'border-(--mantine-color-default-border) dark:border-(--mantine-color-default-border)',
  'bg-(--mantine-color-default) dark:bg-(--mantine-color-default)',
  'text-(--mantine-color-default-color) dark:text-(--mantine-color-default-color)',
  'placeholder:text-(--mantine-color-placeholder) dark:placeholder:text-(--mantine-color-placeholder)',
  'transition-[border-color] duration-100 motion-reduce:transition-none',
  'focus:border-(--mantine-primary-color-filled) focus:ring-2 focus:ring-teal-500/40 focus:outline-none',
  'disabled:cursor-not-allowed disabled:opacity-50',
  'aria-[invalid=true]:border-(--mantine-color-error)',
  'aria-[invalid=true]:focus:border-(--mantine-color-error)',
  'aria-[invalid=true]:focus:ring-red-500/30',
].join(' ')

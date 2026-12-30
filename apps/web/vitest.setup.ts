// Component tests render pages without the root layout, so the Mantine components
// behind `@beaconhs/ui` get a provider here. Add each new one the kit starts to use.
import type * as Mantine from '@mantine/core'
import { createElement, forwardRef, type ComponentType } from 'react'
import { vi } from 'vitest'

vi.mock('@mantine/core', async (importOriginal) => {
  const mantine = await importOriginal<typeof Mantine>()
  function provided(component: unknown) {
    const Provided = forwardRef<unknown, object>((props, ref) =>
      createElement(
        mantine.MantineProvider,
        // No <style> tags in the markup that tests assert on.
        { withCssVariables: false, withGlobalClasses: false },
        createElement(component as ComponentType<object>, { ...props, ref } as object),
      ),
    )
    Provided.displayName = 'ProvidedMantineComponent'
    return Provided
  }
  // Keeps the compound parts (Combobox.Target, EmptyState.Title, ...).
  function compound<T extends { displayName?: string }>(component: T) {
    return Object.assign(provided(component), {
      ...component,
      displayName: component.displayName,
    })
  }
  return {
    ...mantine,
    Button: provided(mantine.Button),
    InputLabel: provided(mantine.InputLabel),
    Badge: provided(mantine.Badge),
    Paper: provided(mantine.Paper),
    Alert: provided(mantine.Alert),
    Skeleton: provided(mantine.Skeleton),
    EmptyState: compound(mantine.EmptyState),
    Combobox: compound(mantine.Combobox),
    Table: compound(mantine.Table),
  }
})

// jsdom has no layout, so Mantine's Combobox needs this to highlight an option.
if (typeof Element !== 'undefined') Element.prototype.scrollIntoView ??= () => {}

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
  return {
    ...mantine,
    Button: provided(mantine.Button),
    InputLabel: provided(mantine.InputLabel),
  }
})

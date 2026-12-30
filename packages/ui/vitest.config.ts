import { defineConfig } from 'vitest/config'

// The package's tsconfig preserves JSX for the app's compiler; tests need it compiled.
export default defineConfig({ oxc: { jsx: { runtime: 'automatic' } } })

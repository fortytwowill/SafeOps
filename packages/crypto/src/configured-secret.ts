/**
 * A signing or encryption secret from the environment. The repository once
 * shipped `change-me…` values in `.env.example`; anyone can read those, so only
 * a local development or test process may still run with one.
 */
export function configuredSecret(name: string): string | undefined {
  const value = process.env[name]
  if (
    value?.startsWith('change-me') &&
    process.env.NODE_ENV !== 'development' &&
    process.env.NODE_ENV !== 'test'
  ) {
    throw new Error(
      `${name} still holds a public placeholder; generate one: openssl rand -base64 32`,
    )
  }
  return value
}

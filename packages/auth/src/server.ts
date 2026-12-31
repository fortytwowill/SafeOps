import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { configuredSecret } from '@beaconhs/crypto'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api'
import { magicLink } from 'better-auth/plugins'
import { nextCookies } from 'better-auth/next-js'
import { and, asc, eq, sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { PRODUCT_NAME } from '@beaconhs/safeops-brand'
import { db, withSuperAdmin } from '@beaconhs/db'
import { tenants, tenantUsers, verification, webpushSubscriptions } from '@beaconhs/db/schema'
import {
  PUBLIC_LOCALE_COOKIE,
  DEFAULT_LOCALE,
  localeFromAcceptLanguage,
  parseAppLocale,
  resolveLocale,
  type AppLocale,
} from '@beaconhs/i18n'
import { createSystemTranslator } from '@beaconhs/i18n/messages'
import {
  acceptInviteAfterMagicLink,
  inviteGrantFromCallbackURL,
  type InviteGrantPayload,
  verifyInviteGrant,
} from './invites'
import { verifyLegacyOrCurrentPassword } from './legacy-password'

export type AuthEmailContext = {
  tenantId: string
  userId?: string
}

const authEmailContext = new AsyncLocalStorage<AuthEmailContext>()
/** Longest name a person can give their own account. */
export const ACCOUNT_NAME_MAX_LENGTH = 200
const SIGN_IN_LINK_TTL_SECONDS = 15 * 60
let authPool: Pool | undefined

function localeFromRequest(request?: Request | null): AppLocale {
  if (!request) return DEFAULT_LOCALE
  const cookies = request.headers?.get('cookie')
  if (cookies) {
    for (const entry of cookies.split(';')) {
      const [name, ...value] = entry.trim().split('=')
      if (name === PUBLIC_LOCALE_COOKIE) {
        let raw = value.join('=')
        try {
          raw = decodeURIComponent(raw)
        } catch {
          // a malformed cookie must not stop the email; fall through to Accept-Language
        }
        const parsed = parseAppLocale(raw)
        if (parsed) return parsed
      }
    }
  }
  return localeFromAcceptLanguage(request.headers?.get('accept-language'))
}

/** The recipient's membership locale, or null when they have no usable membership. */
async function membershipLocale(userId: string, tenantId?: string): Promise<AppLocale | null> {
  if (!authPool) return null
  try {
    const [row] = await drizzle(authPool)
      .select({
        localeOverride: tenantUsers.localeOverride,
        defaultLanguage: tenants.defaultLanguage,
        enabledLanguages: tenants.enabledLanguages,
      })
      .from(tenantUsers)
      .innerJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
      .where(
        and(
          eq(tenantUsers.userId, userId),
          eq(tenantUsers.status, 'active'),
          tenantId ? eq(tenantUsers.tenantId, tenantId) : undefined,
        ),
      )
      .orderBy(asc(tenantUsers.createdAt))
      .limit(1)
    if (!row) return null
    return resolveLocale({
      defaultLocale: row.defaultLanguage,
      enabledLocales: row.enabledLanguages,
      userLocale: row.localeOverride,
    })
  } catch (error) {
    // Email delivery must not fail because a locale preference could not be read.
    console.warn('[auth] membership locale lookup failed; using the request locale', error)
    return null
  }
}

async function authEmailLocale(
  userId: string | undefined,
  request?: Request | null,
): Promise<AppLocale> {
  const context = authEmailContext.getStore()
  if (context?.tenantId && context.userId) {
    const locale = await membershipLocale(context.userId, context.tenantId)
    if (locale) return locale
  }
  const candidate = context?.userId ?? userId
  if (candidate) {
    const locale = await membershipLocale(candidate)
    if (locale) return locale
  }
  return localeFromRequest(request)
}

function invitationGrant(callbackURL: unknown, baseURL: string): InviteGrantPayload | null {
  const context = authEmailContext.getStore()
  if (!context?.userId) return null
  const grant = inviteGrantFromCallbackURL(callbackURL, baseURL)
  if (!grant) return null
  const verified = verifyInviteGrant(grant)
  if (
    !verified.ok ||
    verified.payload.tenantId !== context.tenantId ||
    verified.payload.userId !== context.userId
  ) {
    return null
  }
  return verified.payload
}

/** End the sign-in links sent for this invitation. An unused one works for seven days. */
export async function revokeInviteLinks(membershipId: string): Promise<void> {
  getAuth()
  const end = `,"name":${JSON.stringify(membershipId)}}`
  await deleteMagicLinks(sql`right(${verification.value}, ${end.length}::int) = ${end}`)
}

async function deleteMagicLinks(which: SQL): Promise<void> {
  if (!authPool) throw new Error('[auth] The auth runtime is not ready.')
  await drizzle(authPool)
    .delete(verification)
    .where(and(sql`starts_with(${verification.value}, '{"type":"magic-link",')`, which))
}

/**
 * Attribute an auth email to the tenant action that requested it.
 *
 * Better Auth invokes its mail callback inside the API call but does not pass
 * application tenant context to that callback. Async-local state keeps the
 * attribution request-scoped without trusting spoofable browser headers or
 * mutating the process-wide auth singleton.
 */
export function withAuthEmailContext<T>(
  context: AuthEmailContext,
  operation: () => Promise<T>,
): Promise<T> {
  return authEmailContext.run(context, operation)
}

/** Addresses or ranges of the proxies in front of the app: AUTH_TRUSTED_PROXIES, separated by commas. */
function trustedProxies(): string[] {
  return (process.env.AUTH_TRUSTED_PROXIES ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function createAuth() {
  // Its own login: sessions, credentials and tokens are closed to the app role.
  const databaseUrl = process.env.AUTH_DATABASE_URL
  if (!databaseUrl) {
    throw new Error('[auth] AUTH_DATABASE_URL is required.')
  }

  const baseURL = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000'

  // BETTER_AUTH_SECRET signs sessions AND seals stored provider API keys.
  // Runtime initialization fails closed without it; a Next build merely
  // imports this module and therefore never needs access to runtime secrets.
  const envSecret = configuredSecret('BETTER_AUTH_SECRET')
  if (!envSecret && process.env.NODE_ENV !== 'test') {
    throw new Error('[auth] BETTER_AUTH_SECRET must be set.')
  }
  if (envSecret && process.env.NODE_ENV === 'production' && envSecret.length < 32) {
    throw new Error('[auth] BETTER_AUTH_SECRET must contain at least 32 characters in production.')
  }
  const secret = envSecret || 'test-only-secret'

  authPool = new Pool({ connectionString: databaseUrl })
  return betterAuth({
    database: authPool,
    baseURL,
    secret,
    // Behind more than one proxy X-Forwarded-For holds several addresses. Without the
    // proxies' own addresses Better Auth can't tell which one is the visitor, and
    // counts everybody's sign-ins together.
    advanced: {
      ipAddress: { trustedProxies: trustedProxies() },
      // Mail for a reset goes out after the answer. Waiting for it made the answer
      // slower for a registered address, which told anyone who asks that it exists.
      // The server process lives on after a request, so nothing has to keep it alive.
      backgroundTasks: {
        handler: (task) =>
          void task.catch((error) => console.error('[auth] background task failed', error)),
      },
    },
    emailAndPassword: {
      enabled: true,
      // BeaconHS is invite-only. Accounts are created by tenant/platform admins;
      // password sign-in and self-service resets remain available afterward.
      disableSignUp: true,
      requireEmailVerification: false,
      // A reset is how someone takes their account back, so it signs out every device.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }, request) => {
        await deletePushSubscriptions(user.id)
        const start = `{"type":"magic-link","email":${JSON.stringify(user.email.toLowerCase())}`
        await deleteMagicLinks(sql`starts_with(lower(${verification.value}), ${start})`)
        const browser = /known_browser=([0-9a-f-]{36})/.exec(request?.headers.get('cookie') ?? '')
        await endSignInWait(user.email, browser?.[1])
      },
      minPasswordLength: 8,
      autoSignIn: true,
      password: {
        // Accept the bcrypt hashes carried over from the legacy BeaconHS as well
        // as Better-Auth's own scrypt hashes, so migrated users sign in with the
        // password they already have. `hash` is intentionally left at the
        // default: nothing new is ever written as bcrypt.
        verify: verifyLegacyOrCurrentPassword,
      },
      // Self-service password reset. `url` already points at the API callback
      // (`/api/auth/reset-password/<token>?callbackURL=/reset-password`), which
      // validates the token and forwards the user to our /reset-password page.
      sendResetPassword: async ({ user, url }, request) => {
        if (!(await authEmailAllowed('password-reset', user.id))) return
        const t = createSystemTranslator(await authEmailLocale(user.id, request))
        const subject = t('Reset your {value0} password', { value0: PRODUCT_NAME })
        const intro = t('A password reset was requested for your {value0} account.', {
          value0: PRODUCT_NAME,
        })
        const action = t('Set a new password')
        const expiry = t(
          "This link expires in 1 hour. If you didn't request it, ignore this email — your password won't change.",
        )
        const text = `${intro}\n\n${action}:\n\n${url}\n\n${expiry}`
        const html = `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(action)}</a></p><p>${escapeHtml(expiry)}</p>`
        await sendAuthEmail({
          to: user.email,
          subject,
          html,
          text,
          label: 'password-reset',
          userId: user.id,
        })
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // No cookie cache: a session that was revoked must stop at once.
    },
    // Reset tokens live in the identifier. Rows written before this stay readable.
    verification: { storeIdentifier: 'hashed' },
    databaseHooks: {
      verification: {
        create: {
          before: async (row, ctx) => {
            if (ctx?.path !== '/sign-in/magic-link') return
            const invite = invitationGrant(ctx.body?.callbackURL, baseURL)
            if (!invite) return
            await revokeInviteLinks(invite.membershipId)
            // The stored name serves sign-up only, which is off. It marks the invitation here,
            // so that removing or resending it can end this link.
            const value = JSON.stringify({ ...JSON.parse(row.value), name: invite.membershipId })
            return { data: { ...row, value, expiresAt: new Date(invite.expiresAt) } }
          },
        },
      },
    },
    plugins: [
      magicLink({
        disableSignUp: true,
        expiresIn: SIGN_IN_LINK_TTL_SECONDS,
        storeToken: 'hashed',
        sendMagicLink: async ({ email, url, metadata }, ctx) => {
          // Sign-up is off, so a link to an address without an account is only unwanted mail.
          const account = await ctx?.context.internalAdapter.findUserByEmail(email)
          if (!account || !(await authEmailAllowed('sign-in-link', account.user.id))) return
          const t = createSystemTranslator(
            await authEmailLocale(
              account.user.id,
              (ctx as { request?: Request } | undefined)?.request,
            ),
          )
          const invite = Boolean(
            invitationGrant(new URL(url).searchParams.get('callbackURL'), baseURL),
          )
          const tenantName =
            typeof metadata?.tenantName === 'string' && metadata.tenantName.trim()
              ? metadata.tenantName.trim()
              : t('your organization')
          const subject = invite
            ? t("You're invited to {value0} in {value1}", {
                value0: tenantName,
                value1: PRODUCT_NAME,
              })
            : t('Sign in to {value0}', { value0: PRODUCT_NAME })
          const invited = t("You've been invited to join {value0} in {value1}.", {
            value0: tenantName,
            value1: PRODUCT_NAME,
          })
          const accept = t('Accept the invitation and sign in')
          const text = invite
            ? `${invited}\n\n${accept}:\n\n${url}\n\n${t("This one-time link expires in 7 days. If you weren't expecting this invitation, ignore this email.")}`
            : `${t('Click this link to sign in to {value0}:', { value0: PRODUCT_NAME })}\n\n${url}\n\n${t("This one-time link expires in 15 minutes. If you didn't request it, ignore this email.")}`
          const html = invite
            ? `<p>${escapeHtml(invited)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(accept)}</a></p><p>${escapeHtml(t('This one-time link expires in 7 days.'))}</p>`
            : `<p><a href="${escapeHtml(url)}">${escapeHtml(subject)}</a></p><p>${escapeHtml(t('This one-time link expires in 15 minutes.'))}</p>`
          await sendAuthEmail({
            to: email,
            subject,
            html,
            text,
            label: invite ? 'invite' : 'magic-link',
          })
        },
      }),
      {
        id: 'known-browser',
        hooks: {
          after: [
            {
              matcher: ({ path }) => path === '/sign-in/email' || path === '/magic-link/verify',
              handler: createAuthMiddleware(async (ctx) => {
                const email = ctx.context.newSession?.user.email
                if (email) await acceptSignIn(ctx, email)
              }),
            },
          ],
        },
      },
      nextCookies(),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/update-user' && ctx.body?.name?.length > ACCOUNT_NAME_MAX_LENGTH) {
          throw new APIError('BAD_REQUEST', { message: 'Name must be 200 characters or fewer.' })
        }
        if (ctx.path === '/change-password') {
          const session = await getSessionFromCtx(ctx)
          if (session) await countPasswordGuess(session.user.id)
        }
        if (ctx.path === '/sign-in/email') await countSignInAttempt(ctx)
      }),
      after: async (rawCtx) => {
        const ctx = rawCtx as unknown as {
          path?: string
          query?: { callbackURL?: unknown }
          body?: { revokeOtherSessions?: unknown }
          context: { newSession?: { user: { id: string } } | null; returned?: unknown }
        }
        if (ctx.path === '/change-password') {
          const { returned } = ctx.context
          if (returned && !isAPIError(returned)) {
            const { withdrawAttempt } = await import('@beaconhs/jobs/rate-limit')
            await withdrawAttempt(passwordGuessKey((returned as { user: { id: string } }).user.id))
          }
          // A new session exists only when the change succeeded and revoked the others.
          const changedUserId = ctx.context.newSession?.user.id
          if (changedUserId && ctx.body?.revokeOtherSessions === true) {
            await deletePushSubscriptions(changedUserId)
          }
          return {}
        }
        // Invitation activation is deliberately coupled to successful one-time
        // magic-link verification. A password session, a generic sign-in link,
        // or a direct visit to /invite/accept can never perform this transition.
        if (ctx.path !== '/magic-link/verify') return {}
        const sessionUserId = ctx.context.newSession?.user.id
        if (!sessionUserId) return {}
        const callbackURL = ctx.query?.callbackURL
        const grant = inviteGrantFromCallbackURL(callbackURL, baseURL)
        if (!grant) return {}
        try {
          const state = await acceptInviteAfterMagicLink(grant, sessionUserId)
          if (state !== 'active') {
            console.warn(`[auth] invite acceptance was not completed (${state})`)
          }
        } catch (error) {
          // The auth token is already consumed at this point. Preserve the valid
          // session/callback so the user sees a truthful recovery screen instead
          // of a 500 with a spent link; no membership is activated on failure.
          console.error('[auth] invite acceptance failed', error)
        }
        // Better Auth's global after hook contract requires a result object.
        // Returning undefined makes its dispatcher dereference result.headers
        // after every session lookup, breaking authenticated route prefetches.
        return {}
      },
    },
    trustedOrigins: [baseURL],
  })
}

const passwordGuessKey = (userId: string) => `change-password:${userId}`

/**
 * A session, which may be stolen, must not be a way to guess the password. Both
 * the account page and the public endpoint pass here. A correct one is taken back.
 */
async function countPasswordGuess(userId: string): Promise<void> {
  const { beginAttempt } = await import('@beaconhs/jobs/rate-limit')
  const { allowed } = await beginAttempt(passwordGuessKey(userId), {
    freeAttempts: 5,
    baseSeconds: 60,
    maxSeconds: 60 * 60,
    memorySeconds: 24 * 60 * 60,
  })
  if (!allowed) throw new APIError('TOO_MANY_REQUESTS')
}

/**
 * Push delivery checks no session, so a device added by someone who held one keeps
 * receiving notifications until its row is gone. Each device can subscribe again.
 */
async function deletePushSubscriptions(userId: string): Promise<void> {
  await withSuperAdmin(db, (tx) =>
    tx.delete(webpushSubscriptions).where(eq(webpushSubscriptions.userId, userId)),
  )
}

export type AuthInstance = ReturnType<typeof createAuth>

let auth: AuthInstance | undefined

/** Materialize the process-wide Better Auth singleton on first runtime use. */
export function getAuth(): AuthInstance {
  auth ??= createAuth()
  return auth
}

export type Session = Awaited<ReturnType<AuthInstance['api']['getSession']>>

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Wrong passwords for one account, or from one browser its owner used before. */
const SIGN_IN_BACKOFF = {
  freeAttempts: 10,
  baseSeconds: 30,
  maxSeconds: 15 * 60,
  memorySeconds: 60 * 60,
}
const KNOWN_BROWSER_SECONDS = 90 * 24 * 60 * 60

type AuthHookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]

function signInAttemptKey(email: unknown): string {
  const account = String(email).trim().toLowerCase()
  return `sign-in:${createHash('sha256').update(account).digest('hex')}`
}

function knownBrowserCookie(ctx: AuthHookContext) {
  return ctx.context.createAuthCookie('known_browser', { maxAge: KNOWN_BROWSER_SECONDS })
}

/** The random id this browser got at an earlier sign-in, to whatever account. */
function browserId(ctx: AuthHookContext): string | null {
  const id = ctx.getCookie(knownBrowserCookie(ctx).name)
  return id && /^[0-9a-f-]{36}$/.test(id) ? id : null
}

/**
 * The key that counts this sign-in. A browser that signed in to this account
 * before has its own, so strangers guessing elsewhere cannot keep the owner out.
 */
async function signInKey(ctx: AuthHookContext, email: unknown): Promise<string> {
  const { isKeyRemembered } = await import('@beaconhs/jobs/rate-limit')
  const account = signInAttemptKey(email)
  const browser = browserId(ctx)
  const known = browser && `${account}:${browser}`
  return known && (await isKeyRemembered(known)) ? known : account
}

/**
 * Better Auth limits sign-in per address only, so guesses from many addresses
 * need this limit per account. It counts before the password check, and also for
 * unknown emails, so the answer does not tell who has an account. Without Redis
 * people can still sign in, under the limit per address.
 */
async function countSignInAttempt(ctx: AuthHookContext): Promise<void> {
  try {
    const { beginAttempt } = await import('@beaconhs/jobs/rate-limit')
    const key = await signInKey(ctx, ctx.body?.email)
    const { allowed } = await beginAttempt(key, SIGN_IN_BACKOFF)
    if (allowed) return
  } catch (error) {
    console.error('[auth] sign-in attempt limit unavailable', error)
    return
  }
  const t = createSystemTranslator(localeFromRequest(ctx.request))
  throw new APIError('TOO_MANY_REQUESTS', {
    message: t('Too many sign-in attempts. Wait a few minutes, or sign in with an email link.'),
  })
}

/** Stop counting a sign-in that worked, and know this browser next time. */
async function acceptSignIn(ctx: AuthHookContext, email: string): Promise<void> {
  try {
    const { rememberKey, withdrawAttempt } = await import('@beaconhs/jobs/rate-limit')
    if (ctx.path === '/sign-in/email') await withdrawAttempt(await signInKey(ctx, email))
    else await endSignInWait(email, browserId(ctx))
    const browser = browserId(ctx) ?? randomUUID()
    await rememberKey(`${signInAttemptKey(email)}:${browser}`, KNOWN_BROWSER_SECONDS)
    const cookie = knownBrowserCookie(ctx)
    ctx.setCookie(cookie.name, browser, cookie.attributes)
  } catch (error) {
    console.error('[auth] sign-in could not be taken off the attempt limit', error)
  }
}

/** The owner proved who they are by email, whoever was guessing before. */
async function endSignInWait(email: string, browser?: string | null): Promise<void> {
  try {
    const { clearAttempts } = await import('@beaconhs/jobs/rate-limit')
    const account = signInAttemptKey(email)
    await clearAttempts(account)
    if (browser) await clearAttempts(`${account}:${browser}`)
  } catch (error) {
    console.error('[auth] sign-in wait could not be ended', error)
  }
}

const PUBLIC_EMAILS_PER_HOUR = 5

/**
 * Whether to send this account another email of this kind. Anyone can ask for
 * one, so every public path shares one allowance. A signed-in action, which
 * carries an email context, must not be blocked by strangers.
 */
async function authEmailAllowed(
  kind: 'password-reset' | 'sign-in-link',
  userId: string,
): Promise<boolean> {
  if (authEmailContext.getStore()) return true
  const { consumeRateLimit } = await import('@beaconhs/jobs/rate-limit')
  const { allowed } = await consumeRateLimit({
    key: `${kind}:account:${userId}`,
    limit: PUBLIC_EMAILS_PER_HOUR,
    windowSeconds: 60 * 60,
  })
  return allowed
}

// Shared sender for transactional auth emails (magic link, password reset).
// In production the email is durably enqueued on the shared job queue. The
// worker resolves the effective transport per send from the platform/tenant
// email config (Resend, SendGrid, Mailgun, Postmark, or SMTP), so no specific
// provider env var is required here. The direct-SMTP path below is strictly the
// local-dev path that delivers to Mailpit. Queue failures and local SMTP
// failures propagate; production provider acceptance happens later in the
// worker. Secret-bearing auth URLs are never written to application logs.
async function sendAuthEmail(args: {
  to: string
  subject: string
  html: string
  text: string
  label: string
  userId?: string
}) {
  const { to, subject, html, text, label, userId } = args
  if (process.env.NODE_ENV === 'production') {
    const { enqueueEmail } = await import('@beaconhs/jobs')
    const context = authEmailContext.getStore()
    const effectiveUserId = context?.userId ?? userId
    await enqueueEmail({
      to,
      subject,
      html,
      text,
      meta: {
        category: 'auth',
        ...(context?.tenantId ? { tenantId: context.tenantId } : {}),
        ...(effectiveUserId ? { userId: effectiveUserId } : {}),
      },
    })
    return
  }
  if (process.env.NODE_ENV !== 'development') {
    throw new Error('[auth] Direct SMTP delivery is available only in local development.')
  }
  await sendViaSmtp({ to, subject, html, text })
  console.log(`[auth] ${label} accepted by the local SMTP server for ${to}`)
}

// Local Mailpit uses the same tested SMTP transport as production providers so
// multiline replies, fragmented packets, timeouts, MIME encoding and dot
// stuffing are handled by Nodemailer rather than a bespoke protocol client.
async function sendViaSmtp(args: {
  to: string | string[]
  subject: string
  html: string
  text: string
}) {
  const { sendVia } = await import('@beaconhs/emails')
  const host = process.env.SMTP_HOST ?? 'localhost'
  const port = Number(process.env.SMTP_PORT ?? 1025)
  const from = process.env.SMTP_FROM ?? `${PRODUCT_NAME} <noreply@safeops.local>`
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('[auth] SMTP_PORT must be a whole number from 1 to 65535.')
  }
  await sendVia(
    { provider: 'smtp', mode: 'local-dev', host, port, secure: false, from },
    { to: args.to, subject: args.subject, html: args.html, text: args.text },
  )
}

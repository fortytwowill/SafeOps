// SafeOps brand logo — a shield outline with an orange check on a navy tile, and the
// "SafeOps" wordmark in the Outfit font filled with the blue-to-orange brand gradient.
//
//   <Logo />        mark + wordmark lockup
//   <LogoMark />    the tile alone
//   <BrandSplash /> full-screen splash for route loading
//
// Pass `animated` (or `draw`) for a single fade-in; it is skipped under
// prefers-reduced-motion. The artwork is also rendered to PNG/SVG icons by
// scripts/generate-brand-icons.mjs, so keep MARK_SVG in step with it.
import { useId } from 'react'
import type { SVGProps } from 'react'
import { PRODUCT_NAME } from '@/lib/brand'
import { cn } from '@beaconhs/ui'

const TILE_NAVY = '#011034'
const SHIELD_WHITE = '#FEFDFD'
const CHECK_ORANGE = '#FE9703'
const GRADIENT_BLUE = 'hsl(208 90% 52%)'
const GRADIENT_ORANGE = 'hsl(28 92% 54%)'

// Lockup geometry on the 512-unit mark grid.
const WORD_X = 572 // gap of 60 after the 512-wide tile
const WORD_WIDTH = 1000
const WORD_FONT_SIZE = 300
const WORD_BASELINE = 362
const LOCKUP_W = WORD_X + WORD_WIDTH + 8

type LogoProps = SVGProps<SVGSVGElement> & {
  /** Fade the logo in once. */
  animated?: boolean
  /** Same as `animated`; kept for the splash call site. */
  draw?: boolean
}

function MarkArt() {
  return (
    <>
      <rect width="512" height="512" rx="115.5" fill={TILE_NAVY} />
      <path
        d="M256 92 L388 140 V252 C388 330 332 384 256 420 C180 384 124 330 124 252 V140 Z"
        fill="none"
        stroke={SHIELD_WHITE}
        strokeWidth="30"
        strokeLinejoin="round"
      />
      <path
        d="M196 262 L244 310 L392 150"
        fill="none"
        stroke={CHECK_ORANGE}
        strokeWidth="42"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  )
}

export function LogoMark({ animated, draw, className, ...rest }: LogoProps) {
  return (
    <svg
      viewBox="0 0 512 512"
      role="img"
      aria-label={PRODUCT_NAME}
      className={cn('h-8 w-auto', (animated || draw) && 'brand-fade-in', className)}
      {...rest}
    >
      <MarkArt />
    </svg>
  )
}

export function Logo({ animated, draw, className, ...rest }: LogoProps) {
  const gradientId = useId()
  return (
    <svg
      viewBox={`0 0 ${LOCKUP_W} 512`}
      role="img"
      aria-label={PRODUCT_NAME}
      className={cn('h-8 w-auto', (animated || draw) && 'brand-fade-in', className)}
      {...rest}
    >
      <defs>
        {/* 105 degrees across the wordmark: left to right, sloping slightly down. */}
        <linearGradient
          id={gradientId}
          gradientUnits="userSpaceOnUse"
          x1={WORD_X}
          y1="236"
          x2={WORD_X + WORD_WIDTH}
          y2="276"
        >
          <stop offset="0" stopColor={GRADIENT_BLUE} />
          <stop offset="1" stopColor={GRADIENT_ORANGE} />
        </linearGradient>
      </defs>
      <MarkArt />
      <text
        x={WORD_X}
        y={WORD_BASELINE}
        fill={`url(#${gradientId})`}
        fontFamily="var(--font-outfit), ui-sans-serif, system-ui, sans-serif"
        fontSize={WORD_FONT_SIZE}
        fontWeight="700"
        textLength={WORD_WIDTH}
        lengthAdjust="spacingAndGlyphs"
        aria-hidden="true"
      >
        {PRODUCT_NAME}
      </text>
    </svg>
  )
}

/** Full-screen brand splash used by the tab's startup overlay. */
export function BrandSplash() {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-slate-50 dark:bg-slate-950">
      <Logo draw className="h-14 w-auto sm:h-[4.5rem]" />
    </div>
  )
}

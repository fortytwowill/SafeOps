// Regenerates the brand artwork from the SafeOps mark: PWA manifest icons, apple-touch icon,
// PNG favicon fallback, SVG favicon, push badge, README logo (light and dark) and the social
// preview banner. Keep the art in sync with components/brand-logo.tsx. Run from anywhere:
//
//   bun apps/web/scripts/generate-brand-icons.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const NAVY = '#011034'
const WHITE = '#FEFDFD'
const ORANGE = '#FE9703'
// Wordmark gradient: hsl(208 90% 52%) to hsl(28 92% 54%), as brand-logo.tsx. The dark
// README variant lifts the blue so it keeps contrast on a dark background.
const WORD_BLUE = '#168CF3'
const WORD_BLUE_DARK = '#5AADF6'
const WORD_ORANGE = '#F6821E'

const SHIELD = 'M256 92 L388 140 V252 C388 330 332 384 256 420 C180 384 124 330 124 252 V140 Z'
const CHECK = 'M196 262 L244 310 L392 150'

// "SafeOps" in Outfit Bold as outlines on the lockup grid: 300 high, baseline 362, from x 572,
// squeezed to 1000 wide, the same as the live <text> in brand-logo.tsx. Outlines, because
// GitHub and librsvg have no Outfit font and would draw live text in a fallback face.
const WORDMARK = readFileSync(
  new URL('./safeops-wordmark-path.txt', import.meta.url),
  'utf8',
).trim()

// The shield and check, scaled about the centre of the 512 grid.
const art = (shield, check, scale = 1) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <path d="${SHIELD}" fill="none" stroke="${shield}" stroke-width="30" stroke-linejoin="round" />
    <path d="${CHECK}" fill="none" stroke="${check}" stroke-width="42" stroke-linecap="round" stroke-linejoin="round" />
  </g>`

// Navy tile; rounded for icons that are shown as-is, square when the platform masks it.
const tile = ({ rounded, scale }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" ${rounded ? 'rx="115.5" ' : ''}fill="${NAVY}" />${art(WHITE, ORANGE, scale)}
</svg>`

// Monochrome silhouette for the Android push badge: the platform keeps only the alpha channel.
const badgeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${art('#fff', '#fff', 1.1)}
</svg>`

// Mark tile plus "SafeOps" wordmark on the 1580 x 512 lockup grid (wordmark at x 572).
const lockupArt = (blue) => `
  <rect width="512" height="512" rx="115.5" fill="${NAVY}" />${art(WHITE, ORANGE, 1)}
  <defs>
    <linearGradient id="word" gradientUnits="userSpaceOnUse" x1="572" y1="236" x2="1572" y2="276">
      <stop offset="0" stop-color="${blue}" />
      <stop offset="1" stop-color="${WORD_ORANGE}" />
    </linearGradient>
  </defs>
  <path d="${WORDMARK}" fill="url(#word)" />`

const logo = (
  blue,
) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1580 512" role="img" aria-label="SafeOps">${lockupArt(blue)}
</svg>`

// 1600 x 800 banner, the GitHub social preview: the generated scene shows on the right and a
// scrim in the page surface colour keeps the left clear for the lockup and headline. The scene
// is .github/assets/safeops-banner-scene.webp, made with gpt-image-2 from the prompt beside it.
const SURFACE = '#F5F7FB'
const bannerOverlay = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 800" font-family="Outfit, Helvetica, Arial, sans-serif">
  <defs>
    <linearGradient id="scrim" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1600" y2="0">
      <stop offset="0.48" stop-color="${SURFACE}" />
      <stop offset="0.68" stop-color="${SURFACE}" stop-opacity="0" />
    </linearGradient>
  </defs>
  <rect width="1600" height="800" fill="url(#scrim)" />
  <g transform="translate(110 150) scale(0.4)">${lockupArt(WORD_BLUE)}</g>
  <rect x="110" y="400" width="96" height="6" rx="3" fill="${ORANGE}" />
  <g font-size="56" font-weight="700" fill="${NAVY}">
    <text x="110" y="480">Health, Safety &amp;</text>
    <text x="110" y="546">Environment for</text>
    <text x="110" y="612">industrial construction.</text>
  </g>
  <g font-size="26" fill="#475569">
    <text x="110" y="690">Incidents, inspections, training, equipment</text>
    <text x="110" y="726">and permits in one multi-tenant platform.</text>
  </g>
</svg>`

const here = dirname(fileURLToPath(import.meta.url))
const webRoot = join(here, '..')
const repoRoot = join(webRoot, '../..')
const iconsDir = join(webRoot, 'public/icons')
const assetsDir = join(repoRoot, '.github/assets')
mkdirSync(iconsDir, { recursive: true })
mkdirSync(assetsDir, { recursive: true })

const render = (svg, size, file) =>
  sharp(Buffer.from(svg), { density: 300 })
    .resize(size, size)
    .png()
    .toFile(file)
    .then(() => console.log('  ✓', file))

const rounded = tile({ rounded: true, scale: 1 })
const squareSafe = tile({ rounded: false, scale: 0.8 })

writeFileSync(join(webRoot, 'src/app/icon0.svg'), `${rounded}\n`)
writeFileSync(join(assetsDir, 'safeops-logo.svg'), `${logo(WORD_BLUE)}\n`)
writeFileSync(join(assetsDir, 'safeops-logo-dark.svg'), `${logo(WORD_BLUE_DARK)}\n`)
await Promise.all([
  render(rounded, 192, join(iconsDir, 'icon-192.png')),
  render(rounded, 512, join(iconsDir, 'icon-512.png')),
  render(squareSafe, 512, join(iconsDir, 'maskable-512.png')),
  render(squareSafe, 180, join(webRoot, 'src/app/apple-icon.png')),
  render(rounded, 64, join(webRoot, 'src/app/icon1.png')),
  render(badgeSvg, 72, join(iconsDir, 'badge-72.png')),
  sharp(join(assetsDir, 'safeops-banner-scene.webp'))
    .resize(1600, 800, { fit: 'cover' })
    .composite([{ input: Buffer.from(bannerOverlay) }])
    .png({ palette: true })
    .toFile(join(assetsDir, 'safeops-banner.png'))
    .then(() => console.log('  ✓', join(assetsDir, 'safeops-banner.png'))),
])
console.log('Brand icons regenerated.')

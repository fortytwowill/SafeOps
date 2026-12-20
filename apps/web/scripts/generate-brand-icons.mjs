// Regenerates the brand icons (PWA manifest icons, apple-touch icon, PNG favicon
// fallback, SVG favicon, push badge) from the SafeOps mark. Keep the art in sync
// with components/brand-logo.tsx. Run from anywhere:
//
//   bun apps/web/scripts/generate-brand-icons.mjs

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const NAVY = '#011034'
const WHITE = '#FEFDFD'
const ORANGE = '#FE9703'

const SHIELD = 'M256 92 L388 140 V252 C388 330 332 384 256 420 C180 384 124 330 124 252 V140 Z'
const CHECK = 'M196 262 L244 310 L392 150'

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

const here = dirname(fileURLToPath(import.meta.url))
const webRoot = join(here, '..')
const iconsDir = join(webRoot, 'public/icons')
mkdirSync(iconsDir, { recursive: true })

const render = (svg, size, file) =>
  sharp(Buffer.from(svg), { density: 300 })
    .resize(size, size)
    .png()
    .toFile(file)
    .then(() => console.log('  ✓', file))

const rounded = tile({ rounded: true, scale: 1 })
const squareSafe = tile({ rounded: false, scale: 0.8 })

writeFileSync(join(webRoot, 'src/app/icon0.svg'), `${rounded}\n`)
await Promise.all([
  render(rounded, 192, join(iconsDir, 'icon-192.png')),
  render(rounded, 512, join(iconsDir, 'icon-512.png')),
  render(squareSafe, 512, join(iconsDir, 'maskable-512.png')),
  render(squareSafe, 180, join(webRoot, 'src/app/apple-icon.png')),
  render(rounded, 64, join(webRoot, 'src/app/icon1.png')),
  render(badgeSvg, 72, join(iconsDir, 'badge-72.png')),
])
console.log('Brand icons regenerated.')

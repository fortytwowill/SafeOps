// Regenerates the brand artwork from the SafeOps mark: PWA manifest icons, apple-touch icon,
// PNG favicon fallback, SVG favicon, push badge, README logo (light and dark) and the banner.
// The mark's paths come from src/components/brand-mark.ts, the ones components/brand-logo.tsx
// draws. The banner step needs, when not on macOS, an installed Chrome. Run from anywhere:
//
//   bun apps/web/scripts/generate-brand-icons.mjs

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { MARK_ORANGE_PATH, MARK_WHITE_PATH } from '../src/components/brand-mark.ts'

const NAVY = '#011034'
const WHITE = '#FEFDFD'
const ORANGE = '#FE9703'
// Wordmark gradient: hsl(208 90% 52%) to hsl(28 92% 54%), as brand-logo.tsx. The dark
// README variant lifts the blue so it keeps contrast on a dark background.
const WORD_BLUE = '#168CF3'
const WORD_BLUE_DARK = '#5AADF6'
const WORD_ORANGE = '#F6821E'

// "SafeOps" in Allo Bold as outlines on the lockup grid: 300 high, baseline 362, from x 572,
// squeezed to 1000 wide, the same as the live <text> in brand-logo.tsx. Outlines, because
// GitHub and librsvg have no Allo font and would draw live text in a fallback face.
const WORDMARK = readFileSync(
  new URL('./safeops-wordmark-path.txt', import.meta.url),
  'utf8',
).trim()

// The mark, scaled about the centre of the 512 grid.
const art = (white, orange, scale = 1) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill-rule="evenodd">
    <path d="${MARK_WHITE_PATH}" fill="${white}" />
    <path d="${MARK_ORANGE_PATH}" fill="${orange}" />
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

// 1600 x 800 banner, shown in the README and uploaded as the GitHub social preview. The scene
// (.github/assets/safeops-banner-scene.webp, made with gpt-image-2 from the prompt beside it)
// shows on the right, and a scrim in the page surface colour keeps the left clear for the lockup
// and headline. The scene box is 1440 wide and anchored right: at that size the 3:2 scene keeps
// the hard hat, the tablet and both hands in frame, and its left edge hides under the scrim.
// A browser draws the banner, because the text is set in Allo, the app's typeface, which sharp
// does not have. Allo is read from the allo-font package, as the app does.
const SURFACE = '#F5F7FB'
const bannerPage = (scene, font) => `<!doctype html><html><head><meta charset="utf-8">
<style>
  @font-face { font-family: "Allo"; font-weight: 100 900; src: url(data:font/woff2;base64,${font}) format("woff2"); }
  html, body { margin: 0; }
  body { width: 1600px; height: 800px; position: relative; overflow: hidden; }
  img, svg { position: absolute; top: 0; height: 800px; }
  img { right: 0; width: 1440px; object-fit: cover; object-position: 50% 4%; }
  svg { left: 0; width: 1600px; }
</style></head><body>
<img src="data:image/webp;base64,${scene}" alt="">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 800" font-family="Allo, sans-serif">
  <defs>
    <linearGradient id="scrim" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1600" y2="0">
      <stop offset="0.47" stop-color="${SURFACE}" />
      <stop offset="0.6" stop-color="${SURFACE}" stop-opacity="0" />
    </linearGradient>
  </defs>
  <rect width="1600" height="800" fill="url(#scrim)" />
  <g transform="translate(110 150) scale(0.4)">${lockupArt(WORD_BLUE)}</g>
  <rect x="110" y="400" width="96" height="6" rx="3" fill="${ORANGE}" />
  <g font-size="56" font-weight="700" fill="${NAVY}">
    <text x="110" y="480">Health, Safety &amp;</text>
    <text x="110" y="546">Environment for</text>
    <text x="110" y="612">industrial sites.</text>
  </g>
  <g font-size="26" fill="#475569">
    <text x="110" y="690">Incidents, inspections, training, equipment</text>
    <text x="110" y="726">and permits in one multi-tenant platform.</text>
  </g>
</svg></body></html>`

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

// Bun.WebView is headless WebKit on macOS and Chrome elsewhere. document.fonts.check() answers
// true when a font never loaded, so the guard counts the faces that load() returns.
const renderBanner = async (file) => {
  const scene = readFileSync(join(assetsDir, 'safeops-banner-scene.webp')).toString('base64')
  const font = readFileSync(
    fileURLToPath(import.meta.resolve('allo-font/fonts/webfonts/AlloVariableFriendly.woff2')),
  ).toString('base64')
  const view = new Bun.WebView({ width: 1600, height: 800 })
  try {
    await view.navigate(
      `data:text/html;base64,${Buffer.from(bannerPage(scene, font)).toString('base64')}`,
    )
    const loaded = await view.evaluate(`(async () => {
      await document.images[0].decode()
      const faces = await Promise.all([
        document.fonts.load('700 56px Allo'),
        document.fonts.load('400 26px Allo'),
      ])
      return faces.every((loaded) => loaded.length > 0)
    })()`)
    if (!loaded) {
      throw new Error('Allo did not load; the banner text would use a fallback face.')
    }
    // The screenshot is 3200 x 1600 on a 2x display.
    const shot = Buffer.from(await (await view.screenshot()).arrayBuffer())
    await sharp(shot).resize(1600, 800).png({ palette: true }).toFile(file)
    console.log('  ✓', file)
  } finally {
    view.close()
  }
}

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
  renderBanner(join(assetsDir, 'safeops-banner.png')),
])
console.log('Brand icons regenerated.')

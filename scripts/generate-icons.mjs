// Renders the app icon (sunburst + horns motif) to PNG using the bundled Chromium.
// Usage: node scripts/generate-icons.mjs
import { chromium } from 'playwright'
import { writeFileSync, mkdirSync } from 'node:fs'

const rays = Array.from({ length: 8 }, (_, i) => `<path transform="rotate(${i * 45})" d="M0 -40 L7 -9 L0 0 L-7 -9 Z" fill="#e8734a"/>`).join('')
const svg = (size, withBg) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-64 -64 128 128">
  ${withBg ? '<rect x="-64" y="-64" width="128" height="128" rx="28" fill="#2a1d38"/>' : ''}
  <path d="M-34 -10 C-46 -30 -48 -46 -40 -60 C-36 -44 -26 -32 -16 -24 Z" fill="#f3e9f7"/>
  <path d="M34 -10 C46 -30 48 -46 40 -60 C36 -44 26 -32 16 -24 Z" fill="#f3e9f7"/>
  <path d="M-40 -60 C-38 -52 -34 -46 -30 -42 L-36 -40 Z M40 -60 C38 -52 34 -46 30 -42 L36 -40 Z" fill="#9b6ad8"/>
  <g transform="translate(0 10)">${rays}<circle r="10" fill="#ffd6a8"/></g>
</svg>`

// Set CHROMIUM_PATH to use a specific Chromium build instead of Playwright's download.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const page = await browser.newPage()
mkdirSync('resources', { recursive: true })
for (const [file, size, bg] of [['resources/icon.png', 512, true], ['resources/tray.png', 64, false]]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, bg)}</body></html>`)
  writeFileSync(file, await page.screenshot({ omitBackground: true }))
  console.log('wrote', file)
}
await browser.close()

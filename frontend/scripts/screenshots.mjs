// Capture README screenshots from the running app (real data, real AI answers).
// Usage: node scripts/screenshots.mjs   (app on :5173, API on :8000)
import { chromium } from '@playwright/test'

const OUT = '../docs/images'
const base = process.env.BASE_URL ?? 'http://localhost:5173'
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })

async function shot(path, name, prepare) {
  await page.goto(base + path)
  await page.waitForLoadState('networkidle')
  if (prepare) await prepare()
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log('saved', name)
}

await shot('/', 'dashboard')
await shot('/explore', 'explorer', () => page.getByRole('complementary', { name: 'Node details' }).getByRole('heading').waitFor())
await shot('/papers', 'papers', async () => {
  await page.getByRole('textbox', { name: 'Search papers' }).fill('using graphs to recommend products to users')
  await page.getByText(/for “using graphs/).waitFor()
})
await shot('/papers/W2766453196', 'paper-detail')
await shot('/about', 'about')
if (!process.env.SKIP_AI) await shot('/assistant', 'assistant', async () => {
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByRole('textbox', { name: 'Your question' }).fill('Show the co-authors of Thomas Kipf and the papers they wrote together')
  await page.getByRole('button', { name: 'Ask' }).click()
  await page.locator('article .prose-answer').first().waitFor({ timeout: 120_000 })
  // scroll so the question sits just below the sticky header
  await page.evaluate(() => {
    const top = document.querySelector('article')?.getBoundingClientRect().top + window.scrollY
    window.scrollTo(0, top - 90)
  })
})
await browser.close()

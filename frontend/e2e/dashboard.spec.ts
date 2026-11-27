import { expect, test } from './fixtures'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

test('key figures come from the live graph', async ({ page, request, allowConsoleErrors }) => {
  void allowConsoleErrors
  const overview = await (await request.get('/api/stats/overview')).json()
  const figures = page.getByRole('region', { name: 'Key figures' })
  await expect(figures).toContainText(overview.nodes.Paper.toLocaleString('en'))
  await expect(figures).toContainText(overview.relationships.CITES.toLocaleString('en'))
})

test('chart, trend table, rankings and clusters render', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Emerging topics' })).toBeVisible()
  await expect(page.locator('table').first().locator('tbody tr')).not.toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Most influential papers' })).toBeVisible()
  await expect(page.locator('ol li a')).toHaveCount(8)
  await expect(page.getByRole('heading', { name: 'Central researchers' })).toBeVisible()
  await expect(page.getByText(/papers from \d{4} to \d{4}/).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Recent and already influential' })).toBeVisible()
})

test('influential paper links open the paper page', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const first = page.locator('ol li a').first()
  const title = (await first.textContent())!.trim()
  await first.click()
  await expect(page).toHaveURL(/\/papers\/W\d+/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
})

test('researcher links open the explorer focused on that author', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const author = page.locator('section', { has: page.getByRole('heading', { name: 'Central researchers' }) }).locator('tbody tr a').first()
  const name = (await author.textContent())!.trim()
  await author.click()
  await expect(page).toHaveURL(/\/explore\?q=/)
  await expect(page.getByRole('complementary', { name: 'Node details' }).getByRole('heading')).toHaveText(name)
})

test('header buttons lead to explorer and assistant', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('link', { name: 'Explore the graph' }).click()
  await expect(page).toHaveURL('/explore')
  await page.goBack()
  await page.getByRole('link', { name: 'Ask a question' }).click()
  await expect(page).toHaveURL('/assistant')
})

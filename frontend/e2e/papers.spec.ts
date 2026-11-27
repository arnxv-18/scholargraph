import { expect, test } from './fixtures'

const results = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Results' }).locator('article')

test.beforeEach(async ({ page }) => {
  await page.goto('/papers')
  await expect(results(page).first()).toBeVisible()
})

test('default view lists the most influential papers', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await expect(page.getByText(/most influential first/)).toBeVisible()
  expect(await results(page).count()).toBe(30)
})

test('semantic search returns relevant papers with relevance scores and snippets', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('textbox', { name: 'Search papers' }).fill('suggesting items to users based on past behaviour')
  await expect(page.getByText(/for “suggesting items/)).toBeVisible()
  const first = results(page).first()
  await expect(first).toContainText('Relevance')
  await expect(first).toContainText(/recommend/i)
  await expect(first.locator('p')).not.toBeEmpty()
})

test('keyword mode uses BM25 scores', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('radio', { name: 'Keyword' }).click()
  await page.getByRole('textbox', { name: 'Search papers' }).fill('knowledge graph embedding')
  await expect(results(page).first()).toContainText('BM25')
})

test('year filter restricts results', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('textbox', { name: 'From year' }).fill('2022')
  await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible()
  await expect.poll(async () => {
    const years = await results(page).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-year'))))
    return years.length > 0 && years.every((y) => y >= 2022)
  }).toBe(true)
})

test('invalid year range is flagged and empty results show a message', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('textbox', { name: 'From year' }).fill('2030')
  await page.getByRole('textbox', { name: 'To year' }).fill('2020')
  await expect(page.getByText('“From” is after “To”.')).toBeVisible()
  await expect(page.getByText(/No papers match these filters/)).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(results(page).first()).toBeVisible()
})

test('topic filter and sort by citations', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('combobox', { name: 'Topic' }).selectOption({ index: 1 })
  const topic = await page.getByRole('combobox', { name: 'Topic' }).inputValue()
  await expect(results(page).first()).toContainText(topic)
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption('citations')
  await expect.poll(async () => {
    const c = (await results(page).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-citations')))))
    return c.length > 1 && c.every((v, i) => i === 0 || c[i - 1] >= v)
  }).toBe(true)
})

test('opening a paper shows metrics, abstract and related-paper tabs', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const link = results(page).first().getByRole('link')
  const title = (await link.textContent())!.trim()
  await link.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
  await expect(page.getByRole('region', { name: 'Metrics' })).toContainText('PageRank')
  await expect(page.getByRole('heading', { name: 'Abstract' })).toBeVisible()
  for (const tab of ['Shared references', 'Co-cited', 'References', 'Cited by', 'Semantically similar']) {
    await page.getByRole('tab', { name: new RegExp(tab) }).click()
    await expect(page.getByRole('tab', { name: new RegExp(tab) })).toHaveAttribute('aria-selected', 'true')
  }
  await expect(page.locator('article').first()).toBeVisible()
  await page.getByRole('link', { name: 'View in graph' }).click()
  await expect(page.getByRole('complementary', { name: 'Node details' }).getByRole('heading')).toHaveText(title)
})

test('unknown paper id shows the 404 page', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors() // the 404 response is logged by the browser
  await page.goto('/papers/W0')
  await expect(page.getByRole('heading', { name: 'This page is not in the graph' })).toBeVisible()
})

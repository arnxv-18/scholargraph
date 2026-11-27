import { expect, graphNodeCount, graphZoom, tapNode, test } from './fixtures'

const panel = (page: import('@playwright/test').Page) => page.getByRole('complementary', { name: 'Node details' })

test.beforeEach(async ({ page }) => {
  await page.goto('/explore')
  await expect(panel(page).getByRole('heading')).toHaveText('Graph Attention Networks')
})

test('initial neighbourhood graph is drawn with a details panel', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  expect(await graphNodeCount(page)).toBeGreaterThan(10)
  await expect(panel(page)).toContainText('Connections in the graph')
  await expect(panel(page)).toContainText('Citations')
  await expect(panel(page)).toContainText('PageRank')
  await expect(panel(page)).toContainText('2017')
  await expect(panel(page)).not.toContainText('2,017')
})

test('autocomplete search loads another entity', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const box = page.getByRole('combobox', { name: 'Search the graph' })
  await box.fill('Leskovec')
  await expect(page.getByRole('option').first()).toContainText('Jure Leskovec')
  await box.press('Enter')
  await expect(panel(page).getByRole('heading')).toHaveText('Jure Leskovec')
  await expect(panel(page)).toContainText('Co-authors')
})

test('clicking a node shows its details; double-click expands the graph', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const before = await graphNodeCount(page)
  const name = await tapNode(page, 3)
  await expect(panel(page).getByRole('heading')).toHaveText(name)
  await tapNode(page, 3, 'dbltap')
  await expect.poll(() => graphNodeCount(page)).toBeGreaterThan(before)
})

test('Expand and Focus buttons work', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const before = await graphNodeCount(page)
  const name = await tapNode(page, 5)
  await expect(panel(page).getByRole('heading')).toHaveText(name)
  await panel(page).getByRole('button', { name: 'Expand' }).click()
  await expect.poll(() => graphNodeCount(page)).toBeGreaterThan(before)
  await panel(page).getByRole('button', { name: 'Focus' }).click()
  await expect(panel(page).getByRole('heading')).toHaveText(name)
})

test('legend toggles hide and show node categories', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const total = await graphNodeCount(page, true)
  const authors = page.getByRole('button', { name: /^Author \d+$/ })
  await authors.click()
  await expect(authors).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => graphNodeCount(page, true)).toBeLessThan(total)
  await authors.click()
  await expect.poll(() => graphNodeCount(page, true)).toBe(total)
})

test('zoom controls change the zoom level', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const z0 = await graphZoom(page)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  expect(await graphZoom(page)).toBeGreaterThan(z0)
  await page.getByRole('button', { name: 'Zoom out' }).click()
  await page.getByRole('button', { name: 'Zoom out' }).click()
  expect(await graphZoom(page)).toBeLessThan(z0)
  await page.getByRole('button', { name: 'Fit graph' }).click()
  // after "fit", the whole graph is inside the visible canvas
  const inView = await page.getByTestId('graph-canvas').evaluate((el) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cy = (el as any)._cy
    const bb = cy.elements().renderedBoundingBox()
    return bb.x1 >= -1 && bb.y1 >= -1 && bb.x2 <= cy.width() + 1 && bb.y2 <= cy.height() + 1
  })
  expect(inView).toBe(true)
})

test('similarity toggle re-queries without SIMILAR_TO edges', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const similarEdges = () =>
    page.getByTestId('graph-canvas').evaluate(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (el) => (el as any)._cy.edges('[type = "SIMILAR_TO"]').length as number,
    )
  expect(await similarEdges()).toBeGreaterThan(0)
  await page.getByLabel('Similarity edges').uncheck()
  await expect.poll(similarEdges).toBe(0)
})

test('find a connection traces a multi-hop path between two authors', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.getByRole('radio', { name: 'Find a connection' }).click()
  const trace = page.getByRole('button', { name: 'Trace path' })
  await expect(trace).toBeDisabled()
  const from = page.getByRole('combobox', { name: 'Connection start' })
  await from.fill('Jure Leskovec')
  await expect(page.getByRole('option').first()).toContainText('Leskovec')
  await from.press('Enter')
  const to = page.getByRole('combobox', { name: 'Connection end' })
  await to.fill('Geoffrey Hinton')
  await expect(page.getByRole('option').first()).toContainText('Hinton')
  await to.press('Enter')
  await trace.click()
  await expect(page.getByText(/shortest path.* \d steps?/)).toBeVisible()
  expect(await graphNodeCount(page)).toBeGreaterThanOrEqual(3)
})

test('paper page link from the details panel', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await panel(page).getByRole('link', { name: 'Paper page' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Graph Attention Networks')
})

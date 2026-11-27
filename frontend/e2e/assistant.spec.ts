import { expect, test } from './fixtures'

/**
 * The first two tests call the real Gemini API through the backend and only run
 * with E2E_REAL_AI=1, because the free tier allows few requests a day. Everything
 * else is deterministic: it uses the read-only Cypher console or mocks the AI
 * endpoints to test each state of the page.
 */
const realAI = process.env.E2E_REAL_AI === '1'

test.beforeEach(async ({ page }) => {
  await page.goto('/assistant')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
})

test('graph question → validated Cypher → grounded answer (real Gemini)', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  test.skip(!realAI, 'set E2E_REAL_AI=1 to run tests that call Gemini')
  test.setTimeout(150_000)
  await page.getByRole('textbox', { name: 'Your question' }).fill('Which institution is Jure Leskovec affiliated with?')
  await page.getByRole('button', { name: 'Ask' }).click()
  const answer = page.getByRole('region', { name: 'Conversation' }).locator('article').last()
  await expect(answer.locator('.prose-answer')).toContainText('Stanford', { timeout: 120_000 })
  await answer.getByRole('tab', { name: 'Cypher query' }).click()
  await expect(answer.locator('pre')).toContainText('MATCH')
  await expect(answer.getByText('Checked as read-only before it ran')).toBeVisible()
  await answer.getByRole('tab', { name: /Result rows/ }).click()
  await expect(answer.locator('table tbody tr')).not.toHaveCount(0)
  // appears in the session history
  await expect(page.getByRole('button', { name: /Jure Leskovec affiliated/ })).toBeVisible()
})

test('literature question → answer citing linked source papers (real Gemini)', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  test.skip(!realAI, 'set E2E_REAL_AI=1 to run tests that call Gemini')
  test.setTimeout(150_000)
  await page.getByRole('radio', { name: 'Literature Q&A' }).click()
  await page.getByRole('button', { name: /knowledge graphs reduce hallucinations/ }).click()
  const answer = page.getByRole('region', { name: 'Conversation' }).locator('article').last()
  await expect(answer.getByText('Papers this answer is based on')).toBeVisible({ timeout: 120_000 })
  const sources = answer.locator('ol li a')
  expect(await sources.count()).toBeGreaterThanOrEqual(5)
  await sources.first().click()
  await expect(page).toHaveURL(/\/papers\/W\d+/)
})

test('AI errors are shown to the user (mocked 503)', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors()
  await page.route('**/api/ai/query', (r) =>
    r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Gemini is temporarily overloaded. Please try again in a moment.' }) }),
  )
  await page.getByRole('textbox', { name: 'Your question' }).fill('Who are the top authors?')
  await page.getByRole('button', { name: 'Ask' }).click()
  await expect(page.getByRole('alert')).toContainText('temporarily overloaded')
})

test('mocked answer renders answer, graph, rows and Cypher tabs', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.route('**/api/ai/query', (r) =>
    r.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true, question: 'q', cypher: 'MATCH (a:Author) RETURN a LIMIT 2', reasoning: 'Authors.', answer: '**Two** authors found.',
        attempts: [{ cypher: 'MATCH (n) DELETE n', error: 'Rejected by guard' }], columns: ['a'],
        rows: [{ a: { id: '1', label: 'Author', name: 'Ada', properties: { name: 'Ada' } } }, { a: { id: '2', label: 'Author', name: 'Alan', properties: { name: 'Alan' } } }],
        graph: { nodes: [{ id: '1', label: 'Author', name: 'Ada', properties: {} }, { id: '2', label: 'Author', name: 'Alan', properties: {} }], edges: [] },
        row_count: 2, elapsed_ms: 42,
      }),
    }),
  )
  await page.getByRole('textbox', { name: 'Your question' }).fill('List two authors')
  await page.getByRole('button', { name: 'Ask' }).click()
  const answer = page.getByRole('region', { name: 'Conversation' }).locator('article').last()
  await expect(answer.locator('strong')).toHaveText('Two')
  await expect(answer.getByText('corrected automatically')).toBeVisible()
  await expect(answer.getByTestId('graph-view')).toBeVisible()
  await answer.getByRole('tab', { name: /Result rows/ }).click()
  await expect(answer.locator('tbody tr')).toHaveCount(2)
  await answer.getByRole('tab', { name: 'Cypher query' }).click()
  await expect(answer.locator('pre')).toHaveText('MATCH (a:Author) RETURN a LIMIT 2')
})

test('history persists across reloads and can be cleared', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.route('**/api/ai/research', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ question: 'q', answer: 'See [1].', sources: [{ id: 'W2766453196', title: 'Graph Attention Networks', year: 2017, authors: ['A'], topics: [], venue: null, citedBy: 1, citedInCorpus: 1, score: 0.9 }] }) }),
  )
  await page.getByRole('radio', { name: 'Literature Q&A' }).click()
  await page.getByRole('textbox', { name: 'Your question' }).fill('What is a GAT?')
  await page.getByRole('button', { name: 'Ask' }).click()
  await expect(page.getByRole('link', { name: '[1]' })).toHaveAttribute('href', '/papers/W2766453196')
  await page.reload()
  await expect(page.getByRole('button', { name: 'What is a GAT?' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear conversation' }).click()
  await expect(page.getByText('Questions you ask appear here.')).toBeVisible()
})

test('input validation: Ask is disabled for empty or too-short questions', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  const ask = page.getByRole('button', { name: 'Ask' })
  await expect(ask).toBeDisabled()
  await page.getByRole('textbox', { name: 'Your question' }).fill('hi')
  await expect(ask).toBeDisabled()
  await page.getByRole('textbox', { name: 'Your question' }).fill('hi there')
  await expect(ask).toBeEnabled()
})

test('Cypher console runs a safe query and rejects a write', async ({ page, allowConsoleErrors }) => {
  allowConsoleErrors() // the rejected write returns HTTP 400, which the browser logs
  await page.getByRole('button', { name: /Cypher console/ }).click()
  const editor = page.getByRole('textbox', { name: 'Cypher query' })
  await page.getByRole('button', { name: 'Run query' }).click()
  await expect(page.getByText(/^10 rows$/)).toBeVisible()
  await editor.fill('MATCH (n) DETACH DELETE n RETURN 1')
  await page.getByRole('button', { name: 'Run query' }).click()
  await expect(page.getByRole('alert')).toContainText("Rejected: Write/admin operation 'DETACH'")
})

test('without an API key the assistant explains why it is disabled (mocked health)', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.route('**/api/health', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ database: 'ok', ai_enabled: false, llm_model: null }) }))
  await page.reload()
  await expect(page.getByText(/assistant is not available because no language model/)).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Your question' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /Cypher console/ })).toBeEnabled()
})

test('a question that could not be turned into a usable query shows the reason', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  await page.route('**/api/ai/query', (r) =>
    r.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false, question: 'q', cypher: 'MATCH (n) DELETE n', error: "Rejected by guard: Write/admin operation 'DELETE' is not allowed",
        attempts: [{ cypher: 'x', error: 'e' }, { cypher: 'MATCH (n) DELETE n', error: 'e' }], answer: 'I could not produce a valid query.',
        columns: [], rows: [], graph: { nodes: [], edges: [] },
      }),
    }),
  )
  await page.getByRole('textbox', { name: 'Your question' }).fill('Delete everything please')
  await page.getByRole('button', { name: 'Ask' }).click()
  const answer = page.getByRole('region', { name: 'Conversation' }).locator('article').last()
  await expect(answer.getByRole('alert')).toContainText("'DELETE' is not allowed")
  await answer.getByRole('tab', { name: 'Cypher query' }).click()
  await expect(answer.getByText('Checked as read-only before it ran')).toHaveCount(0)
})

test('an answer still arrives if the user leaves the page while it is being written', async ({ page, allowConsoleErrors }) => {
  void allowConsoleErrors
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/ai/research', async (r) => {
    await gate
    await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ question: 'q', answer: 'Delayed answer.', sources: [] }) })
  })
  await page.getByRole('radio', { name: 'Literature Q&A' }).click()
  await page.getByRole('textbox', { name: 'Your question' }).fill('A slow question')
  await page.getByRole('button', { name: 'Ask' }).click()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Papers', exact: true }).click()
  release()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Research Assistant' }).click()
  await expect(page.getByText('Delayed answer.')).toBeVisible()
})

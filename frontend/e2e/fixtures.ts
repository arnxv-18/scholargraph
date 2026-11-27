import { test as base, expect, type Page } from '@playwright/test'

/**
 * Every test fails if the page logs a console error or throws, unless the test
 * deliberately simulates a failure (then it calls `allowConsoleErrors()`).
 */
export const test = base.extend<{ consoleErrors: string[]; allowConsoleErrors: () => void }>({
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
    await use(errors)
  },
  allowConsoleErrors: async ({ consoleErrors }, use) => {
    let allowed = false
    await use(() => {
      allowed = true
    })
    if (!allowed) expect(consoleErrors, 'browser console errors').toEqual([])
  },
})

export { expect }

/** Number of nodes currently drawn by Cytoscape inside the first graph view. */
export async function graphNodeCount(page: Page, visibleOnly = false) {
  return page.getByTestId('graph-canvas').first().evaluate((el, vis) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cy = (el as any)._cy
    return vis ? cy.nodes(':visible').length : cy.nodes().length
  }, visibleOnly)
}

export async function graphZoom(page: Page) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.getByTestId('graph-canvas').first().evaluate((el) => (el as any)._cy.zoom())
}

/** Simulate a tap / double tap on the n-th node (canvas nodes have no DOM element). */
export async function tapNode(page: Page, index: number, event: 'tap' | 'dbltap' = 'tap') {
  return page.getByTestId('graph-canvas').first().evaluate(
    (el, [i, ev]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const node = (el as any)._cy.nodes()[i as number]
      node.emit(ev as string)
      return node.data('raw').name as string
    },
    [index, event] as const,
  )
}

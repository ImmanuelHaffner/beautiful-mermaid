/**
 * Flowcharts whose edges run against the flow, as a retry loop's do.
 */
import { describe, it, expect } from 'bun:test'
import { renderMermaidAscii } from '../ascii/index.ts'

// A create loop with two ways back to its first check: the two unlabelled edges into the root node `T` would make a
// fan-in bundle whose junction lies above row 0, which A* can never reach.
const RETRY_LOOP = `flowchart TD
  T{"Ours?"} -->|no| I["Refuse"]
  T -->|yes| S{"State?"}
  S -->|ready| R["Return it"]
  S -->|busy| E["Retry later"]
  S -->|pending| N{"Rounds left?"}
  N -->|no| X["Give up"]
  N -->|yes| C["Create"]
  C -->|done| R
  C -->|rejected| SC["Clean up"]
  C -->|taken| RN["Rename"]
  C -->|failed| F["Fail"]
  SC --> T
  RN --> T`

describe('back edges', () => {
  it('draws a loop with two ways back into its root node', () => {
    const output = renderMermaidAscii(RETRY_LOOP, { colorMode: 'none' })
    // A line drawn through a box splits its label.
    for (const label of ['Ours?', 'Refuse', 'State?', 'Return it', 'Retry later', 'Rounds left?', 'Give up', 'Create',
      'Clean up', 'Rename', 'Fail']) {
      expect(output).toContain(label)
    }
  })
})

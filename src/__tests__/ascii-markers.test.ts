/**
 * Tests for the optional markers of the ASCII renderer, which make the
 * direction of edges readable where lines leave a box or merge.
 */
import { describe, it, expect } from 'bun:test'
import { renderMermaidAscii } from '../ascii/index.ts'

const render = (source: string, options: Parameters<typeof renderMermaidAscii>[1] = {}) =>
  renderMermaidAscii(source, { colorMode: 'none', ...options })

describe('sourceMarks', () => {
  it('marks where a directed edge leaves its source', () => {
    expect(render('graph LR\nA --> B', { sourceMarks: true })).toContain('├╾───►')
    expect(render('graph TD\nA --> B', { sourceMarks: true })).toContain('╿')
  })

  it('marks an edge going left or up by its heavy end at the box', () => {
    // C → A leaves C to the west, and B → A leaves B upwards.
    const output = render('graph LR\nA\nB\nB --> A\nA --> A\nB --> C\nC --> A', { sourceMarks: true })
    expect(output).toContain('╼┤ C')
    expect(output).toContain('╽')
  })

  it('leaves undirected and bidirectional edges unmarked', () => {
    for (const source of ['graph LR\nA --- B', 'graph LR\nA <--> B']) {
      expect(render(source, { sourceMarks: true })).not.toMatch(/[╾╼╿╽]/)
    }
  })

  it('flips with a bottom-to-top flowchart', () => {
    const output = render('graph BT\nA --> B', { sourceMarks: true })
    expect(output).toContain('╽')
    expect(output).not.toContain('╿')
  })

  it('is off by default, and in ASCII mode', () => {
    expect(render('graph LR\nA --> B')).not.toContain('╾')
    expect(render('graph LR\nA --> B', { sourceMarks: true, useAscii: true })).toContain('|---->')
  })
})

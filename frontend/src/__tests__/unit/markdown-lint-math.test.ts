import { describe, expect, it } from 'vitest'
import { applyMarkdownLintIssue, lintMarkdownContent } from '../../services/markdown-lint'

describe('Markdown lint with math', () => {
  it('fixes a heading without altering inline or block math', () => {
    const formulas = 'Inline $a^2 + b^2 = c^2$.\n\n$$\n\\frac{1}{2} + x_i\n$$\n'
    const source = '#Title\n\n' + formulas
    const issues = lintMarkdownContent(source)
    const heading = issues.find(issue => issue.ruleId === 'MD018')
    if (!heading) throw new Error('Expected a heading spacing diagnostic')

    const fixed = applyMarkdownLintIssue(source, heading)
    expect(fixed).toBe('# Title\n\n' + formulas)
    expect(lintMarkdownContent(fixed)).toEqual([])
  })
})

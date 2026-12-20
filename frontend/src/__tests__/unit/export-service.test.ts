import { describe, expect, it } from 'vitest'
import { markdownToHtml, renderMarkdownDocument } from '../../services/export'

describe('export service', () => {
  it('sanitizes dangerous html from markdown output', async () => {
    const html = await markdownToHtml('Hello<script>alert(1)</script><img src="x" onerror="alert(1)">')

    expect(html).toContain('Hello')
    expect(html).toContain('<img src="x">')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
  })

  it('keeps Markdown links and images while removing unsafe attributes and URLs', async () => {
    const html = await markdownToHtml([
      '[Docs](https://example.org/docs?q=1&lang=pt)',
      '![Diagram](/diagram.png "Example")',
      '<a href="javascript:alert(1)" onclick="alert(1)">Unsafe</a>',
    ].join('\n\n'))
    const doc = new DOMParser().parseFromString(html, 'text/html')

    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.org/docs?q=1&lang=pt')
    const image = doc.querySelector('img')
    expect(image?.getAttribute('src')).toBe('/diagram.png')
    expect(image?.getAttribute('alt')).toBe('Diagram')
    expect(image?.getAttribute('title')).toBe('Example')
    const unsafe = doc.querySelectorAll('a')[1]
    expect(unsafe?.textContent).toBe('Unsafe')
    expect(unsafe.hasAttribute('href')).toBe(false)
    expect(unsafe.hasAttribute('onclick')).toBe(false)
  })

  it('wraps rendered markdown in the expected document container', async () => {
    const html = await renderMarkdownDocument('# Title', '<style>.markdown-body{color:black;}</style>')

    expect(html).toContain('<div class="markdown-body">')
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('.markdown-body{color:black;}')
  })
})

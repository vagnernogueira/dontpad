import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { Doc } from 'yjs'
import { syncDocumentContent } from '../document-sync'

const mock: { provider?: EventEmitter & { doc: Doc; synced: boolean } } = {}

vi.mock('y-websocket', () => ({
  WebsocketProvider: class extends EventEmitter {
    synced = false
    constructor(_url: string, _name: string, public doc: Doc) {
      super()
      mock.provider = this
    }
    destroy() {
      this.removeAllListeners()
    }
  },
}))

function start(currentContent: string) {
  return syncDocumentContent({
    currentContent,
    wsBaseUrl: 'ws://localhost',
    documentId: 'cold',
    content: 'new',
    readBack: async () => mock.provider!.doc.getText('codemirror').toString(),
  })
}

it('waits for the previous content when an older server signals sync too early', async () => {
  const result = start('old')
  const provider = mock.provider!
  const text = provider.doc.getText('codemirror')
  provider.synced = true
  provider.emit('sync', true)
  await Promise.resolve()
  expect(text.toString()).toBe('')
  text.insert(0, 'old')
  await result
  expect(text.toString()).toBe('new')
})

it('does not replace text changed between the HTTP read and the WebSocket sync', async () => {
  const result = start('')
  const provider = mock.provider!
  const text = provider.doc.getText('codemirror')
  text.insert(0, 'another edit')
  provider.synced = true
  provider.emit('sync', true)
  await expect(result).rejects.toThrow('Document changed')
  expect(text.toString()).toBe('another edit')
})

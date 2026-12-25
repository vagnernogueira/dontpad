// Run from stdin in the isolated runtime, without host npm dependencies.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const http = require('node:http')
const { setTimeout: delay } = require('node:timers/promises')
const WebSocket = require('ws')
const { WebsocketProvider } = require('y-websocket')
const Y = require('yjs')

const base = 'http://127.0.0.1'
const doc = 'ensaio/ação'
const path = encodeURI(doc)
const body = 'alteração <Yjs>'
const password = 'only-a-test'
const limit = setTimeout(() => { throw new Error('No response from the test image') }, 15000)

async function sync() {
  const ydoc = new Y.Doc()
  const provider = new WebsocketProvider('ws://127.0.0.1/api', path, ydoc,
    { WebSocketPolyfill: WebSocket, params: { password }, disableBc: true })
  try {
    await once(provider, 'sync')
    const text = ydoc.getText('codemirror')
    if (process.argv[2] === 'write') {
      assert.equal(text.toString(), '')
      text.insert(0, body)
      for (let attempt = 0; attempt < 50; attempt++) {
        const response = await fetch(base + '/' + path + '?raw&password=' + password)
        if ((await response.text()).includes('&lt;Yjs&gt;')) break
        await delay(50)
      }
    }
    assert.equal(text.toString(), body)
  } finally {
    provider.destroy()
    ydoc.destroy()
  }
}

async function main() {
  const worker = await fetch(base + '/sw.js?v=2')
  assert.equal(worker.status, 200)
  assert.equal(worker.headers.get('cache-control'), 'no-store, no-cache, must-revalidate')
  assert.match(await (await fetch(base + '/explorer')).text(), /id="app"/)
  assert.equal((await fetch(base + '/api/documents')).status, 403)
  assert.equal((await fetch(base + ':8081/')).status, 404)
  const [backend] = await once(http.get(base, { headers: { Host: 'dontpadsrv.vagnernogueira.com' } }), 'response')
  assert.equal(backend.statusCode, 404)
  backend.resume()
  await sync()
  if (process.argv[2] === 'write') {
    const result = await fetch(base + '/api/document-lock', {
      method: 'POST', body: JSON.stringify({ documentId: doc, password }),
      headers: { 'content-type': 'application/json' }
    })
    assert.equal(result.status, 200)
  }
  const response = await fetch(base + '/' + path + '?v=1&raw&password=' + password)
  assert.match(await response.text(), /alteração &lt;Yjs&gt;/)
  assert.equal((await fetch(base + '/' + path + '?raw')).status, 403)
  for (const prefix of ['', 'api/', 'socket/', 'ws/']) {
    const bad = new WebSocket('ws://127.0.0.1/' + prefix + path + '?password=invalid')
    assert.equal((await once(bad, 'close'))[0], 4403)
  }
  const admin = await fetch(base + '/api/documents', {
    headers: { 'x-docs-password': process.env.DOCUMENTS_MASTER_PASSWORD }
  })
  assert.deepEqual((await admin.json()).documents, [doc])
  console.log('SPA, API, WS, raw, lock and storage OK:', process.argv[2])
}
main().then(() => clearTimeout(limit)).catch(error => { console.error(error); process.exit(1) })

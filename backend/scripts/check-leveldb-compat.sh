#!/usr/bin/env bash
# Run two backend images against one disposable database. Neither needs a network.
set -euo pipefail
previous=${1:?provide the previous backend image}
candidate=${2:?provide the candidate backend image}
engine=${CONTAINER_ENGINE:-podman}
volume=$("$engine" volume create)
trap '"$engine" volume rm "$volume" >/dev/null' EXIT

check_image() {
  "$engine" run --rm -i --network none -v "$volume:/fixture" --entrypoint node "$1" - "$2" <<'NODE'
const assert = require('node:assert/strict')
const Y = require('yjs')
const { LeveldbPersistence } = require('y-leveldb')
const phase = Number(process.argv[2])
const name = 'compat/ação-📝'
const initial = 'base\n'
const expected = [initial, initial + 'x'.repeat(505), initial + 'x'.repeat(505) + '✓']
const store = new LeveldbPersistence('/fixture/yjs-data')

async function run() {
  console.log('phase', phase, 'y-leveldb', require('./node_modules/y-leveldb/package.json').version,
    'yjs', require('./node_modules/yjs/package.json').version)
  const doc = await store.getYDoc(name)
  const text = doc.getText('codemirror')
  if (phase > 0) {
    assert.equal(text.toString(), expected[phase - 1])
    assert.deepEqual(await store.getMeta(name, 'phase'), phase - 1)
    assert.deepEqual(await store.getAllDocNames(), [name])
    const copy = new Y.Doc()
    Y.applyUpdate(copy, await store.getDiff(name, Y.encodeStateVector(copy)))
    assert.equal(copy.getText('codemirror').toString(), text.toString())
    assert.deepEqual(Y.decodeStateVector(await store.getStateVector(name)), Y.decodeStateVector(Y.encodeStateVector(doc)))
  }
  if (phase === 3) return
  const updates = []
  doc.on('update', update => updates.push(update))
  if (phase === 1) {
    // Cross y-leveldb's automatic compaction threshold, including a deletion.
    for (let i = 0; i < 506; i++) text.insert(text.length, 'x')
    text.delete(text.length - 1, 1)
  } else {
    text.insert(text.length, phase === 0 ? initial : '✓')
  }
  for (const update of updates) assert.ok(Number.isInteger(await store.storeUpdate(name, update)))
  await store.setMeta(name, 'phase', phase)
  assert.equal((await store.getYDoc(name)).getText('codemirror').toString(), expected[phase])
  if (phase === 1) await store.flushDocument(name)
}

run().finally(() => store.destroy()).catch(error => {
  console.error(error)
  process.exitCode = 1
})
NODE
}
check_image "$previous" 0
check_image "$candidate" 1
check_image "$previous" 2
check_image "$candidate" 3

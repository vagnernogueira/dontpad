// Only invoked explicitly for a newly created volume. Existing databases are never seeded.
const fs = require('node:fs')
const { LeveldbPersistence } = require('y-leveldb')

async function init() {
  if (fs.readdirSync('db').length) throw new Error('Volume não vazio')
  const store = new LeveldbPersistence(process.env.YJS_DB_PATH, { levelOptions: { errorIfExists: true } })
  try {
    const names = await store.getAllDocNames()
    if (!Array.isArray(names) || names.length) throw new Error('Falha ao criar o banco')
  } finally {
    await store.destroy()
  }
  for (const file of [process.env.DOCUMENT_LOCKS_FILE, process.env.DOCUMENT_METADATA_FILE]) {
    fs.writeFileSync(file, '{}\n', { flag: 'wx', mode: 0o600 })
  }
}

init().catch(error => { console.error(error.message); process.exitCode = 1 })

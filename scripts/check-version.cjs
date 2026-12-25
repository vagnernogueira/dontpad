const assert = require('node:assert/strict')
const expected = require('node:fs').readFileSync('versions/dontpad.txt', 'utf8').trim()
for (const pkg of ['backend', 'frontend']) {
  const lock = require('../' + pkg + '/package-lock.json')
  for (const version of [require('../' + pkg + '/package.json').version, lock.version, lock.packages[''].version]) {
    assert.equal(version, expected, 'Versão divergente em ' + pkg)
  }
}

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const workflow = readFileSync(join(root, '.github/workflows/cli-release.yml'), 'utf8')
// Exercise the actual publish shell with a recording gh function; never publish.
const publishScript = workflow.slice(workflow.lastIndexOf('        run: |\n'))
  .split('\n').slice(1).map((line) => line.replace(/^ {10}/, '')).join('\n')
const binaries = ['dontpad-linux-x64', 'dontpad-darwin-arm64', 'dontpad-win-x64.exe']
const directories: string[] = []

function fixture(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dontpad-release-test-'))
  directories.push(directory)
  mkdirSync(join(directory, 'assets'))
  mkdirSync(join(directory, 'cli'))
  writeFileSync(join(directory, 'cli/package.json'), JSON.stringify({ version: '1.2.3' }))
  for (const binary of binaries) {
    const content = `fixture for ${binary}\n`
    writeFileSync(join(directory, 'assets', binary), content)
    writeFileSync(join(directory, 'assets', `${binary}.sha256`),
      `${createHash('sha256').update(content).digest('hex')}  ${binary}\n`)
  }
  return directory
}

function verifyDistribution(directory: string): void {
  execFileSync('bash', ['-c', `gh() { printf '%s\\n' "$@" > "$RELEASE_ARGS"; }\n${publishScript}`], {
    cwd: directory,
    env: { ...process.env, RELEASE_TAG: 'cli-v1.2.3', RELEASE_ARGS: join(directory, 'release-args') },
    stdio: 'pipe',
  })
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('CLI release distribution', () => {
  it('publishes exactly three binaries and their checksums without a skill source or companion', () => {
    const directory = fixture()
    writeFileSync(join(directory, 'assets/unrelated.txt'), 'must not be uploaded')
    verifyDistribution(directory)
    expect(readFileSync(join(directory, 'release-args'), 'utf8').trim().split('\n')).toEqual([
      'release', 'create', 'cli-v1.2.3', '--verify-tag', '--latest=false', '--generate-notes',
      ...binaries.flatMap((binary) => [binary, `${binary}.sha256`]),
    ])
    expect(existsSync(join(root, 'cli/skills'))).toBe(false)
  })

  it('refuses publication when a binary checksum does not match', () => {
    const directory = fixture()
    writeFileSync(join(directory, 'assets', binaries[0]), 'corrupted')
    expect(() => verifyDistribution(directory)).toThrow()
    expect(existsSync(join(directory, 'release-args'))).toBe(false)
  })
})

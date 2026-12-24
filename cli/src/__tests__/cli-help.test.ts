import { describe, expect, it } from 'vitest'

import { buildCli } from '../cli'

describe('CLI help', () => {
  it('documents the business commands and examples in root help', () => {
    const help = buildCli().helpInformation()

    expect(help).toContain('get')
    expect(help).toContain('update')
    expect(help).toContain('cli')
    expect(help).toContain('create')
    expect(help).not.toContain('skill')
    expect(help).toContain('dontpad get me/todo')
    expect(help).toContain('dontpad cli update --check-only')
    expect(help).toContain('Yjs WebSocket')
  })
  it('rejects removed skill management commands', async () => {
    for (const action of ['install', 'update', 'status', 'uninstall']) {
      const cli = buildCli().exitOverride().configureOutput({ writeErr: () => {} })
      await expect(cli.parseAsync(['skill', action], { from: 'user' })).rejects.toMatchObject({
        code: 'commander.unknownCommand',
      })
    }
  })

  it('preserves document, configuration, and binary update commands', () => {
    const cli = buildCli()
    expect(cli.commands.map((command) => command.name()).sort()).toEqual([
      'cli', 'config', 'create', 'get', 'update',
    ])
    const binary = cli.commands.find((command) => command.name() === 'cli')!
    expect(binary.commands.map((command) => command.name())).toEqual(['update'])
    expect(binary.commands[0].options.map((option) => option.long)).toEqual([
      '--check-only', '--force', '--yes',
    ])
  })
})
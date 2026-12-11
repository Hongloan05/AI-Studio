import assert from 'node:assert/strict'
import {readFile, stat} from 'node:fs/promises'
import {test} from 'node:test'
import {ensureDesktopExecutable} from '../server/desktop-exe.ts'

test('builds and caches a valid Windows PE launcher executable', async (context) => {
  if (process.platform !== 'win32') {
    context.skip('Windows PE launcher build requires win32')
    return
  }
  const firstPath = await ensureDesktopExecutable()
  const [info, bytes] = await Promise.all([stat(firstPath), readFile(firstPath)])
  assert.ok(info.size > 4096)
  assert.equal(bytes[0], 0x4d)
  assert.equal(bytes[1], 0x5a)

  const secondPath = await ensureDesktopExecutable()
  assert.equal(secondPath, firstPath)
})

import assert from 'node:assert/strict'
import {cp, mkdir, mkdtemp, readFile, rm} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const fixtureParent = join(project, 'data', 'jobs')

test('API key history masks keys, reveals on demand, persists dead/alive checks, and switches active key', async (context) => {
  if (process.platform !== 'win32') {
    context.skip('DPAPI key history requires win32')
    return
  }

  await mkdir(fixtureParent, {recursive: true})
  const fixture = await mkdtemp(join(fixtureParent, 'kanji-keys-'))
  try {
    await Promise.all(['server', 'shared'].map(async (dir) => {
      const target = join(fixture, dir)
      await mkdir(dirname(target), {recursive: true})
      await cp(join(project, dir), target, {recursive: true})
    }))

    const settingsMod = await import(pathToFileURL(join(fixture, 'server/settings.ts')).href) as typeof import('../server/settings.ts')
    const key1 = 'AIzaSyTestFirstKeyValue0001'
    const key2 = 'AIzaSyTestSecondKeyValue002'

    await settingsMod.saveSettings({apiKey: key1})
    await settingsMod.saveSettings({apiKey: key2})

    const list = await settingsMod.listKeyHistory()
    assert.equal(list.length, 2)
    assert.equal(list[0].active, true)
    assert.equal(list[0].masked, settingsMod.maskApiKey(key2))
    assert.equal(list[1].active, false)
    assert.ok(!JSON.stringify(list).includes(key1))
    assert.ok(!JSON.stringify(list).includes(key2))

    const rawSettings = await readFile(join(fixture, 'data/settings.json'), 'utf8')
    assert.ok(!rawSettings.includes(key1) && !rawSettings.includes(key2))

    const revealed1 = await settingsMod.revealHistoryKey(list[1].id)
    assert.equal(revealed1.key, key1)

    const checked = await settingsMod.recordHistoryKeyCheck(list[0].id, {
      status: 'dead',
      statusMessage: 'Invalid API Key.',
    })
    assert.equal(checked?.status, 'dead')
    assert.equal(checked?.statusMessage, 'Invalid API Key.')

    const switched = await settingsMod.activateHistoryKey(list[1].id)
    assert.equal(await settingsMod.getKey(), key1)
    assert.equal(switched.settings.hasApiKey, true)
    assert.equal(switched.keys.find(item => item.id === list[1].id)?.active, true)
    assert.equal(switched.keys.find(item => item.id === list[0].id)?.status, 'dead')

    const deleted = await settingsMod.deleteHistoryKey(list[1].id)
    assert.equal(deleted.settings.hasApiKey, false)
    assert.equal(deleted.keys.length, 1)
  } finally {
    await rm(fixture, {recursive: true, force: true})
  }
})

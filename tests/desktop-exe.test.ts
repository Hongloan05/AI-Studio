import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {buildPortableDesktopExecutable, ensureDesktopExecutable} from '../server/desktop-exe.ts'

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

test('portable EXE embeds app archive without user secrets or node_modules', async (context) => {
  if (process.platform !== 'win32') {
    context.skip('Windows portable EXE build requires win32')
    return
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'kanji-portable-exe-'))
  try {
    const exePath = path.join(dir, 'KanjiAIStudio.portable.exe')
    await buildPortableDesktopExecutable(exePath)
    const [info, bytes] = await Promise.all([stat(exePath), readFile(exePath)])
    assert.ok(info.size > 50_000)
    assert.equal(bytes[0], 0x4d)
    assert.equal(bytes[1], 0x5a)

    const entriesJson = execFileSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      [
        `$asm = [System.Reflection.Assembly]::Load([System.IO.File]::ReadAllBytes('${exePath.replace(/'/g, "''")}'));`,
        "$s = $asm.GetManifestResourceStream('app.zip');",
        '$ms = New-Object System.IO.MemoryStream; $s.CopyTo($ms); $ms.Position = 0;',
        'Add-Type -AssemblyName System.IO.Compression;',
        '$zip = New-Object System.IO.Compression.ZipArchive($ms);',
        'ConvertTo-Json @($zip.Entries | ForEach-Object { $_.FullName }) -Compress',
      ].join(' '),
    ], {encoding: 'utf8'})
    const entries = JSON.parse(entriesJson) as string[]
    assert.ok(entries.includes('server/index.ts'))
    assert.ok(entries.includes('desktop/PortableInstall.cs'))
    assert.ok(entries.includes('data/kanji.seed.json'))
    assert.ok(!entries.some(name => name.startsWith('node_modules/') || name.startsWith('output/') || name.startsWith('downloads/')))
    assert.ok(!entries.includes('data/gemini.dpapi') && !entries.includes('data/settings.json'))
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
})

import {execFile, spawn} from 'node:child_process'
import {access, copyFile, mkdir, readdir, readFile, rename, rm, stat} from 'node:fs/promises'
import {join, relative, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import {ApiError, dataDirectory, readJson, rootDirectory, writeAtomic, writeJson} from './core.ts'
import {createZipArchive} from './render/zip.ts'
import type {ZipInput} from './render/zip.ts'

const execFileAsync = promisify(execFile)
const desktopSourceDir = resolve(rootDirectory, 'desktop')
const templateSource = resolve(desktopSourceDir, 'KanjiAIStudioLauncher.cs')
const portableSource = resolve(desktopSourceDir, 'PortableInstall.cs')
const iconPath = resolve(desktopSourceDir, 'app.ico')
const buildDir = resolve(dataDirectory, 'desktop')
const builtExePath = resolve(buildDir, 'KanjiAIStudio.exe')
const portableBuiltExePath = resolve(rootDirectory, 'downloads', 'KanjiAIStudio.exe')
const buildMetaPath = resolve(buildDir, 'build-meta.json')

const portableExcludedPrefixes = ['.git/', '.github/', '.idea/', '.vscode/', '.npm-cache/', 'dist/', 'downloads/', 'node_modules/', 'output/']
const portableExcludedFiles = new Set(['AGENTS.md', 'Kanji AI Studio.iml', 'KanjiAIStudio.exe'])

interface BuildMeta {
  rootDirectory: string
  nodeExecutable: string
  sourceMtimeMs: number
  portableMtimeMs: number
  iconMtimeMs: number
}

let pendingBuild: Promise<string> | undefined

function escapeCSharpString(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

async function readGitHeadSha(): Promise<string> {
  try {
    const {stdout} = await execFileAsync('git', ['rev-parse', 'HEAD'], {cwd: rootDirectory, windowsHide: true})
    const sha = stdout.trim().toLowerCase()
    return /^[0-9a-f]{40}$/.test(sha) ? sha : ''
  } catch {
    return ''
  }
}

async function walkFallbackFiles(dir: string, out: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, {withFileTypes: true})
  for (const entry of entries) {
    const rel = relative(rootDirectory, join(dir, entry.name)).replace(/\\/g, '/')
    if (entry.isDirectory()) {
      const prefix = rel + '/'
      if (portableExcludedPrefixes.some(excluded => prefix === excluded || prefix.startsWith(excluded))) continue
      if (rel === 'data') {
        out.push('data/kanji.seed.json')
        continue
      }
      await walkFallbackFiles(join(dir, entry.name), out)
    } else if (entry.isFile() && !portableExcludedFiles.has(rel)) {
      if (rel.startsWith('data/') && rel !== 'data/kanji.seed.json') continue
      out.push(rel)
    }
  }
  return out
}

async function collectPortableInputs(): Promise<ZipInput[]> {
  let relPaths: string[]
  try {
    const {stdout} = await execFileAsync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      {cwd: rootDirectory, windowsHide: true, maxBuffer: 10 * 1024 * 1024},
    )
    relPaths = stdout.split('\0').filter(Boolean)
  } catch {
    relPaths = await walkFallbackFiles(rootDirectory)
  }

  const seen = new Set<string>()
  const inputs: ZipInput[] = []
  for (const rawRel of relPaths) {
    const rel = rawRel.replace(/\\/g, '/')
    if (portableExcludedFiles.has(rel)) continue
    if (portableExcludedPrefixes.some(prefix => rel.startsWith(prefix))) continue
    if (/^[^/]+\.(?:png|jpg|jpeg|webp|mp4|zip)$/i.test(rel)) continue
    if (rel.startsWith('data/') && rel !== 'data/kanji.seed.json') continue
    if (seen.has(rel)) continue
    seen.add(rel)
    const full = resolve(rootDirectory, rel)
    const info = await stat(full).catch(() => null)
    if (info?.isFile()) inputs.push({name: rel, path: full})
  }
  return inputs.sort((a, b) => a.name.localeCompare(b.name))
}

async function findCscCompiler(): Promise<string> {
  if (process.platform !== 'win32') {
    throw new ApiError(400, 'WINDOWS_ONLY', 'Tính năng tạo tệp .exe chỉ khả dụng trên hệ điều hành Windows.')
  }
  const winDir = process.env.SystemRoot ?? process.env.WINDIR ?? 'C:\\Windows'
  const candidates = [
    resolve(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    resolve(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ]
  for (const candidate of candidates) {
    try {
      await access(candidate)
      return candidate
    } catch {
      // Try next framework location.
    }
  }
  throw new ApiError(500, 'CSC_NOT_FOUND', 'Không tìm thấy trình biên dịch .NET Framework (csc.exe) trên máy Windows.')
}

function runCompiler(compiler: string, args: string[]) {
  return new Promise<void>((resolveBuild, rejectBuild) => {
    const child = spawn(compiler, args, {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
    let output = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
    child.on('error', (error) => rejectBuild(error))
    child.on('close', (code) => {
      if (code === 0) resolveBuild()
      else rejectBuild(new ApiError(500, 'EXE_BUILD_FAILED', 'Không thể biên dịch KanjiAIStudio.exe: ' + output.trim().slice(-400)))
    })
  })
}

export async function ensureDesktopExecutable(): Promise<string> {
  if (pendingBuild) return pendingBuild
  pendingBuild = (async () => {
    const compiler = await findCscCompiler()
    const [sourceStat, portableStat, iconStat, meta] = await Promise.all([
      stat(templateSource),
      stat(portableSource),
      stat(iconPath),
      readJson<BuildMeta | null>(buildMetaPath, null),
    ])

    const normalizedRoot = rootDirectory.replace(/[\\/]+$/, '')
    const nodeExecutable = process.execPath
    const upToDate = meta
      && meta.rootDirectory === normalizedRoot
      && meta.nodeExecutable === nodeExecutable
      && meta.sourceMtimeMs === sourceStat.mtimeMs
      && meta.portableMtimeMs === portableStat.mtimeMs
      && meta.iconMtimeMs === iconStat.mtimeMs
      && await access(builtExePath).then(() => true, () => false)

    if (upToDate) return builtExePath

    await mkdir(buildDir, {recursive: true})
    const [template, portableTemplate] = await Promise.all([
      readFile(templateSource, 'utf8'),
      readFile(portableSource, 'utf8'),
    ])
    const rendered = template
      .replace('__DEFAULT_PROJECT_DIR__', escapeCSharpString(normalizedRoot))
      .replace('__DEFAULT_NODE_EXE__', escapeCSharpString(nodeExecutable))
    const renderedPortable = portableTemplate.replace('__EMBEDDED_COMMIT__', await readGitHeadSha())

    const tempCs = join(buildDir, 'KanjiAIStudioLauncher.generated.cs')
    const tempPortableCs = join(buildDir, 'PortableInstall.generated.cs')
    const tempExe = join(buildDir, 'KanjiAIStudio.tmp.exe')
    await Promise.all([writeAtomic(tempCs, rendered), writeAtomic(tempPortableCs, renderedPortable)])
    try {
      await runCompiler(compiler, [
        '/nologo',
        '/target:winexe',
        '/optimize+',
        '/utf8output',
        `/win32icon:${iconPath}`,
        '/r:System.Drawing.dll',
        '/r:System.Windows.Forms.dll',
        '/r:System.IO.Compression.dll',
        '/r:System.IO.Compression.FileSystem.dll',
        `/out:${tempExe}`,
        tempCs,
        tempPortableCs,
      ])
      await rename(tempExe, builtExePath)
      await writeJson(buildMetaPath, {
        rootDirectory: normalizedRoot,
        nodeExecutable,
        sourceMtimeMs: sourceStat.mtimeMs,
        portableMtimeMs: portableStat.mtimeMs,
        iconMtimeMs: iconStat.mtimeMs,
      } satisfies BuildMeta)
      return builtExePath
    } finally {
      await Promise.allSettled([
        rm(tempCs, {force: true}),
        rm(tempPortableCs, {force: true}),
        rm(tempExe, {force: true}),
      ])
    }
  })()

  try {
    return await pendingBuild
  } finally {
    pendingBuild = undefined
  }
}

export async function buildPortableDesktopExecutable(targetExePath = portableBuiltExePath): Promise<string> {
  const compiler = await findCscCompiler()
  await mkdir(buildDir, {recursive: true})
  await mkdir(resolve(targetExePath, '..'), {recursive: true})

  const [template, portableTemplate, inputs, commitSha] = await Promise.all([
    readFile(templateSource, 'utf8'),
    readFile(portableSource, 'utf8'),
    collectPortableInputs(),
    readGitHeadSha(),
  ])

  const rendered = template
    .replace('__DEFAULT_PROJECT_DIR__', '__DEFAULT_PROJECT_DIR__')
    .replace('__DEFAULT_NODE_EXE__', '__DEFAULT_NODE_EXE__')
  const renderedPortable = portableTemplate.replace('__EMBEDDED_COMMIT__', commitSha)

  const tempCs = join(buildDir, 'KanjiAIStudioLauncher.portable.cs')
  const tempPortableCs = join(buildDir, 'PortableInstall.portable.cs')
  const tempZip = join(buildDir, 'app.zip')
  const tempExe = `${targetExePath}.tmp.exe`

  await Promise.all([
    writeAtomic(tempCs, rendered),
    writeAtomic(tempPortableCs, renderedPortable),
    createZipArchive(inputs, tempZip, undefined, {preserveSubdirs: true}),
  ])

  try {
    await runCompiler(compiler, [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      '/utf8output',
      '/define:PORTABLE',
      `/win32icon:${iconPath}`,
      `/resource:${tempZip},app.zip`,
      '/r:System.Drawing.dll',
      '/r:System.Windows.Forms.dll',
      '/r:System.IO.Compression.dll',
      '/r:System.IO.Compression.FileSystem.dll',
      `/out:${tempExe}`,
      tempCs,
      tempPortableCs,
    ])
    await rename(tempExe, targetExePath)
    return targetExePath
  } finally {
    await Promise.allSettled([
      rm(tempCs, {force: true}),
      rm(tempPortableCs, {force: true}),
      rm(tempZip, {force: true}),
      rm(tempExe, {force: true}),
    ])
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.includes('--portable')) {
    const out = await buildPortableDesktopExecutable()
    console.log('Built portable:', out)
  } else {
    const built = await ensureDesktopExecutable()
    const rootExe = resolve(rootDirectory, 'KanjiAIStudio.exe')
    await copyFile(built, rootExe)
    console.log('Built:', rootExe)
  }
}

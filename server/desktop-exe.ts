import {spawn} from 'node:child_process'
import {access, copyFile, mkdir, readFile, rename, rm, stat} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {ApiError, dataDirectory, readJson, rootDirectory, writeAtomic, writeJson} from './core.ts'

const desktopSourceDir = resolve(rootDirectory, 'desktop')
const templateSource = resolve(desktopSourceDir, 'KanjiAIStudioLauncher.cs')
const iconPath = resolve(desktopSourceDir, 'app.ico')
const buildDir = resolve(dataDirectory, 'desktop')
const builtExePath = resolve(buildDir, 'KanjiAIStudio.exe')
const buildMetaPath = resolve(buildDir, 'build-meta.json')

interface BuildMeta {
  rootDirectory: string
  nodeExecutable: string
  sourceMtimeMs: number
  iconMtimeMs: number
}

let pendingBuild: Promise<string> | undefined

function escapeCSharpString(value: string) {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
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
    const [sourceStat, iconStat, meta] = await Promise.all([
      stat(templateSource),
      stat(iconPath),
      readJson<BuildMeta | null>(buildMetaPath, null),
    ])

    const normalizedRoot = rootDirectory.replace(/[\\/]+$/, '')
    const nodeExecutable = process.execPath
    const upToDate = meta
      && meta.rootDirectory === normalizedRoot
      && meta.nodeExecutable === nodeExecutable
      && meta.sourceMtimeMs === sourceStat.mtimeMs
      && meta.iconMtimeMs === iconStat.mtimeMs
      && await access(builtExePath).then(() => true, () => false)

    if (upToDate) return builtExePath

    await mkdir(buildDir, {recursive: true})
    const template = await readFile(templateSource, 'utf8')
    const rendered = template
      .replace('__DEFAULT_PROJECT_DIR__', escapeCSharpString(normalizedRoot))
      .replace('__DEFAULT_NODE_EXE__', escapeCSharpString(nodeExecutable))

    const tempCs = join(buildDir, 'KanjiAIStudioLauncher.generated.cs')
    const tempExe = join(buildDir, 'KanjiAIStudio.tmp.exe')
    await writeAtomic(tempCs, rendered)
    try {
      await runCompiler(compiler, [
        '/nologo',
        '/target:winexe',
        '/optimize+',
        '/utf8output',
        `/win32icon:${iconPath}`,
        '/r:System.Drawing.dll',
        '/r:System.Windows.Forms.dll',
        `/out:${tempExe}`,
        tempCs,
      ])
      await rename(tempExe, builtExePath)
      await writeJson(buildMetaPath, {
        rootDirectory: normalizedRoot,
        nodeExecutable,
        sourceMtimeMs: sourceStat.mtimeMs,
        iconMtimeMs: iconStat.mtimeMs,
      } satisfies BuildMeta)
      return builtExePath
    } finally {
      await Promise.allSettled([rm(tempCs, {force: true}), rm(tempExe, {force: true})])
    }
  })()

  try {
    return await pendingBuild
  } finally {
    pendingBuild = undefined
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const built = await ensureDesktopExecutable()
  const rootExe = resolve(rootDirectory, 'KanjiAIStudio.exe')
  await copyFile(built, rootExe)
  console.log('Built:', rootExe)
}

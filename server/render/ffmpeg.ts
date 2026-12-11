import {spawn} from 'node:child_process'
import {RenderInternals} from '@remotion/renderer'

export function getFfmpegPath() {
  return RenderInternals.getExecutablePath({type: 'ffmpeg', logLevel: 'warn', indent: false, binariesDirectory: null})
}

export async function runFfmpeg(args: string[], signal: AbortSignal, onStdoutLine?: (line: string) => void) {
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), ['-nostdin', ...args], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal,
    })
    let stdout = ''
    let stderr = ''
    let failure: Error | undefined
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (!onStdoutLine) return
      stdout += chunk
      const lines = stdout.split(/\r?\n/)
      stdout = lines.pop() ?? ''
      for (const line of lines) onStdoutLine(line)
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-6000) })
    child.on('error', error => { failure = error })
    child.on('close', code => {
      if (signal.aborted) reject(signal.reason)
      else if (failure) reject(failure)
      else if (code !== 0) reject(new Error(`FFmpeg thoát với mã ${code}. ${stderr.trim()}`))
      else {
        if (stdout) onStdoutLine?.(stdout)
        resolve()
      }
    })
  })
}

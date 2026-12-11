import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bundle } from '@remotion/bundler'

export function bundleQuiz(rootDir: string, outDir?: string) {
  return bundle({ entryPoint: join(rootDir, 'remotion', 'Root.tsx'), rootDir, outDir })
}

export function productionQuizBundle(rootDir: string) {
  return join(rootDir, 'dist', '.remotion')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rootDir = fileURLToPath(new URL('../../', import.meta.url))
  await bundleQuiz(rootDir, productionQuizBundle(rootDir))
}

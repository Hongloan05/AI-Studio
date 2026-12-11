import { staticFile } from 'remotion'

export function mediaSource(source: string) {
  return /^(?:https?:\/\/|\/api\/)/i.test(source) ? source : staticFile(source.replace(/^\//, ''))
}

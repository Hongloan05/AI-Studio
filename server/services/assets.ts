import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {ApiError, dataDirectory, writeAtomic} from '../core.ts'

const assetDirectory = resolve(dataDirectory, 'assets')
const assetNamePattern = /^[a-f0-9]{64}\.(png|jpg|jpeg|webp|mp3|wav|ogg)$/

export async function saveUploadedAsset(name: string, base64Content: string): Promise<{url: string}> {
  const bytes = Buffer.from(base64Content, 'base64')
  const file = createHash('sha256').update(bytes).digest('hex') + '.' + (name.split('.').at(-1)?.toLowerCase() ?? '')
  if (!assetNamePattern.test(file) || !bytes.length || bytes.length > 25_000_000) {
    throw new ApiError(400, 'INVALID_ASSET', 'Chọn tệp PNG, JPEG, WebP, MP3, WAV hoặc OGG dưới 25 MB.')
  }
  await writeAtomic(resolve(assetDirectory, file), bytes)
  return {url: '/api/assets/' + file}
}

export function resolveAssetPath(name: string): string {
  if (!assetNamePattern.test(name)) {
    throw new ApiError(404, 'FILE_NOT_FOUND', 'Không tìm thấy tệp media.')
  }
  return resolve(assetDirectory, name)
}

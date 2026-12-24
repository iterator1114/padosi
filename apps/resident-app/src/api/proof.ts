import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { Platform } from 'react-native'
import { ApiError, maxProofSize, type Proof, type PutProof } from './client'

export async function pickProof() {
  const result = await getDocumentAsync({
    type: ['image/jpeg', 'image/png', 'application/pdf'],
    copyToCacheDirectory: true,
    base64: false,
  })
  if (result.canceled) return
  const asset = result.assets[0]
  let type = asset.mimeType
  const copies: File[] = []
  try {
    let bytes: ArrayBuffer
    if (Platform.OS === 'web') {
      if (!asset.file || asset.file.size > maxProofSize) throw new ApiError('BAD_PROOF')
      bytes = await asset.file.arrayBuffer()
    } else {
      let file = new File(asset.uri)
      copies.push(file)
      if (type === 'image/jpeg' || type === 'image/png') {
        const ctx = ImageManipulator.manipulate(asset.uri, { maxWidth: 2400, maxHeight: 2400 })
        try {
          const image = await ctx.renderAsync()
          try {
            const saved = await image.saveAsync({ compress: 0.86, format: SaveFormat.JPEG })
            file = new File(saved.uri)
            copies.push(file)
            type = 'image/jpeg'
          } finally {
            image.release()
          }
        } finally {
          ctx.release()
        }
      }
      if (file.size > maxProofSize) throw new ApiError('BAD_PROOF')
      bytes = await file.arrayBuffer()
    }
    if (
      !bytes.byteLength ||
      bytes.byteLength > maxProofSize ||
      (type !== 'application/pdf' && type !== 'image/jpeg' && type !== 'image/png')
    )
      throw new ApiError('BAD_PROOF')
    const proof: Proof = { bytes, type }
    return { proof, name: asset.name }
  } catch {
    throw new ApiError('BAD_PROOF')
  } finally {
    if (Platform.OS === 'web' && asset.uri.startsWith('blob:')) URL.revokeObjectURL(asset.uri)
    // Delete only our own temporary copies, never the user's original.
    for (const file of copies) {
      try {
        if (file.uri.startsWith(Paths.cache.uri.replace(/\/$/, '') + '/')) file.delete()
      } catch {}
    }
  }
}

export const putWithProgress =
  (progress: (percent: number) => void): PutProof =>
  (url, { type, bytes }) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('PUT', url)
      xhr.timeout = 60000
      xhr.withCredentials = false
      xhr.setRequestHeader('Content-Type', type)
      xhr.upload.onprogress = (e) => progress(Math.min(99, Math.floor((100 * e.loaded) / bytes.byteLength)))
      xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new ApiError('NETWORK'))
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) progress(100)
        resolve(xhr.status)
      }
      xhr.send(bytes)
    })

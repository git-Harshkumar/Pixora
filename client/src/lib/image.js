/**
 * Shrink large photos in the browser before upload so they go over a slow
 * connection quickly. Falls back to the original file when that is not possible.
 */
export const prepareImage = async (file, { maxSize = 1600, quality = 0.82 } = {}) => {
  if (!file || !file.type?.startsWith('image/')) return file
  if (file.type === 'image/gif') return file // keep animations intact

  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height))
    const needsResize = scale < 1
    const needsRecompress = file.size > 400 * 1024

    if (!needsResize && !needsRecompress) {
      bitmap.close?.()
      return file
    }

    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))

    const context = canvas.getContext('2d')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()

    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    )
    if (!blob || blob.size >= file.size) return file

    const name = file.name.replace(/\.[^.]+$/, '') || 'photo'
    return new File([blob], `${name}.jpg`, { type: 'image/jpeg' })
  } catch {
    return file
  }
}

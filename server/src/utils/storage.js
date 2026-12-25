import { randomUUID } from 'crypto'
import { mkdir, writeFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { uploadImage } from './cloudinary.js'

// Files are uploaded to Cloudinary when it is configured. Without Cloudinary
// credentials (local development, tests) they are written to server/uploads
// and served from /uploads so image messages still work end to end.
export const UPLOAD_DIR = fileURLToPath(new URL('../../uploads', import.meta.url))

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

export const cloudinaryConfigured = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  )

const requestBaseUrl = (req) => {
  const proto =
    (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || req.protocol
  const host = req.get('host')
  return `${proto}://${host}`
}

/**
 * Store an uploaded image buffer and return a public URL.
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @param {string} folder Cloudinary folder
 * @param {import('express').Request} req used to build absolute URLs for local storage
 */
export const storeImage = async (buffer, mimetype, folder, req) => {
  if (cloudinaryConfigured()) {
    return uploadImage(buffer, folder)
  }

  const ext = EXT_BY_MIME[mimetype] || 'jpg'
  await mkdir(UPLOAD_DIR, { recursive: true })
  const filename = `${Date.now()}-${randomUUID()}.${ext}`
  await writeFile(path.join(UPLOAD_DIR, filename), buffer)
  return `${requestBaseUrl(req)}/uploads/${filename}`
}

import { Router } from 'express'
import multer from 'multer'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { config } from '../config.js'
import { h } from '../middleware/errorHandler.js'
import { requireAdmin } from '../middleware/auth.js'
import * as dataService from '../services/dataService.js'
import { BusinessError, ok } from '../utils/result.js'

fs.mkdirSync(config.uploadDir, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase()
      cb(null, crypto.randomUUID() + ext)
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
})

const router = Router()
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

async function isRasterImage(filePath: string): Promise<boolean> {
  const bytes = await fs.promises.readFile(filePath)
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return true
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return true
  if (bytes.length >= 4 && (bytes.subarray(0, 4).toString('ascii') === 'GIF8')) return true
  return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
}

function requireAdminBeforeUpload(req: Parameters<typeof requireAdmin>[0], _res: unknown, next: () => void) {
  requireAdmin(req)
  next()
}

router.post('/upload', requireAdminBeforeUpload, upload.single('file'), h(async (req, res) => {
  const file = req.file
  if (!file) throw new BusinessError('文件为空或超过5MB限制')
  if (!ALLOWED_IMAGE_TYPES.has(file.mimetype?.toLowerCase()) || !(await isRasterImage(file.path))) {
    fs.unlink(file.path, () => {})
    throw new BusinessError('只允许上传 PNG、JPEG、GIF 或 WebP 图片文件', '400')
  }
  try {
    const relativePath = '/uploads/' + file.filename
    const result = await dataService.saveFile(
      req.body.businessType,
      req.body.businessId,
      req.body.businessField,
      // multer 按 latin1 解析文件名，转回 utf8 防止中文乱码
      Buffer.from(file.originalname, 'latin1').toString('utf8'),
      file.filename,
      relativePath,
      file.mimetype,
      file.size,
    )
    res.json(ok(result))
  } catch (err) {
    await fs.promises.unlink(file.path).catch(() => undefined)
    throw err
  }
}))

export default router

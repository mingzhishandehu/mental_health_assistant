import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import { config } from '../config.js'
import { currentUserId, requireAdmin } from '../middleware/auth.js'
import { h } from '../middleware/errorHandler.js'
import { SUPPORTED_EXTENSIONS } from '../rag/fileParser.js'
import {
  deleteDocument,
  indexDocument,
  listDocuments,
  registerDocument,
} from '../rag/documentStore.js'
import { BusinessError, ok } from '../utils/result.js'

/**
 * 知识文档（PDF / Word）管理接口，**仅管理员**。
 *
 * 没有复用 /api/file/upload：那个接口服务于"文章封面"这类业务附件，
 * 两者除了都用 multer 落盘之外没有共同点 —— 校验规则、存储子目录、后续处理都不一样。
 * 硬凑在一起，改一边就会碰另一边。
 */

/** 上传的知识文档单独放子目录，不跟文章封面那些图片混在一起 */
const documentDir = path.join(config.uploadDir, 'knowledge')
fs.mkdirSync(documentDir, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: documentDir,
    // 用 UUID 重命名：原始文件名只入库不入路径，天然免疫路径穿越和重名覆盖
    filename: (_req, file, cb) => {
      cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase())
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
})

const router = Router()

function requireAdminBeforeUpload(req: Parameters<typeof requireAdmin>[0], _res: unknown, next: () => void) {
  requireAdmin(req)
  next()
}

/**
 * 上传知识文档：登记之后**立刻返回**，解析和编码在后台跑。
 * 解析加编码可能要几十秒，让上传请求干等着不合适，
 * 前端通过列表接口轮询 status 就能看到进度。
 */
router.post('/upload', requireAdminBeforeUpload, upload.single('file'), h(async (req, res) => {
  const file = req.file
  if (!file) throw new BusinessError('文件为空或超过 20MB 限制')

  // 按扩展名判断而不是 mimetype：docx 的 mimetype 在不同系统上并不一致，扩展名更可靠
  const ext = path.extname(file.originalname).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    fs.unlink(file.path, () => {})
    throw new BusinessError(`只支持 ${SUPPORTED_EXTENSIONS.join(' / ')} 文件`)
  }

  // multer 按 latin1 解析文件名，转回 utf8 防止中文乱码
  const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8')

  let registered: Awaited<ReturnType<typeof registerDocument>>
  try {
    registered = await registerDocument({
      title: path.basename(originalName, ext) || '未命名文档',
      originalName,
      storedPath: path.join('knowledge', file.filename),
      mimeType: file.mimetype,
      fileSize: file.size,
      uploadedBy: currentUserId(req),
    })
  } catch (error) {
    await fs.promises.unlink(file.path).catch(() => undefined)
    throw error
  }
  const { row, duplicated } = registered

  if (duplicated) {
    // 同一份文件重复上传：内容一样，向量也一样，没必要重算一遍。
    // 但刚落盘的这份副本要删掉，否则磁盘上会留一堆没人引用的文件
    fs.unlink(file.path, () => {})
    res.json(ok({
      id: row.id,
      title: row.title,
      status: row.status,
      duplicated: true,
      message: '这份文件已经在知识库里了',
    }))
    return
  }

  // 不 await：让请求立刻返回。失败只记日志 —— 状态已经写进库，前端看得到
  void indexDocument(row.id).catch((error) => {
    console.error(
      `[rag] 文档 #${row.id} 索引失败: ${error instanceof Error ? error.message : String(error)}`,
    )
  })

  res.json(ok({ id: row.id, title: row.title, status: 0, duplicated: false }))
}))

/** 列表（管理端轮询用，不分页 —— 上传的文档量级很小） */
router.get('/list', h(async (req, res) => {
  requireAdmin(req)
  res.json(ok(await listDocuments()))
}))

/** 重新索引：解析出错修好文件后重传会走 upload，这个接口用于"同一份文件想重新跑一遍" */
router.post('/:id/reindex', h(async (req, res) => {
  requireAdmin(req)
  const id = Number(req.params.id)
  if (!Number.isSafeInteger(id) || id <= 0) throw new BusinessError('文档ID格式错误', '400')

  // 同上：丢后台跑，状态由列表接口反映
  void indexDocument(id).catch((error) => {
    console.error(
      `[rag] 文档 #${id} 重新索引失败: ${error instanceof Error ? error.message : String(error)}`,
    )
  })
  res.json(ok())
}))

/** 删除：连块、记录、磁盘文件一起清掉 */
router.delete('/:id', h(async (req, res) => {
  requireAdmin(req)
  const id = Number(req.params.id)
  if (!Number.isSafeInteger(id) || id <= 0) throw new BusinessError('文档ID格式错误', '400')

  await deleteDocument(id)
  res.json(ok())
}))

export default router

import { Router } from 'express'
import { h } from '../middleware/errorHandler.js'
import { isAdmin } from '../middleware/auth.js'
import * as dataService from '../services/dataService.js'
import { ok } from '../utils/result.js'

const router = Router()

router.get('/category/tree', h(async (_req, res) => {
  res.json(ok(await dataService.categoryTree()))
}))

router.get('/article/page', h(async (req, res) => {
  // 非管理员（含未登录）只能看到已发布文章
  res.json(ok(await dataService.articlePage(req.query, !isAdmin(req))))
}))

router.get('/article/:id', h(async (req, res) => {
  // 后台预览和前台阅读走的是同一个接口，但只有后者算阅读量。
  //
  // 判断依据是**后台显式带上 ?preview=1**，而不是"是不是管理员"——
  // 因为管理员也可能在前台当读者看文章（那时候该算一次真实阅读）。
  // 用身份判断会把这种情况误伤，用参数声明才准确。
  const isPreview = req.query.preview === '1'

  res.json(
    ok(
      await dataService.articleDetail(
        Number(req.params.id),
        !isPreview, // 要不要 +1
        !isAdmin(req), // 非管理员只能看已发布的，管理员能看到草稿
      ),
    ),
  )
}))

router.post('/article', h(async (req, res) => {
  res.json(ok(await dataService.saveArticle(req, req.body, null)))
}))

router.put('/article/:id', h(async (req, res) => {
  res.json(ok(await dataService.saveArticle(req, req.body, Number(req.params.id))))
}))

router.put('/article/:id/status', h(async (req, res) => {
  await dataService.changeArticleStatus(req, Number(req.params.id), Number(req.body.status))
  res.json(ok())
}))

router.delete('/article/:id', h(async (req, res) => {
  await dataService.deleteArticle(req, Number(req.params.id))
  res.json(ok())
}))

export default router

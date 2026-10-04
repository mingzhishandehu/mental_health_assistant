import { Router } from 'express'
import { h } from '../middleware/errorHandler.js'
import * as dataService from '../services/dataService.js'
import { ok } from '../utils/result.js'

const router = Router()

router.post('/', h(async (req, res) => {
  res.json(ok(await dataService.addDiary(req, req.body)))
}))

router.get('/my/page', h(async (req, res) => {
  res.json(ok(await dataService.myDiaryPage(req, req.query)))
}))

router.get('/admin/page', h(async (req, res) => {
  res.json(ok(await dataService.diaryPage(req, req.query)))
}))

router.delete('/admin/:id', h(async (req, res) => {
  await dataService.deleteDiary(req, Number(req.params.id))
  res.json(ok())
}))

export default router

import { Router } from 'express'
import { h } from '../middleware/errorHandler.js'
import * as dataService from '../services/dataService.js'
import { ok } from '../utils/result.js'

const router = Router()

router.get('/overview', h(async (req, res) => {
  res.json(ok(await dataService.analytics(req)))
}))

export default router

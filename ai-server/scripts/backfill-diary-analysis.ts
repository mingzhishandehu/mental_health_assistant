/**
 * 一次性回填脚本：为 ai_emotion_analysis 为空的历史日记补生成 AI 分析。
 * 用法：node --import tsx scripts/backfill-diary-analysis.ts
 */
import { execute, query } from '../src/db.js'
import { analyzeEmotion } from '../src/services/emotionService.js'

interface DiaryRow {
  id: number
  mood_score: number
  dominant_emotion: string | null
  emotion_triggers: string | null
  diary_content: string | null
}

const rows = await query<DiaryRow>(
  'SELECT id, mood_score, dominant_emotion, emotion_triggers, diary_content FROM emotion_diary WHERE ai_emotion_analysis IS NULL',
)

console.log(`待回填记录数：${rows.length}`)
for (const r of rows) {
  const input = [
    `今日主要情绪：${r.dominant_emotion || '未标记'}，情绪评分：${r.mood_score}/10`,
    r.emotion_triggers?.trim() ? `情绪触发因素：${r.emotion_triggers}` : '',
    r.diary_content?.trim() ? `今日感想：${r.diary_content}` : '',
  ].filter(Boolean).join('\n')
  const analysis = await analyzeEmotion([input])
  await execute('UPDATE emotion_diary SET ai_emotion_analysis = ? WHERE id = ?', [JSON.stringify(analysis), r.id])
  console.log(`已回填 id=${r.id}：${analysis.primaryEmotion} / 风险${analysis.riskLevel}`)
}
console.log('回填完成')
process.exit(0)

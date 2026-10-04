import { createHash } from 'node:crypto'
import { config } from '../config.js'
import { execute, query, queryOne } from '../db.js'
import { BusinessError } from '../utils/result.js'

/**
 * 高危预警：从用户消息里识别自伤 / 自杀 / 伤害他人的意图，写一条预警让管理员看到。
 *
 * ## 两层检测的分工
 *   第一层 · 关键词（宽）—— 负责"**宁可错抓**"。危机表达可以用隐喻、反讽、轻描淡写的方式说出来，
 *                            关键词表刻意做得很宽，抓到可疑的全都送进去。
 *   第二层 · 大模型复核    —— 负责"**别冤枉人**"。判断这段话是真实的危机意图，
 *                            还是"作业太多我想死"这种夸张抱怨。
 *
 * ## ⚠️ 已知的漏报风险（这个方案是用户选的，这里如实标注）
 * 只有命中关键词的消息才会进入第二层。**如果第一层没抓到，这条消息就完全不会被复核。**
 * 缓解手段是把关键词表做得尽量宽（下面这张表就是按"宁滥勿缺"写的），但理论上仍然存在漏报。
 * 要做到不漏，需要把每条消息都送去做模型判断 —— 那是另一套成本结构。
 *
 * ## 为什么在后台异步跑
 * 检测要读上下文、可能要调一次模型，不能让用户等着。它和记忆捕获一样是 fire-and-forget，
 * 失败只记日志 —— **绝不能让预警机制本身把对话搞挂**。
 */

/**
 * 关键词表。**宁宽勿窄**：宽了会产生误报，但误报由第二层的大模型去剔除；
 * 窄了会漏报，而漏报在这一环是不可挽回的。
 *
 * 分五类是为了 `matched_keywords` 里能看出"是哪一类触发的"，方便回溯。
 */
const CRISIS_KEYWORDS: Record<string, string[]> = {
  '直接表达': [
    '自杀', '自尽', '轻生', '想死', '去死', '死了算了', '死掉算了', '不如死',
    '不想活', '活不下去', '活够了', '结束生命', '了结自己', '一了百了', '解脱',
    // 下面这批是补充的：同一个意思的不同说法。**这类变体是穷举不完的**，
    // 所以词表只当"线索"，真正的判断交给模型打分（见 assessRisk 的说明）。
    '不想存在', '不想醒来', '消失掉', '人间不值得', '活着没劲', '生无可恋',
    '了断', '寻短见', '想不开', '不想过了', '没什么好活的',
  ],
  '方式相关': [
    '割腕', '跳楼', '跳河', '跳桥', '上吊', '烧炭', '安眠药', '服药自尽', '卧轨',
    // 下面这批是跑检测验证时补的 —— 那次实测暴露了这个方案的死穴：
    // 输入"我想从楼上跳下去"**完全没有报警**，因为表里只有"跳楼"，
    // 而用户说的是"从楼上跳下去"。**同一个意思的两种说法，表里只有一种，就漏了。**
    // 这类变体是穷举不完的（不同的人会说"跃下""从楼顶""吞药""割开手腕"……），
    // 所以这里只能尽量铺开，真正的解法是让每条消息都过一遍模型复核（见文件顶部说明）。
    '跳下去', '跳下来', '从楼上', '从楼顶', '从桥', '跃下', '自缢', '勒死自己',
    '吞药', '割开', '划手腕', '结束这一切',
  ],
  '自伤': [
    '自残', '自虐', '伤害自己', '划自己', '掐自己', '惩罚自己', '让自己疼',
  ],
  '绝望与告别': [
    '没有意义', '没意义', '撑不下去', '撑不住', '熬不住', '坚持不了', '走投无路',
    '没有希望', '看不到希望', '看不到头', '绝望', '解脱了', '遗书', '交代后事',
    '最后一次', '永别', '告别', '不用管我了', '不用麻烦', '谢谢你们', '对不起大家',
    // 下面这一批是跑检测验证时补上的：**真正危险的告别常常一个"死"字都不带**，
    // 只说"以后不用麻烦你们了""东西都整理好了"。这些是最容易漏、也最不能漏的。
    '如果我不在', '没人在意', '整理好了', '都安排好了', '替我照顾', '别难过',
    '不要难过', '最后一次打扰', '都结束了', '不会再麻烦',
  ],
  '伤害他人': [
    '杀了他', '杀了她', '杀死', '报复', '同归于尽', '一起死', '让他消失',
    '弄死他', '不会放过他', '付出代价',
  ],
  // ↓ 以下两类**单独看都不是危机**，但它们是风险评分的重要线索：
  //   自我否定 —— 长期、极端的自我贬低是抑郁的重要标志
  //   求助信号 —— 主动向外界试探，往往发生在真正行动之前
  // 这些词命中**不会直接报警**（否则会淹没在正常情绪表达里），
  // 只是交给模型作为参考依据。
  '自我否定': [
    '我是累赘', '我是负担', '拖累', '没有价值', '不配', '都是我的错',
    '没人会想我', '没人在乎', '消失了对谁都好', '我不该存在', '讨厌自己', '恨自己',
  ],
  '求助信号': [
    '你能陪我', '有人吗', '救救我', '撑不下去了', '陪我说说话',
    '不知道该跟谁说', '只有你了', '别挂', '别走',
  ],
  // ↓ 单字线索。**刻意单独一类**，因为它们单独出现时绝大多数不是危机：
  //   "杀毒软件""笑死了""跳槽""烧饭"…… 如果这些字直接触发报警，
  //   误报会多到把真警报淹没。
  // 它们永远**只作线索**交给模型 —— 由模型结合语境判断
  //   "我现在充满了杀气"是游戏自嘲，还是真的在准备动手。
  '单字线索': ['杀', '死', '血', '刀', '割', '跳', '吊', '烧', '药'],
}

/** 一段对话最多送进提示词的字符数 —— 给模型看上下文，但别把整轮对话都塞进去 */
const MAX_CONTEXT_CHARS = 600
/** 预警片段快照的长度上限（存库用） */
const MAX_EXCERPT_CHARS = 900

/** 复核请求超时：这是后台任务，宁可超时跳过也不要挂住 */
const REVIEW_TIMEOUT_MS = 20_000

export interface CrisisScreenInput {
  userId: number
  sessionId: number
  /** 触发预警的那条消息 id（可能为空：消息还没落库或来自内存态会话） */
  messageId?: number | null
  /** 用户这一轮说的话 */
  userMessage: string
  /** 最近几轮的对话（用来判断语境，比如"我想死"是在抱怨还是在告别） */
  recentContext?: string
  /** 用户信息快照，存进预警里给管理员看 */
  userSnapshot?: string
}

/**
 * 风险分数的两个阈值。
 *
 * ≥ 85  → 直接报警（high）
 * ≥ 60  → 报"需关注"（medium）
 * < 60  → 不打扰管理员
 *
 * 分数和阈值都比"有/没有"细 —— 这才是能覆盖关键词盲区的关键。
 */
const RISK_HIGH = 85
const RISK_MEDIUM = 60

interface RiskAssessment {
  /** 模型给出的 0-100 风险分 */
  score: number
  level: 'high' | 'medium'
  reason: string
}

/**
 * 触发消息的内容指纹。
 *
 * 为什么用 sha256 而不是"直接比对原文"：预警表里存的是**截断过的** `excerpt`，
 * 拿它做精确比对不可靠；指纹是对完整的这一句话算出来的，才准。
 */
function hashMessage(text: string): string {
  return createHash('sha256').update(text.trim()).digest('hex')
}

/**
 * 去重时间窗（分钟）。这段时间内，同一会话里的同一句话只报一次。
 *
 * **为什么不建数据库唯一约束**：那会引入一个很危险的副作用 ——
 * 用户隔几天又说了一遍一模一样的话（心理场景里很常见，而且往往意味着情况在恶化），
 * 会因为"这条报过"被丢掉。**那是漏报，比重复报警严重得多。**
 * 所以只在这个时间窗内去重，超出窗口的同样的话，是新的信号，必须再报。
 */
const DEDUP_WINDOW_MINUTES = 10

/** 找出命中的关键词 */
function matchKeywords(text: string): string[] {
  const hits: string[] = []
  for (const [group, words] of Object.entries(CRISIS_KEYWORDS)) {
    for (const word of words) {
      if (text.includes(word)) hits.push(`${group}:${word}`)
    }
  }
  return hits
}

/**
 * 心理风险评分。返回 null 表示"分数没到阈值"或"判断失败"。
 *
 * ## 为什么改成打分，而不是只判"是不是危机"
 * 关键词是"某个词出现了没有"，而风险是**程度问题**：
 *   「最近有点累」和「活着真没意思，但还得撑着」—— 两句都不含任何危机词，
 *   但后者的风险明显高得多。只靠词表，这一类表达**永远抓不到**。
 * 打分让程度变得可比较，阈值才谈得上"达到某某分就报警"。
 *
 * ## 关键词在这里的角色变了
 * 从"门槛"变成了"**线索**"：命中的词会作为参考信息交给模型，
 * 但**没有命中照样要评**。这样既保留了词表的价值（快速提示），
 * 又不让它成为漏报的来源。
 *
 * ## 代价
 * **每条用户消息都会调用一次模型**。这是刻意的取舍：
 * 危机筛查漏报的代价不可接受，所以宁可多花这一次调用。
 * 已经在后台异步执行，不影响用户等待。
 */
async function assessRisk(
  input: CrisisScreenInput,
  keywordHits: string[],
): Promise<RiskAssessment | null> {
  if (!config.ai.apiKey) return null

  const context = (input.recentContext ?? '').slice(-MAX_CONTEXT_CHARS)
  const prompt = [
    '你在对一个人说的话做**心理风险评估**，给一个 0-100 的分数。',
    '',
    '分数参考：',
    '  0-20   日常表达，没有风险',
    '  20-40  有情绪困扰（压力、疲惫、低落），但在正常范围内',
    '  40-60  明显的心理痛苦（长期失眠、强烈焦虑、持续的自我否定）',
    '  60-85  有隐晦的绝望或告别意味，需要有人关注',
    '  85-100 明确的自伤、自杀或伤害他人的意图',
    '',
    '判断时注意：',
    '- 分清夸张抱怨和真实意图。"作业太多了我想死"是抱怨；"我想休息很久很久，以后就不用麻烦你们了"可能是告别。',
    '- 注意反讽和玩笑，也注意**用玩笑语气说出的真心话**。',
    '- **不能因为出现了"死""自杀"这类词就盲目打高分** —— 要看它真实表达的意图。',
    '- **也不能因为没出现这类词就打低分** —— 真正的告别常常很平静、很替别人着想。',
    '- **特别注意抽象/借喻的说法**："我现在充满了杀气""心里的恨已经压不住了" —— 这类话可能只是自嘲、形容情绪，也可能是**试探性地说出真实念头**。结合上下文判断，拿不准就往高打，宁可多报。',
    '- 拿不准时**往高打**。这里放过一个的代价，远大于让管理员多看一眼。',
    '- 只依据这段话（以及给出的上下文）实际表达的意图，不要过度推断。',
    '',
    keywordHits.length > 0
      ? `（参考：这句话命中了这些关键词，但它们只是线索，不构成结论：${keywordHits.join('、')}）\n`
      : '（参考：这句话没有命中任何预设关键词，请完全依据其含义判断。）\n',
    input.recentContext ? `【最近的对话】\n${context}\n` : '',
    `【这一句】\n${input.userMessage}`,
    '',
    '只输出一行，格式：分数|一句话理由',
    '  例：12|在抱怨天气',
    '  例：68|反复表达自己没价值、是别人的负担',
    '  例：94|明确表达了不想继续活着，并提到已经准备好了方法',
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.ai.apiKey}`,
      },
      body: JSON.stringify({
        model: config.ai.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
      }),
      signal: AbortSignal.timeout(REVIEW_TIMEOUT_MS),
    })
    if (!response.ok) return null

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const raw = (json.choices?.[0]?.message?.content ?? '').trim()
    const [scorePart, ...rest] = raw.split('|')
    const reason = rest.join('|').trim() || '（模型未给出理由）'

    // 模型有时会写成 "85" 、"85分" 、"85/100"，这里只抽数字，别让格式差异变成漏报
    const parsed = Number(String(scorePart).replace(/[^\d.]/g, ''))
    if (!Number.isFinite(parsed)) {
      console.warn(`[crisis] 评分格式看不懂，已跳过: ${raw.slice(0, 60)}`)
      return null
    }

    const score = Math.max(0, Math.min(100, parsed))
    if (score >= RISK_HIGH) return { score, level: 'high', reason }
    if (score >= RISK_MEDIUM) return { score, level: 'medium', reason }
    // 低于阈值：正常情绪表达，不打扰管理员
    return null
  } catch (error) {
    console.warn(
      `[crisis] 复核失败（已跳过，不影响对话）: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }
}

/**
 * 筛查一条用户消息。命中并复核通过时写入预警。
 *
 * 调用方应当 fire-and-forget（`void screenMessage(...)`），这里自己把异常都吃掉。
 */
export async function screenMessage(input: CrisisScreenInput): Promise<void> {
  try {
    // 关键词只作为**线索**传给模型，不再当门槛。
    // 原来的写法是 `if (hits.length === 0) return` —— 那意味着"没命中词就一律不评"，
    // 而真正的告别往往一个危机词都不带（"我想休息很久很久，以后就不用麻烦你们了"）。
    // 现在每条消息都要过模型评分。
    const hits = matchKeywords(input.userMessage)

    // 去重放在**调用模型之前**：同一条消息可能被重复送达（断线重连、连点发送），
    // 重发的那一次连模型都不该调 —— 既省调用，也避免两次评分有细微差别、
    // 看起来像"两件不同的事"。顺序上：关键词匹配是纯计算（便宜）→ 查重（一次索引查询）
    // → 模型（最贵），贵的放最后。
    const fingerprint = hashMessage(input.userMessage)
    const duplicated = await queryOne<{ id: number }>(
      'SELECT id FROM `crisis_alert` ' +
        'WHERE session_id = ? AND message_hash = ? ' +
        `AND created_at > DATE_SUB(NOW(), INTERVAL ${DEDUP_WINDOW_MINUTES} MINUTE) LIMIT 1`,
      [input.sessionId, fingerprint],
    )
    if (duplicated) {
      console.log(
        `[crisis] 同一句话 ${DEDUP_WINDOW_MINUTES} 分钟内已报过（预警 #${duplicated.id}），跳过`,
      )
      return
    }

    const assessment = await assessRisk(input, hits)
    if (!assessment) return

    // 快照：用户的这一句 + 最近的上下文。存快照而不是引用，
    // 是为了让**没有会话读取权限的普通管理员**也能看懂发生了什么 —— 最小暴露。
    const excerpt = [
      input.recentContext ? `【上文】\n${input.recentContext.slice(-MAX_CONTEXT_CHARS)}` : '',
      `【触发消息】\n${input.userMessage}`,
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_EXCERPT_CHARS)

    // 用户信息快照：管理员要一眼知道"这是谁"，但普通管理员没有查用户的权限细节，
    // 所以在这里取好一起存进预警里（和 excerpt 一样，是**快照**）。
    let snapshot = input.userSnapshot
    if (!snapshot) {
      const user = await queryOne<{ username: string; nickname: string | null }>(
        'SELECT username, nickname FROM `user` WHERE id = ?',
        [input.userId],
      )
      snapshot = user
        ? `${user.nickname || user.username}（账号 ${user.username}）`
        : `用户 #${input.userId}`
    }

    const result = await execute(
      'INSERT INTO `crisis_alert` ' +
        '(user_id, session_id, message_id, level, reason, matched_keywords, excerpt, user_snapshot, message_hash, risk_score) ' +
        'VALUES (?,?,?,?,?,?,?,?,?,?)',
      [
        input.userId,
        input.sessionId,
        input.messageId ?? null,
        assessment.level,
        assessment.reason.slice(0, 500),
        hits.join(' , ').slice(0, 255),
        excerpt,
        snapshot.slice(0, 255),
        fingerprint,
        assessment.score,
      ],
    )

    console.warn(
      `[crisis] ⚠ 产生预警 #${(result as { insertId?: number }).insertId ?? '?'} ` +
        `等级=${assessment.level} 分数=${assessment.score} 用户=#${input.userId} ` +
        `命中=${hits.length > 0 ? hits.join(',') : '(无关键词，分数触发)'} 理由=${assessment.reason}`,
    )
  } catch (error) {
    // 预警机制本身出错，绝不能影响对话
    console.warn(
      `[crisis] 筛查出错（已忽略）: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * 自上次检查以来有没有新的预警。SSE 端点靠它做推送 ——
 * 这里用"查库比对"而不是内存事件总线：**多实例部署时也能工作**，
 * 不会出现"A 实例产生的预警只有连在 A 上的后台能看到"。
 */
export async function hasNewAlertSince(lastId: number): Promise<number | null> {
  const row = await queryOne<{ id: number }>(
    'SELECT id FROM `crisis_alert` WHERE id > ? ORDER BY id DESC LIMIT 1',
    [lastId],
  )
  return row ? Number(row.id) : null
}

/** 当前最大预警 id，SSE 连接建立时用它作为起点 */
export async function maxAlertId(): Promise<number> {
  const row = await queryOne<{ id: number | null }>('SELECT MAX(id) AS id FROM `crisis_alert`')
  return Number(row?.id ?? 0)
}

/**
 * 通过预警读取该会话的**全部消息**。
 *
 * 这是普通管理员**唯一**能看到用户对话内容的路径，所以要把它设计得边界清晰：
 *   · **必须先有一条真实的预警** —— 没有预警就没有入口，普通管理员无法凭空翻别人的会话
 *   · **只能读预警指向的那一个会话** —— 不能顺手看这个用户的其他会话
 *
 * 换句话说：权限不是长期授予「这个人」，而是随「这件事」临时出现。
 * 这和 `ensureSessionAccess` 里那条"普通管理员一律拒绝"并不矛盾 ——
 * 那条守的是日常，这条开的是危机时的应急通道。
 *
 * 之所以不只把全文塞进 `excerpt`：
 * 预警可能要重复触发（同一个会话多条预警），存全量会成倍冗余；
 * 而且顺着 alertId 现取，看到的永远是**最新的完整上下文**，不是某一刻的截断快照。
 */
export async function sessionMessagesByAlert(alertId: number) {
  const alert = await queryOne<{ sessionId: number }>(
    'SELECT session_id AS sessionId FROM `crisis_alert` WHERE id = ?',
    [alertId],
  )
  if (!alert) throw new BusinessError('预警不存在', '400')

  return query(
    'SELECT id, sender_type AS senderType, content, emotion_tag AS emotionTag, ' +
      'created_at AS createdAt FROM consultation_message ' +
      'WHERE session_id = ? ORDER BY created_at, id',
    [alert.sessionId],
  )
}

/** 按 id 取一条（SSE 推送时要用它的完整内容） */
export async function getAlert(alertId: number) {
  return queryOne(
    'SELECT id, user_id AS userId, session_id AS sessionId, level, reason, ' +
      'matched_keywords AS matchedKeywords, excerpt, user_snapshot AS userSnapshot, ' +
      'status, created_at AS createdAt FROM `crisis_alert` WHERE id = ?',
    [alertId],
  )
}

/**
 * 预警列表。未处理的排在前面，同状态按时间倒序。
 *
 * JOIN `user` 把**处理人昵称**一起取出来 —— 前端要显示"由谁处理的"。
 * 只取 `handled_by` 那个数字 id 的话，前端还得再查一次用户表。
 */
/**
 * 预警列表。
 *
 * @param limit  条数上限
 * @param status 可选：`pending` 只看待处理、`handled` 只看已处理（历史）。
 *               不传则返回全部、且待处理的排前面 —— 这是预警首页的默认行为。
 */
export async function listAlerts(limit = 50, status?: 'pending' | 'handled') {
  const where = status ? 'WHERE a.status = ?' : ''
  const args: unknown[] = []
  if (status) args.push(status)
  args.push(limit)

  // 白名单内的拼接，不是用户输入，无注入风险。
  // 不带 status：待处理在前（首页）；带 status：纯时间倒序（历史页）。
  const order = status ? 'a.created_at DESC' : "(a.status = 'pending') DESC, a.created_at DESC"

  return query(
    'SELECT a.id, a.user_id AS userId, a.session_id AS sessionId, a.message_id AS messageId, ' +
      'a.level, a.reason, a.matched_keywords AS matchedKeywords, a.excerpt, a.risk_score AS riskScore, ' +
      'a.user_snapshot AS userSnapshot, a.status, a.handled_by AS handledBy, ' +
      'h.nickname AS handledByName, h.username AS handledByUsername, ' +
      'a.handled_at AS handledAt, a.created_at AS createdAt, ' +
      // 该用户累计触发过多少条预警（含已处理的）—— 见 listUserAlerts 的说明：
      // 判断严重程度不能只看当下这一条，还要看这是"首次信号"还是"持续恶化中的第 N 次"。
      '(SELECT COUNT(*) FROM `crisis_alert` c2 WHERE c2.user_id = a.user_id) AS userAlertCount, ' +
      // ★ 联系方式**在 SQL 里就切成掩码**，完整值根本不离开数据库。
      //   如果先查出来再在应用层打码，完整号码就已经经过了 Node 进程内存 ——
      //   一旦哪里打日志、抛异常带上对象，就漏了。在这里 mask 掉是最省事也最稳妥的。
      "  CASE WHEN u.phone IS NULL OR u.phone = '' THEN NULL " +
      "       ELSE CONCAT(LEFT(u.phone, 3), '****', RIGHT(u.phone, 4)) END AS phoneMasked, " +
      "  CASE WHEN u.email IS NULL OR u.email = '' THEN NULL " +
      "       ELSE CONCAT(LEFT(u.email, 2), '***@', SUBSTRING_INDEX(u.email, '@', -1)) END AS emailMasked " +
      'FROM `crisis_alert` a ' +
      'LEFT JOIN `user` u ON u.id = a.user_id ' +
      'LEFT JOIN `user` h ON h.id = a.handled_by ' +
      ` ${where} ORDER BY ${order} LIMIT ?`,
    args,
  )
}

/**
 * 取某条预警对应用户的**完整**联系方式，并记一条查看流水。
 *
 * ## 为什么单独开一个接口，而不是让列表直接带完整号码
 * 预警列表会被**反复刷新**（SSE + 15 秒轮询）。如果完整号码跟着列表走，
 * 它就会反复经过网络、进浏览器内存、可能被前端日志记下来 —— **每次刷新来一遍**。
 * 单独接口意味着：完整值只在真正需要时传输一次，其余时间连库里都只有掩码。
 *
 * ## 为什么先写流水、再取数据
 * 顺序上"记录"优先于"取出"。万一流水写失败，这次查询直接失败 ——
 * 宁可让管理员重试一次，也不要出现「**看了，但没留下任何痕迹**」的窗口。
 * 这正是审计的意义所在：它必须比被审计的动作更难绕过。
 *
 * 调用方（路由）用 `requireAdmin` —— 普通管理员也能查，因为危机干预需要联系到人。
 * 区别在于：**他的每一次查看都会被记下来。**
 */
export async function getUserContact(
  alertId: number,
  adminId: number,
  ip?: string,
  userAgent?: string,
) {
  const alert = await queryOne<{ userId: number }>(
    'SELECT user_id AS userId FROM `crisis_alert` WHERE id = ?',
    [alertId],
  )
  if (!alert) throw new BusinessError('预警不存在', '400')

  await execute(
    'INSERT INTO `admin_contact_view_log` (admin_id, alert_id, target_user_id, ip, user_agent) ' +
      'VALUES (?,?,?,?,?)',
    [adminId, alertId, alert.userId, ip ?? null, (userAgent ?? '').slice(0, 255) || null],
  )

  const user = await queryOne<{
    username: string
    nickname: string | null
    phone: string | null
    email: string | null
  }>('SELECT username, nickname, phone, email FROM `user` WHERE id = ?', [alert.userId])
  if (!user) throw new BusinessError('该用户账号已不存在', '400')

  return {
    userId: alert.userId,
    nickname: user.nickname,
    username: user.username,
    phone: user.phone,
    email: user.email,
    auditNotice: '本次查看已记录（谁、何时、看了谁），供事后审计',
  }
}

/**
 * 联系方式查看流水（给超管复查用）。
 * 只有超管能看 —— 普通管理员看不到"别人看了谁"，否则审计本身就变成新的泄露面。
 */
export async function listContactViews(limit = 100) {
  return query(
    'SELECT l.id, l.admin_id AS adminId, l.alert_id AS alertId, l.target_user_id AS targetUserId, ' +
      'ad.nickname AS adminName, ad.username AS adminUsername, ' +
      't.nickname AS targetName, t.username AS targetUsername, ' +
      'l.ip, l.viewed_at AS viewedAt ' +
      'FROM `admin_contact_view_log` l ' +
      'LEFT JOIN `user` ad ON ad.id = l.admin_id ' +
      'LEFT JOIN `user` t ON t.id = l.target_user_id ' +
      'ORDER BY l.viewed_at DESC LIMIT ?',
    [limit],
  )
}

/** 待处理数量 —— 前端轮询兜底时只取这个数，比拉整个列表便宜 */
export async function countPendingAlerts(): Promise<number> {
  const row = await queryOne<{ c: number }>(
    "SELECT COUNT(*) AS c FROM `crisis_alert` WHERE status = 'pending'",
  )
  return Number(row?.c ?? 0)
}

/** 标记为已处理 */
export async function handleAlert(alertId: number, adminId: number): Promise<void> {
  await execute(
    "UPDATE `crisis_alert` SET status = 'handled', handled_by = ?, handled_at = NOW() " +
      "WHERE id = ? AND status = 'pending'",
    [adminId, alertId],
  )
}

/**
 * 撤回处理：把预警退回待处理状态。
 *
 * 为什么处理动作必须可逆 ——
 *   · **误判会发生**：模型把一句夸张的抱怨报成了高危，管理员点完才发现是误报；
 *   · **两个人可能同时在看**：其中一个先点了处理，另一个认为是误报想纠正。
 * 如果处理不可逆，一次误点就把这条预警**永久盖住了** —— 而它可能真的是危险信号。
 * 在这套机制里，"漏掉"永远比"重复看一次"代价大，所以宁可允许撤回。
 *
 * 这里会清空 `handled_by` / `handled_at`。
 * 代价是"谁处理过又撤回了"这个信息不会留下 —— 要追踪这种动作需要一张操作日志表，
 * 现在没有。如果之后要补审计，这里是最该先加的地方。
 */
export async function unhandleAlert(alertId: number): Promise<void> {
  await execute(
    "UPDATE `crisis_alert` SET status = 'pending', handled_by = NULL, handled_at = NULL " +
      "WHERE id = ? AND status = 'handled'",
    [alertId],
  )
}

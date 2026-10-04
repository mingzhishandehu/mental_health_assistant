/**
 * 2026-08-16 数据补齐脚本（可重复执行）：
 * 1. user 表新增 security_question / security_answer 字段（密保找回密码）
 * 2. 导入一组不重复的知识库演示文章，每篇配唯一 SVG 封面
 * 3. 可选地按环境变量重置管理员密码（默认不执行）
 *
 * 运行前请配置 DB_* 环境变量。脚本只做结构升级和内容补齐，不删除用户或用户数据。
 */
import 'dotenv/config'
import mysql from 'mysql2/promise'
import bcrypt from 'bcryptjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const COVER_DIR = join(ROOT, 'uploads', 'article-covers')
mkdirSync(COVER_DIR, { recursive: true })

const conn = await mysql.createConnection({
  host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'mental_health_assistant', multipleStatements: false,
})

/* ---------- 1. 密保字段 ---------- */
const [hasQ] = await conn.query("SHOW COLUMNS FROM `user` LIKE 'security_question'")
if (hasQ.length === 0) {
  await conn.query("ALTER TABLE `user` ADD COLUMN security_question VARCHAR(200) NULL COMMENT '密保问题', ADD COLUMN security_answer VARCHAR(255) NULL COMMENT '密保答案(bcrypt)'")
  console.log('[1] user 表已新增 security_question / security_answer')
} else {
  console.log('[1] 密保字段已存在，跳过')
}

/* ---------- 2. 生成 20 张互不重复的 SVG 封面 ---------- */
const palettes = [
  ['#fff6e5', '#ffd591', '#d4670d'], ['#ffedd5', '#fdba74', '#c2410c'],
  ['#fff1f0', '#fecaca', '#dc2626'], ['#fefce8', '#fde68a', '#a16207'],
  ['#fff7ed', '#fed7aa', '#ea580c'], ['#fffbeb', '#fcd34d', '#b45309'],
  ['#ecfeff', '#99f6e4', '#0d9488'], ['#f0fdfa', '#5eead4', '#0f766e'],
  ['#f0fdf4', '#bbf7d0', '#15803d'], ['#f0f9ff', '#bae6fd', '#0369a1'],
  ['#eff6ff', '#bfdbfe', '#1d4ed8'], ['#f5f3ff', '#ddd6fe', '#6d28d9'],
  ['#fdf2f8', '#fbcfe8', '#be185d'], ['#fef2f2', '#fecdd3', '#e11d48'],
  ['#f7fee7', '#d9f99d', '#4d7c0f'], ['#faf5ff', '#e9d5ff', '#7e22ce'],
  ['#ecfccb', '#fde047', '#65a30d'], ['#fff1f2', '#fda4af', '#e11d48'],
  ['#f0fdfa', '#99f6e4', '#0f766e'], ['#fff7ed', '#fdba74', '#c2410c'],
]
const keywords = [
  '呼吸与落地', '情绪日记', '自我照顾', '自我同情', '睡眠与情绪',
  '给情绪命名', '与愤怒相处', '低落自救', '焦虑信号', '正念入门',
  '考试焦虑', '蓝光与入睡', '睡眠守则', '午睡的艺术', '学会说不',
  '与父母沟通', '社交内耗', '被误解时', '微习惯', '足够好',
]

function coverSvg(i) {
  const [c1, c2, ac] = palettes[i]
  const kw = keywords[i]
  const id = `g${i}`
  const variant = i % 4
  let deco = ''
  if (variant === 0) { // 同心圆
    deco = `<circle cx="640" cy="120" r="150" fill="${ac}" opacity="0.10"/>
      <circle cx="640" cy="120" r="100" fill="${ac}" opacity="0.14"/>
      <circle cx="640" cy="120" r="55" fill="${ac}" opacity="0.18"/>
      <circle cx="120" cy="360" r="90" fill="${ac}" opacity="0.08"/>`
  } else if (variant === 1) { // 波浪
    deco = `<path d="M0 320 Q 200 260 400 320 T 800 320 V450 H0 Z" fill="${ac}" opacity="0.12"/>
      <path d="M0 360 Q 200 300 400 360 T 800 360 V450 H0 Z" fill="${ac}" opacity="0.10"/>
      <circle cx="660" cy="110" r="70" fill="${ac}" opacity="0.16"/>`
  } else if (variant === 2) { // 光线
    deco = `<g opacity="0.12" fill="${ac}">
      <polygon points="600,0 660,0 780,450 700,450"/><polygon points="690,0 730,0 860,450 800,450"/>
      <polygon points="760,0 790,0 930,450 880,450"/></g>
      <circle cx="150" cy="110" r="80" fill="${ac}" opacity="0.10"/>`
  } else { // 气泡
    deco = `<circle cx="620" cy="90" r="45" fill="${ac}" opacity="0.16"/>
      <circle cx="720" cy="170" r="30" fill="${ac}" opacity="0.20"/>
      <circle cx="540" cy="200" r="22" fill="${ac}" opacity="0.14"/>
      <circle cx="100" cy="380" r="70" fill="${ac}" opacity="0.08"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
  </linearGradient></defs>
  <rect width="800" height="450" fill="url(#${id})"/>
  ${deco}
  <g transform="translate(48 330)">
    <circle cx="0" cy="46" r="5" fill="${ac}" opacity="0.9"/>
    <circle cx="16" cy="46" r="5" fill="${ac}" opacity="0.55"/>
    <circle cx="32" cy="46" r="5" fill="${ac}" opacity="0.3"/>
    <text x="0" y="30" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="44" font-weight="700" fill="${ac}" opacity="0.92">${kw}</text>
    <text x="2" y="66" font-family="'PingFang SC','Microsoft YaHei',sans-serif" font-size="16" fill="${ac}" opacity="0.55">AI 心理陪伴 · 知识库</text>
  </g>
</svg>`
}
for (let i = 0; i < 20; i++) {
  writeFileSync(join(COVER_DIR, `cover-${String(i + 1).padStart(2, '0')}.svg`), coverSvg(i))
}
console.log('[2] 已生成 20 张唯一封面 → uploads/article-covers/cover-01..20.svg')

/* ---------- 3. 导入演示文章 ---------- */
// 给已有文章按当前数据库顺序补封面，不依赖固定的自增 ID。
const [existingRows] = await conn.query('SELECT id FROM knowledge_article ORDER BY id LIMIT 5')
for (let i = 0; i < existingRows.length; i++) {
  await conn.execute('UPDATE knowledge_article SET cover_image = ? WHERE id = ?',
    [`/uploads/article-covers/cover-${String(i + 1).padStart(2, '0')}.svg`, existingRows[i].id])
}

// 已有标题，用于查重
const [existing] = await conn.query('SELECT title FROM knowledge_article')
const titles = new Set(existing.map(r => r.title))

const newArticles = [
  {
    title: '给情绪命名：说出来，就轻了一半', cat: 1, cover: 6,
    summary: '情绪标注（affect labeling）是心理学中被反复验证的调节技巧：当我们准确说出自己“怎么了”，大脑的情绪中心就会降温。',
    tags: '情绪管理,情绪标注,自我觉察',
    content: `你有没有过这样的时刻：胸口发闷、坐立不安，却说不出自己到底怎么了？\n\n心理学研究发现，**给情绪贴上准确的标签**，本身就能降低杏仁核（大脑的情绪警报器）的激活程度。这个技巧叫“情绪标注”（affect labeling）。\n\n## 三步练习\n\n1. **停下来**：察觉身体信号——心跳、呼吸、肩颈、胃部；\n2. **猜名字**：是焦虑？委屈？失望？还是“期待落空”？越具体越好；\n3. **说出口或在心里默念**：“我现在感到____，因为____。”\n\n## 为什么有效\n\n未命名的情绪像一团雾，让人本能地想逃开；一旦命名，它就变成了一个“可以观察的对象”。研究显示，仅仅是用更细腻的情绪词汇描述感受，几分钟后负面情绪强度就会明显下降。\n\n> 小练习：今晚睡前，试着用三个不同的词描述今天的三种心情。坚持一周，你会更懂自己。`,
  },
  {
    title: '愤怒不是敌人：三步学会与怒气相处', cat: 1, cover: 7,
    summary: '愤怒是一种健康的信号情绪，它提醒我们边界被侵犯了。问题不在于“有没有愤怒”，而在于如何表达它。',
    tags: '情绪管理,愤怒,沟通',
    content: `很多人把愤怒当成“坏情绪”，拼命压抑，结果要么在内心里反刍，要么在某个瞬间大爆发。\n\n其实**愤怒是哨兵，不是敌人**。它出现，往往意味着：我的边界被越过了、我的付出没有被看见、或我在意的东西受到了威胁。\n\n## 与怒气相处的三步\n\n1. **暂停 6 秒**：愤怒的生理峰值约持续 6 秒，先让浪潮过去再说话；\n2. **翻译愤怒**：问自己“它在替我抗议什么？”把“我很生气”翻译成“我希望被____”；\n3. **坚定表达**：用“我信息”代替指责——“当你____时，我感到____，我希望____。”\n\n## 提醒\n\n压抑不等于平静，爆发不等于勇敢。介于两者之间的**坚定表达**，才是既保护关系又保护自己的方式。`,
  },
  {
    title: '情绪低落时的五分钟自救指南', cat: 1, cover: 8,
    summary: '低落来袭时不需要立刻“振作”，只需要一个五分钟的小动作序列，帮情绪先落地，再谈其他。',
    tags: '情绪管理,低落,自救',
    content: `情绪低落时，最常听到的建议是“想开点”“振作起来”——但低落时大脑恰恰缺乏“振作”的能量。\n\n这时候需要的不是大道理，而是**一组足够小的动作**：\n\n## 五分钟序列\n\n1. **打开窗帘/灯（30 秒）**：光线会直接影响情绪相关神经递质；\n2. **喝一杯温水（1 分钟）**：给身体一个明确的“我开始照顾自己”的信号；\n3. **写下一句话（2 分钟）**：“我现在最难受的一点是____。”写下来就不再需要全部记在心里；\n4. **整理一小块空间（1 分钟）**：叠一件衣服、清空一个杯子，用可控的小秩序对抗失控感；\n5. **决定下一件小事（30 秒）**：不是“我要好起来”，而是“我十分钟后去洗个脸”。\n\n## 如果低落持续\n\n以上技巧适用于日常情绪波动。如果低落超过两周、伴随睡眠食欲变化、对一切失去兴趣，请及时寻求专业帮助，那是值得被认真对待的信号。`,
  },
  {
    title: '反复检查与无法放松：认识焦虑的信号', cat: 2, cover: 9,
    summary: '焦虑不只存在于“心里”，它常常伪装成身体的紧绷、反复检查和拖延。识别这些信号，是管理焦虑的第一步。',
    tags: '焦虑,身心信号,自我觉察',
    content: `很多人不觉得自己“焦虑”，因为焦虑常常不说话，而是变成这些样子：\n\n- 出门前反复检查门锁、燃气；\n- 消息发出去后不断查看有没有回复；\n- 肩颈长期紧绷、睡前大脑“放电影”；\n- 明明很累，却停不下来刷手机。\n\n## 焦虑的本质\n\n焦虑是大脑对未来威胁的**过度预演**。它试图通过“不停地想”来获得掌控感，但真正的掌控感恰恰来自“允许不确定存在”。\n\n## 两个即时工具\n\n1. **担忧时间**：每天固定 15 分钟专门用来担忧，其余时间的担忧记下来“留到那时候再想”；\n2. **5-4-3-2-1 落地法**：说出你看到的 5 样东西、听到的 4 种声音、摸到的 3 种质感、闻到的 2 种气味、尝到的 1 种味道，把注意力拉回当下。\n\n如果焦虑已明显影响工作、睡眠或社交超过数周，心理咨询是高效的选择，不是“扛不住”的表现。`,
  },
  {
    title: '考试与截止日焦虑：认知调整四步法', cat: 2, cover: 10,
    summary: '面对考试和 deadline，真正消耗人的往往不是任务本身，而是“灾难化想象”。四步认知调整，把焦虑拉回可操作范围。',
    tags: '考试焦虑,压力管理,认知调整',
    content: `“考砸了人生就完了”“这次交不出东西大家都会发现我不行”——这些想法熟悉吗？\n\n压力场景中，大脑最擅长的是**灾难化**：把一个事件想象成无法挽回的结局。而认知调整四步法可以帮助我们拆解它：\n\n## 四步法\n\n1. **抓住自动想法**：问自己“我刚才脑海里闪过什么句子？”把它原样写下来；\n2. **寻找证据**：支持和反对这个想法的证据各列两条；\n3. **换一种表述**：把“我肯定考砸”换成“我准备到了第 X 部分，剩下的今晚可以补”；\n4. **锁定最小行动**：焦虑最怕具体。写下“接下来 25 分钟我做____”，然后开始。\n\n## 关于身体\n\n适度的紧张其实提升表现（耶克斯—多德森定律）。心跳加快时告诉自己：“这是身体在为我供能”，比“我要完了”更能稳定发挥。`,
  },
  {
    title: '正念入门：从每天三分钟开始', cat: 2, cover: 11,
    summary: '正念不是“清空大脑”，而是练习“注意到自己走神了，然后温和地回来”。三分钟就够入门。',
    tags: '正念,减压,练习',
    content: `提到正念（mindfulness），很多人以为必须“什么都不想”——结果发现自己杂念更多，很快放弃。\n\n其实正念的定义恰恰相反：**有意识地、不加评判地注意当下**。走神不是失败，发现走神恰恰是练习生效的瞬间。\n\n## 三分钟呼吸空间\n\n- **第 1 分钟·觉察**：坐下，问自己“现在有什么想法、情绪、身体感觉？”只描述，不评判；\n- **第 2 分钟·聚焦**：把注意力收窄到呼吸，感受腹部的一起一伏；\n- **第 3 分钟·扩展**：把觉察扩展到全身和周围声音，像雷达慢慢扫过。\n\n## 日常正念\n\n正念不必盘腿打坐：刷牙时只感受牙刷、走路时感受脚掌触地、喝水时感受温度，都是练习。研究显示每天 10 分钟正念、坚持 8 周，压力相关指标即可显著改善。`,
  },
  {
    title: '睡前刷手机的代价：蓝光与入睡困难', cat: 3, cover: 12,
    summary: '“再刷十分钟就睡”往往变成一小时。屏幕蓝光与信息刺激会推迟褪黑素分泌，让入睡越来越难。',
    tags: '睡眠,蓝光,手机依赖',
    content: `睡前刷手机，看起来是放松，实际是给大脑安排了“第二班工作”：\n\n- **蓝光**抑制褪黑素分泌，把生物钟整体后移；\n- **信息流**持续提供新鲜刺激，多巴胺系统保持兴奋；\n- **情绪内容**（争吵、新闻、别人光鲜的生活）会带着情绪上床。\n\n## 给睡前一小时的建议\n\n1. 给手机设一个**固定的“晚安模式”**（如 23:00 自动勿扰+灰度显示）；\n2. 用低刺激活动过渡：纸质书、拉伸、写明日清单；\n3. 手机**充电位置放在卧室外**，物理距离比意志力可靠；\n4. 躺下后如果 20 分钟没睡着，起来到昏暗环境做无聊的事，有困意再回床。\n\n## 一个事实\n\n“报复性熬夜”刷手机，往往是因为白天缺少属于自己的时间。与其责怪自己不自律，不如在白天主动留出 30 分钟“完全属于自己”的时间。`,
  },
  {
    title: '失眠不用硬扛：睡眠卫生七条守则', cat: 3, cover: 13,
    summary: '睡眠卫生是所有失眠干预的地基。七条可执行的守则，比“早点睡”这类模糊目标有用得多。',
    tags: '失眠,睡眠卫生,作息',
    content: `失眠时，大多数人会尝试“早点躺下”“多补觉”，但这些做法反而会稀释睡眠驱动力。真正有效的是一套被称为**睡眠卫生**的基本守则：\n\n1. **固定起床时间**：无论几点睡，每天同一时间起床（生物钟靠“醒”校准，不靠“睡”）；\n2. **困了才上床**：不困不上床，避免“床=清醒地躺着”；\n3. **白天不补觉**：实在困，午睡不超过 20 分钟且在 15 点前；\n4. **咖啡因半衰期约 5 小时**：午后改喝无咖啡因饮品；\n5. **床只用于睡觉**：不 in bed 办公、追剧、刷题；\n6. **睡前 90 分钟离开剧烈运动与重餐**；\n7. **别盯着时间**：半夜醒来不看钟，看钟只会计算“还能睡几小时”而更焦虑。\n\n如果规范执行两周仍无改善，或伴随情绪低落，请就诊睡眠或心理门诊——失眠常常是情绪问题的第一张多米诺骨牌。`,
  },
  {
    title: '午睡的艺术：怎么睡才能越睡越清醒', cat: 3, cover: 14,
    summary: '午睡睡对了是充电，睡错了是“断电重启”。关键在时长、时间点和环境三件事。',
    tags: '午睡,睡眠,精力管理',
    content: `为什么有人午睡后神清气爽，有人却头昏脑涨半小时缓不过来？差别通常在三点：\n\n## 时长：20 分钟或 90 分钟\n\n- **20 分钟以内**：停留在浅睡阶段，醒来不迷糊，适合大多数工作日；\n- **90 分钟左右**：走完一个完整睡眠周期（含深睡与快速眼动），适合周末或严重缺觉；\n- **30–60 分钟**最容易在深睡中被闹醒，产生“睡眠惯性”——就是那种越睡越懵的感觉。\n\n## 时间点：13:00–15:00 之间\n\n这是人体昼夜节律的自然低谷期，此时入睡阻力最小，也不会挤占晚上的睡眠驱动力。15 点后尽量不再睡。\n\n## 环境：能遮光就遮光\n\n光线越暗入睡越快；垫高一点头部、盖一条薄毯，身体会更愿意“关机”。\n\n定好 20 分钟闹钟，给下午的自己充一次电吧。`,
  },
  {
    title: '学会说不：边界感是关系的护栏', cat: 4, cover: 15,
    summary: '不会拒绝的人，往往不是慷慨，而是害怕冲突。健康的边界不会推开别人，反而让关系更稳定。',
    tags: '边界感,人际沟通,自我保护',
    content: `同事把活儿推给你、朋友总在深夜倒情绪垃圾、家人替你做所有决定——如果你在这些场景里习惯性说“好”，可能不是脾气好，而是边界感出了问题。\n\n## 为什么“不”这么难\n\n拒绝困难背后通常是三种恐惧：怕冲突、怕被抛弃、怕显得“不够好”。于是用不断让步换取关系的安全感，但**没有边界的讨好，积累的是怨气而不是亲密**。\n\n## 三种温和而清晰的拒绝\n\n1. **直接+理由简短**：“这次不行，我周末已经有安排了。”不需要过度解释；\n2. **给出替代**：“这个我帮不上，但你可以试试____。”；\n3. **延迟决定**：“我确认一下时间再答复你。”给自己争取说不的空间。\n\n## 记住\n\n设立边界时对方可能短暂不快，这是正常的适应过程。**一段只能靠你无限退让来维持的关系，本身就在提醒你需要边界。**`,
  },
  {
    title: '和父母沟通：从对抗到理解的第一步', cat: 4, cover: 16,
    summary: '与父母的很多冲突不是“谁对谁错”，而是两代人拿着不同的说明书在操作同一段关系。',
    tags: '家庭沟通,亲子关系,理解',
    content: `“跟他们没法说”“一说就吵”——和父母的沟通困境，几乎是咨询室里最常见的话题之一。\n\n## 先理解冲突的来源\n\n父母那代人经历的不确定性，塑造了他们对“稳定”的执念；而我们成长在选项爆炸的时代，更看重“意义感”。**很多争吵的实质，是两种恐惧在相撞**：他们怕你摔跤，你怕活得不像自己。\n\n## 三个可操作的转变\n\n1. **从“辩论”改为“汇报感受”**：把“你们根本不理解我”换成“这句话让我挺难受的，因为我其实需要的是支持”；\n2. **先给信息，再谈决定**：父母的不安常常来自“不知情”。主动同步计划，比宣布结果遇到的阻力小得多；\n3. **接受“说服”不是目标**：沟通的成功能不是他们举手赞同，而是彼此知道对方的想法和在乎。\n\n改变多年的互动模式需要时间，允许它以“厘米”为单位推进。`,
  },
  {
    title: '社交内耗：为什么聚会后你感到疲惫', cat: 4, cover: 17,
    summary: '社交后需要独处回血，不代表你孤僻。理解自己的社交电量，比强迫自己外向更重要。',
    tags: '社交疲惫,内耗,性格',
    content: `聚会散场后瘫在床上，一边累一边自责“我怎么这么不合群”——如果你熟悉这种感觉，可能正在经历**社交内耗**。\n\n## 疲惫从哪来\n\n- **高监控**：全程留意自己说了什么、别人什么反应、气氛有没有冷——这本身极耗认知资源；\n- **事后反刍**：回家后逐条回放“我那句话是不是很蠢”；\n- **电量差异**：内向者社交时神经系统的“消耗模式”确实更高，这是特质，不是缺陷。\n\n## 减耗三招\n\n1. **设时长预期**：提前决定“待两小时就走”，有退场的社交更放松；\n2. **降低自我监控**：把注意力从“我表现如何”挪到“对方在说什么”，紧张会下降一半；\n3. **安排回血时间**：第二天留一段独处，不安排任何社交，把它当作合理成本而非惩罚。\n\n需要独处回血的人，往往共情力强、观察细腻——用对地方，这是优势。`,
  },
  {
    title: '被误解的时候，如何表达自己的感受', cat: 4, cover: 18,
    summary: '被误解的瞬间，本能反应是辩解或沉默。但还有一种选择：把感受说清楚，同时不给对方定罪。',
    tags: '沟通,误解,表达',
    content: `“我不是这个意思！”——被误解时，这句话脱口而出，但对方听到的往往是攻击，于是解释变成新一轮争吵。\n\n## 为什么解释会失败\n\n在被误解的场景里，双方其实都觉得自己才是被冤枉的那个。此时比“澄清事实”更优先的，是**先降温情绪**。\n\n## 一个可用的顺序\n\n1. **承认对方的感受**：“我知道这样看下来，你会觉得我不在乎。”——这不是认错，是给对话降火；\n2. **陈述你的感受与意图**：“我当时的感觉是____，我的本意其实是____。”用“我”开头，不用“你居然”；\n3. **澄清关键事实**：只讲一两个最重要的信息点，不展开全部细节；\n4. **允许消化时间**：“你可以再想想，我们晚点聊。”被说服需要时间，当场逼对方接受往往适得其反。\n\n## 最后\n\n如果解释之后对方仍坚持误解，你也可以选择放下：**你对自己诚实，比对所有人清白更重要。**`,
  },
  {
    title: '小赢的力量：用微习惯搭建自信', cat: 5, cover: 19,
    summary: '自信不是喊口号喊出来的，而是被一连串“我做到了”的小证据喂养出来的。',
    tags: '自信,微习惯,自我成长',
    content: `很多想变得自信的人，会给自己定很大的目标：每天跑五公里、背一百个单词、读一小时书。坚持不了几天就放弃，反而验证了“我不行”。\n\n## 自信的证据理论\n\n自信本质上是大脑对“我可以完成某类事”的**证据积累**。证据的多少不重要，**频次**才重要——每天一个 1% 的小赢，好过每月一次 100% 的大胜。\n\n## 微习惯怎么设计\n\n1. **小到不可能失败**：不是“每天冥想 10 分钟”，而是“每天深呼吸 3 次”；\n2. **绑定既有习惯**：刷牙后立刻做，利用旧习惯当触发器；\n3. **可视化打卡**：日历上打勾，让证据“看得见”；\n4. **只加不加码**：想多做可以，但底线永远保持小。\n\n## 一个心理事实\n\n行为改变态度，比态度改变行为容易得多。先做起来，自信会追上你。`,
  },
  {
    title: '完美主义的代价：练习“足够好”', cat: 5, cover: 20,
    summary: '完美主义听起来像优点，实际常与拖延、拖延后的自我攻击打包出现。“足够好”是一种被低估的能力。',
    tags: '完美主义,自我接纳,成长',
    content: `“方案改了八版还是不敢交”“发一条消息斟酌半小时”——完美主义者往往不是做得更好，而是**做得更慢、更痛苦**。\n\n## 完美主义的隐藏账单\n\n- **拖延**：因为害怕做不完美，开始变得困难；\n- **过度修正**：80 分到 95 分花费的时间，常常超过 0 到 80 分；\n- **自我攻击**：任何瑕疵都被翻译成“我不行”，而非“这版不行”。\n\n## 练习“足够好”\n\n1. **事前定义“完成”**：动手前写下“做成什么样就算完成”，到线即停；\n2. **区分场景**：给工作邮件留 15 分钟，给作品集留一天——不是所有事都值得同样标准；\n3. **主动交出不完美**：先交 80 分的初稿收集反馈，胜过闷头打磨 95 分的猜想；\n4. **改写内在台词**：把“还有瑕疵”换成“已经达到了预设标准”。\n\n足够好不是降低要求，而是把有限的精力，花在真正重要的那 20% 上。`,
  },
]

let inserted = 0
for (const a of newArticles) {
  if (titles.has(a.title)) { console.log('  跳过重复标题:', a.title); continue }
  await conn.execute(
    `INSERT INTO knowledge_article(title, summary, content, cover_image, category_id, author_id, author_name, tags, status, read_count, published_at, created_at, updated_at)
     VALUES(?,?,?,?,?,1,?,?,1,?,NOW(),NOW(),NOW())`,
    [a.title, a.summary, a.content,
     `/uploads/article-covers/cover-${String(a.cover).padStart(2, '0')}.svg`,
     // 阅读量从 0 开始。
     // 原来这里是 `80 + Math.floor(Math.random() * 900)` —— 造出来的数字看着热闹，
     // 但它不是统计结果，而且会和之后真实累计的数字混在一起，再也分不出真假。
     a.cat, '心理科普团队', a.tags, 0],
  )
  inserted++
}
console.log(`[3] 新增文章 ${inserted} 篇；当前总数:`, (await conn.query('SELECT COUNT(*) c FROM knowledge_article'))[0][0].c)

/* ---------- 4. 可选管理员密码重置 ---------- */
if (process.env.RESET_ADMIN_PASSWORD === 'true') {
  const newAdminPassword = process.env.ADMIN_PASSWORD
  if (!newAdminPassword || newAdminPassword.length < 12) {
    throw new Error('RESET_ADMIN_PASSWORD=true 时必须提供至少 12 位 ADMIN_PASSWORD')
  }
  await conn.execute('UPDATE `user` SET password = ?, updated_at = NOW() WHERE username = ? AND user_type = 2',
    [bcrypt.hashSync(newAdminPassword, 10), process.env.ADMIN_USERNAME || 'admin'])
  console.log('[4] 管理员密码已更新（值来自环境变量，不打印明文）')
} else {
  console.log('[4] 未设置 RESET_ADMIN_PASSWORD=true，跳过管理员密码重置')
}

/* ---------- 校验 ---------- */
const [finalArts] = await conn.query('SELECT id, title, cover_image FROM knowledge_article ORDER BY id')
const covers = finalArts.map(r => r.cover_image)
const uniqTitles = new Set(finalArts.map(r => r.title))
console.log('校验: 文章总数 =', finalArts.length, '| 标题唯一 =', uniqTitles.size, '| 封面唯一 =', new Set(covers).size, '| 封面非空 =', covers.every(Boolean))
const [[userCount]] = await conn.query('SELECT COUNT(*) AS count FROM `user`')
console.log('校验: 用户总数 =', userCount.count)
await conn.end()
console.log('DONE')

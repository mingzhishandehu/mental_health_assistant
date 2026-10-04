import { config } from '../config.js'
import { PSYCHOLOGICAL_SUPPORT_SYSTEM_PROMPT } from '../prompts.js'
import { captureEvents } from '../memory/capture.js'
import { consolidateMemories } from '../memory/consolidate.js'
import { formatMemoryContext, recallMemories } from '../memory/recall.js'
import { saveEvents } from '../memory/store.js'
import { queuedMemoryWrite } from '../memory/writeQueue.js'
import { buildRagContext, formatKnowledgeContext } from '../rag/ragContext.js'
import { screenMessage } from './crisisService.js'
import { executeTool, toolDefinitions } from '../tools/registry.js'
import type { ToolDefinition } from '../tools/types.js'

/**
 * AI 对话服务。
 * - AI_ENABLED=true 且配置了 Key：走 OpenAI 兼容协议（DeepSeek / SiliconFlow）真实流式输出
 * - 否则：使用内置模拟回复流式输出，保证无 Key 也能完整演示（比 Java 版直接报错更友好）
 *
 * 对话记忆：等价 Java 版 MessageWindowChatMemory（每个会话保留最近 30 条，内存存储）。
 */

/** 模型要求调用的一次工具 */
export interface ToolCall {
  id: string
  name: string
  /** 模型拼出来的 JSON 字符串，不保证合法 */
  arguments: string
}

/**
 * 对话消息。比最小实现多了两个字段，都是为了 tool calling：
 *   - assistant 消息可以带 `tool_calls`（模型说"我要调这个工具"）
 *   - tool 消息带 `tool_call_id`（这条结果对应哪一次调用）
 *
 * 这些消息**只存在于一次请求的生命周期内**，不会进 chatMemory ——
 * 历史里留着工具调用链没有意义，下次要用重新查一遍就是了；
 * 而且把原始工具返回塞进长上下文，只会让每轮请求越来越贵。
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

export const MEMORY_WINDOW = 30
/** 单个会话在内存里最多保留的历史条数。超过窗口的部分会压进滚动摘要（见 ensureSummary），
 *  所以这里存得比窗口宽，给摘要留出原料 —— 而不是存的时候就 slice 掉。 */
export const MAX_CHAT_HISTORY = 200
export const MAX_CONVERSATIONS = 200
export const MAX_CHAT_MESSAGE_LENGTH = 2000
export const MAX_AI_RESPONSE_LENGTH = 12000

/** 连接/响应超时：防止上游长时间不响应导致请求挂起 */
const AI_FETCH_TIMEOUT_MS = 60_000
/** 流式空闲超时：超过该时长没有收到任何新片段，视为上游中断 */
const STREAM_IDLE_TIMEOUT_MS = 30_000

const chatMemory = new Map<string, ChatMessage[]>()
const conversationTails = new Map<string, Promise<void>>()

function getMemory(conversationId: string): ChatMessage[] {
  const history = chatMemory.get(conversationId)
  if (!history) return []
  // Map.set does not refresh insertion order, so explicitly move active sessions to the tail.
  chatMemory.delete(conversationId)
  chatMemory.set(conversationId, history)
  return history
}

function appendMemory(conversationId: string, ...messages: ChatMessage[]) {
  const history = [...getMemory(conversationId), ...messages]
  // 存全量（上限 MAX_CHAT_HISTORY），而不是 slice(-MEMORY_WINDOW)：
  // 溢出窗口的部分要留给 ensureSummary 压缩成摘要，不能在这里就丢掉。
  chatMemory.set(conversationId, history.slice(-MAX_CHAT_HISTORY))
  while (chatMemory.size > MAX_CONVERSATIONS) {
    const oldest = chatMemory.keys().next().value
    if (oldest === undefined) break
    chatMemory.delete(oldest)
  }
}

export function restoreMemory(conversationId: string, messages: ChatMessage[]) {
  chatMemory.delete(conversationId)
  chatMemory.set(conversationId, messages.slice(-MAX_CHAT_HISTORY))
  while (chatMemory.size > MAX_CONVERSATIONS) {
    const oldest = chatMemory.keys().next().value
    if (oldest === undefined) break
    chatMemory.delete(oldest)
  }
}

/** 每个会话的滚动摘要，以及"已经摘要到第几条"（惰性递增，避免重复摘要同一段） */
const conversationSummaries = new Map<string, string>()
const conversationSummarizedCount = new Map<string, number>()

/**
 * 把一段对话压缩成摘要。
 *
 * 只在确实超窗时才调。失败返回空串 —— 摘要失败绝不能拖垮对话，
 * 最坏情况就是退回"这段信息丢了"的旧行为，但对话照常。
 */
async function summarizeMessages(messages: ChatMessage[]): Promise<string> {
  if (!config.ai.enabled || !config.ai.apiKey || messages.length === 0) return ''

  const transcript = messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.content}`)
    .join('\n')
  if (!transcript.trim()) return ''

  try {
    const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.ai.apiKey}`,
      },
      body: JSON.stringify({
        model: config.ai.model,
        messages: [
          {
            role: 'system',
            content:
              '把这段对话压缩成几句话的摘要。保留：人物关系、说过的重要事实、当前情绪状态、未解决的问题。只陈述事实，不要评价、不要建议。',
          },
          { role: 'user', content: transcript },
        ],
        temperature: 0,
      }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) return ''
    const json = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    return (json.choices?.[0]?.message?.content ?? '').trim()
  } catch (error) {
    console.warn(
      `[memory] 摘要失败（退回硬截断）: ${error instanceof Error ? error.message : String(error)}`,
    )
    return ''
  }
}

/**
 * 滚动摘要：窗口之外被裁掉的旧消息，不直接丢，而是压进摘要。
 *
 * 惰性 + 缓存：
 *   - 只有历史超过 MEMORY_WINDOW 才工作
 *   - 用 summarizedCount 记住"已摘要到第几条"，每次只摘要**新增的**溢出，
 *     不会反复重摘要同一段（否则每轮都白花一次模型调用）
 */
async function ensureSummary(conversationId: string, history: ChatMessage[]): Promise<string> {
  const previous = conversationSummaries.get(conversationId) ?? ''
  const overflowCount = Math.max(0, history.length - MEMORY_WINDOW)
  if (overflowCount === 0) return previous

  const doneCount = conversationSummarizedCount.get(conversationId) ?? 0
  const newPart = history.slice(doneCount, overflowCount)
  if (newPart.length === 0) return previous

  const addition = await summarizeMessages(newPart)
  const merged = [previous, addition].filter(Boolean).join('\n').slice(0, 800)
  conversationSummaries.set(conversationId, merged)
  conversationSummarizedCount.set(conversationId, overflowCount)
  return merged
}

async function acquireConversationLock(conversationId: string): Promise<() => void> {
  const previous = conversationTails.get(conversationId) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => { release = resolve })
  const tail = previous.then(() => current)
  conversationTails.set(conversationId, tail)
  await previous
  return () => {
    release()
    if (conversationTails.get(conversationId) === tail) conversationTails.delete(conversationId)
  }
}

/** 无 API Key 时的模拟回复（流式输出，演示用） */
const MOCK_REPLY =
  '我听到你的分享了，谢谢你愿意把这些告诉我。🌱 每个人都会有情绪低落的时候，这并不代表你不够好。' +
  '我们可以先试着做几次深呼吸，把注意力放回当下。如果你愿意的话，可以和我说说最近发生了什么，' +
  '或者是什么让你有这样的感受？我会一直在这里陪着你。（当前为演示模式，配置 AI_API_KEY 并设置 AI_ENABLED=true 后可接入真实大模型）'

/**
 * 跑一轮流式请求：把文本片段 yield 给上层，把攒到的工具调用 **return** 出去。
 *
 * 用 async generator 的返回值传工具调用，是因为它天生适合"边流边收集"——
 * 上层写 `const r = yield* runRound(...)` 就能同时拿到转发出去的片段和最终结果，
 * 不用额外维护状态变量，也不需要在生成器外面再传一次回调。
 */
async function* runRound(
  messages: ChatMessage[],
  tools: ToolDefinition[] | undefined,
): AsyncGenerator<string, { toolCalls: ToolCall[]; content: string }> {
  const response = await Promise.race([
    fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.ai.apiKey}`,
      },
      body: JSON.stringify({
        model: config.ai.model,
        messages,
        stream: true,
        // 没有工具时连字段都不带 —— 有些上游对空数组的处理不一致
        ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
      }),
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('AI 服务连接超时')), AI_FETCH_TIMEOUT_MS),
    ),
  ])
  if (!response.ok || !response.body) {
    throw new Error(`AI 服务请求失败: HTTP ${response.status}`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let full = ''

  // 工具调用是**分片到达**的：第一片给 id 和函数名，后面若干片拼参数
  // （arguments 只是一段字符串碎片，本身不是完整 JSON）。
  // 必须按 index 归并再拼接 —— 直接按到达顺序拼，多个工具调用的参数会串在一起。
  const pending = new Map<number, ToolCall>()

  streaming: for (;;) {
    // 读取包裹空闲超时：上游长时间无数据时优雅中断，避免整条流挂死
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    const readResult = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => {
        idleTimer = setTimeout(() => resolve(null), STREAM_IDLE_TIMEOUT_MS)
      }),
    ]).finally(() => clearTimeout(idleTimer))
    if (readResult === null) {
      void reader.cancel().catch(() => {}) // 不等待 cancel，防止其挂起阻塞收尾
      if (full) {
        yield '\n\n（网络波动，本次回复可能不完整，您可以重新提问让我继续陪您聊）'
      } else {
        throw new Error('AI 服务响应中断，请重试')
      }
      break streaming
    }
    const { done, value } = readResult
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const data = trimmed.slice(5).trim()
      if (data === '[DONE]') continue
      try {
        const json = JSON.parse(data)
        const delta = json.choices?.[0]?.delta

        // 文本片段
        const fragment: string | undefined = delta?.content
        if (fragment && full.length < MAX_AI_RESPONSE_LENGTH) {
          const output = fragment.slice(0, MAX_AI_RESPONSE_LENGTH - full.length)
          full += output
          if (output) yield output
          if (full.length >= MAX_AI_RESPONSE_LENGTH) {
            await reader.cancel()
            break streaming
          }
        }

        // 工具调用片段
        for (const piece of delta?.tool_calls ?? []) {
          const index = Number(piece.index ?? 0)
          const call = pending.get(index) ?? { id: '', name: '', arguments: '' }
          if (piece.id) call.id = piece.id
          if (piece.function?.name) call.name = piece.function.name
          if (piece.function?.arguments) call.arguments += piece.function.arguments
          pending.set(index, call)
        }
      } catch {
        /* 跳过不完整行 */
      }
    }
  }

  return {
    toolCalls: [...pending.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call),
    content: full,
  }
}

/**
 * 捕获并归纳这一轮对话里的长期记忆：抽事件 → 落库 → 和已有认知消解。
 *
 * 整体包在 try 里，任何一步失败都只记日志 ——
 * 记忆是增强功能，不该影响对话，也不该让调用方还要为它写 try/catch。
 * （它本来就是 fire-and-forget 调用的，抛出去也没人接。）
 */
async function captureAndStore(
  userId: number,
  userMessage: string,
  history: ChatMessage[],
  conversationId: string,
): Promise<void> {
  try {
    // 只把最近几轮喂进去，帮它理解"它""那个"指什么。
    // system 消息要排除 —— 提示词和知识资料都不是"用户说过的话"，
    // 混进上下文会让捕获跑偏。
    const recentContext = history
      // 只留真正的对话内容：system 是提示词与知识资料，tool 是工具返回的原始数据，
      // 两者都不是"用户说过的话"，混进去会让捕获跑偏
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .slice(-4)
      .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.content}`)
      .join('\n')

    const events = await captureEvents({ userMessage, recentContext })
    if (events.length === 0) return

    const saved = await saveEvents({ userId, events, conversationId })
    const consolidated = await consolidateMemories(userId, saved.eventIds, conversationId)

    console.log(
      `[memory] 记下 ${saved.inserted} 条事、合并 ${saved.merged} 条 | ` +
      `认知：新增 ${consolidated.created} / 强化 ${consolidated.reinforced} / ` +
      `修正 ${consolidated.refined} / 取代 ${consolidated.superseded}`,
    )
  } catch (error) {
    console.warn(
      `[memory] 本轮记忆写入失败: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/** 流式生成回复片段（async generator） */
export async function* streamChat(
  conversationId: string,
  userMessage: string,
  /**
   * 说话的人。长期记忆是按用户存的，没有它就取不到也写不了 ——
   * 所以它是必需参数，而不是可选：漏传的时候应该当场报错，不该静默地不记记忆。
   */
  userId: number,
  restoredHistory?: ChatMessage[],
): AsyncGenerator<string> {
  const release = await acquireConversationLock(conversationId)
  try {
    if (restoredHistory && !chatMemory.has(conversationId)) restoreMemory(conversationId, restoredHistory)
    if (!config.ai.enabled || !config.ai.apiKey) {
      for (let i = 0; i < MOCK_REPLY.length; i += 3) {
        yield MOCK_REPLY.slice(i, i + 3)
      }
      appendMemory(conversationId, { role: 'user', content: userMessage }, { role: 'assistant', content: MOCK_REPLY })
      return
    }

    // 本轮的记忆快照（已包含刚从数据库恢复的历史）
    const memory = getMemory(conversationId)

    // 交给模型的只是窗口内的最近 MEMORY_WINDOW 条；
    // 更早的通过 ensureSummary 压成一段摘要带上，而不是直接丢掉。
    const window = memory.slice(-MEMORY_WINDOW)
    const summary = await ensureSummary(conversationId, memory)
    if (summary) {
      console.log(
        `[memory] 滚动摘要 ${summary.length} 字（历史 ${memory.length} 条，` +
        `窗口外 ${memory.length - MEMORY_WINDOW} 条已压缩，未丢弃）`,
      )
    }

    // 长期记忆：把库里关于这个人的既有了解取出来，作为一条 system 消息。
    // 和下面的知识库检索分工不同 —— 这里是"你是谁"，知识库是"世界是什么"。
    // 位置放在知识之前：对一个人的了解，比通用资料更贴近人设。
    const personal: ChatMessage[] = []
    // 长期记忆摘要：和上面 personal 那条的**用途不同**。
    // personal 是给生成模型看的完整记忆（"你是谁"）；
    // beliefSummary 是给 RAG 检索看的背景（"该往哪个方向查"）。
    // 没有它，"那我该怎么办"这种指代句检索不到上周说过的"考研放弃了"。
    let beliefSummary = ''
    if (config.memory.enabled) {
      const recalled = await recallMemories(userId)
      const memoryContext = recalled ? formatMemoryContext(recalled) : ''
      if (memoryContext) {
        personal.push({ role: 'system', content: memoryContext })
        console.log(
          `[memory] 注入既有记忆 ${memoryContext.length} 字` +
          `（认知 ${recalled?.beliefs.length ?? 0} / 变化 ${recalled?.changes.length ?? 0} / ` +
          `事件 ${recalled?.events.length ?? 0}）`,
        )
      }

      // 只取"长期认知"（beliefs）的断言拼成背景，限 200 字：
      // 太长会让背景喧宾夺主，把"这句话本身"淹没在 query 里。
      beliefSummary = (recalled?.beliefs ?? [])
        .map((belief) => belief.assertion)
        .filter(Boolean)
        .join('；')
        .slice(0, 200)

      // 写入和回复生成**并行**跑：捕获只依赖用户这句话和上文，不用等回复出来。
      // 不 await —— 记忆是增强，绝不能拖慢这次回复，更不能因为它失败让回复出不来。
      //
      // 但"并行"仅指相对本次回复而言，记忆写入**彼此之间是串行的**（按用户排队）：
      // 两轮对话挨得近时会有两个写入任务并发，而归纳那一步是「读认知 → 判断 → 写回」，
      // 并发跑到一起会各自基于同一份旧快照做决定，把演化链撞断（详见 writeQueue.ts）。
      //
      // 另外这里传的是历史的一份**快照**而不是 memory 本身：排队可能要等几秒，
      // 期间 appendMemory 会往原数组里 push 本轮消息，不拷的话后台任务会读到"未来"的内容。
      void queuedMemoryWrite(userId, () =>
        captureAndStore(userId, userMessage, [...memory], conversationId),
      )
    }

    // 高危筛查：**故意放在记忆开关外面** —— 这是安全机制，
    // 不该因为「排查记忆问题临时关掉记忆」而一起被关掉。
    // 同样是 fire-and-forget：它要读上下文、可能再调一次模型，但用户不该为它等待。
    const sessionId = Number(conversationId.replace(/^conversation_/, ''))
    if (Number.isFinite(sessionId)) {
      void screenMessage({
        userId,
        sessionId,
        userMessage,
        recentContext: window
          .filter((message) => message.role === 'user' || message.role === 'assistant')
          .slice(-4)
          .map((message) => `${message.role === 'user' ? '用户' : '助手'}：${message.content}`)
          .join('\n'),
      })
    }

    // 知识库检索：把相关片段作为一条额外的 system 消息插进上下文。
    // 位置在系统提示词之后、对话历史之前 —— 它的身份是"参考材料"，不是"对话内容"。
    // 这一段会阻塞到检索完成（最多 5s，见 ragContext 的 TOTAL_TIMEOUT_MS），
    // 拿不到就静默跳过，绝不因为检索失败让对话出不来。
    const knowledge: ChatMessage[] = []
    if (config.rag.enabled) {
      const context = await buildRagContext(userMessage, window, beliefSummary)
      if (context) {
        knowledge.push({ role: 'system', content: formatKnowledgeContext(context) })
        console.log(
          `[rag] 引用 ${context.chunks.length} 条知识: ` +
          context.chunks.map((chunk) => `#${chunk.documentId}`).join(', '),
        )
      }
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: PSYCHOLOGICAL_SUPPORT_SYSTEM_PROMPT },
      // 摘要放在对话历史之前：它是"之前聊过什么"的背景，不是当前对话本身
      ...(summary
        ? [{ role: 'system', content: `（此前对话摘要：${summary}）` } as ChatMessage]
        : []),
      ...personal,
      ...knowledge,
      ...window,
      { role: 'user', content: userMessage },
    ]

    // 第一轮：带上工具。模型可能直接回答，也可能要求先调工具查点什么。
    const first = yield* runRound(messages, toolDefinitions())
    let replyText = first.content

    if (first.toolCalls.length > 0) {
      // 把模型的调用意图原样放回历史 —— 它得看到自己刚才要求过什么，
      // 否则下面那条 tool 结果就没有出处，模型会不认账
      messages.push({
        role: 'assistant',
        content: first.content,
        tool_calls: first.toolCalls.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.name, arguments: call.arguments },
        })),
      })

      for (const call of first.toolCalls) {
        const output = await executeTool(call.name, call.arguments, { userId, conversationId })
        console.log(
          `[tool] 调用 ${call.name}(${call.arguments || '无参数'}) → 返回 ${output.length} 字`,
        )
        messages.push({ role: 'tool', content: output, tool_call_id: call.id })
      }

      // 第二轮：**不再带工具**。只允许一轮工具调用 ——
      // 查一次信息就够回答这类问题了，而且能从根上杜绝"反复调用同一个工具"的死循环。
      const second = yield* runRound(messages, undefined)
      replyText = second.content
    }

    appendMemory(
      conversationId,
      { role: 'user', content: userMessage },
      { role: 'assistant', content: replyText },
    )
  } finally {
    release()
  }
}

/**
 * 工具的契约。
 *
 * 和 RAG、长期记忆的区别：那两个是**系统主动**给模型塞信息；
 * 工具是**模型自己决定**要不要去拿。所以工具描述写得准不准，直接决定它会不会被正确调用 ——
 * description 里必须说清"什么时候该用它"，而不只是"它能做什么"。
 */

/** 工具定义（要交给模型看的那部分，遵循 OpenAI 的 function calling 格式） */
export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    /** 说什么、什么时候用、什么情况下**不要**用 —— 这三件事都要写清楚 */
    description: string
    parameters: {
      type: 'object'
      properties: Record<string, unknown>
      required?: string[]
    }
  }
}

/** 执行工具时能拿到的上下文 */
export interface ToolContext {
  userId: number
  conversationId: string
}

export interface Tool {
  definition: ToolDefinition
  /**
   * 执行工具，返回一段给模型看的文本。
   *
   * **不要抛异常**：失败了也要返回一句人话（"没有查到关于这件事的记录"）。
   * 让模型知道"这次没查到"，它才能给出得体的回应；
   * 而如果抛出去被上层吞掉，模型会误以为"工具用过了、确实没信息"，两者听起来一样，但它没法向用户解释。
   */
  execute(args: Record<string, unknown>, context: ToolContext): Promise<string>
}

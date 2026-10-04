/**
 * 两条记忆有多像（0~1）。
 *
 * 用字符二元组而不是分词：中文没有空格，分词要引库还不一定准；
 * 二元组对这种改写已经足够灵敏，实现只要几行 ——
 * "用户打算考研，目标是本校" 与 "用户正在准备考研，目标院校是本校" 能算出 0.5 以上。
 *
 * 之所以独立成文件：捕获阶段的"批内去重"和归纳阶段的"判断这算不算变化"都要用它，
 * 两处各写一份迟早会不一致。
 */
export function similarity(a: string, b: string): number {
  const bigrams = (text: string) =>
    new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)))
  const setA = bigrams(a)
  const setB = bigrams(b)
  if (setA.size === 0 || setB.size === 0) return 0
  let overlap = 0
  for (const gram of setA) if (setB.has(gram)) overlap++
  // 除以较小的集合：短句是长句的子集时，也该判成相似
  return overlap / Math.min(setA.size, setB.size)
}

/** 相似度超过这个值就当作同一件事 */
export const DUPLICATE_THRESHOLD = 0.5

/**
 * 相似度超过这个值，说明两条只是**措辞不同**，说的还是同一件事。
 * 归纳时如果把它判成"变化（supersede）"，那其实是搞错了 ——
 * 真正发生变化的两条应该明显不同（"想考研" vs "不想考了"）。
 */
export const SAME_MEANING_THRESHOLD = 0.7

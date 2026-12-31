export interface QuizItem {
  id: string
  question: string
  answer: string
  source: string
  /** 大类，如 科举 / 副本 / 节日活动 / 日常 / 口袋版 / 其他 */
  category?: string
  /** 子类，如 乡试 / 元宵灯谜 / 房都尉 */
  sub?: string
  /** 四个选项（官网题库在线结果才有），options[0] 即正确答案 */
  options?: string[]
}

export interface QuizResult extends QuizItem {
  /** 0 - 1 的匹配度 */
  score: number
}

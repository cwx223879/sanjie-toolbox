import { quizItems } from './mockData'
import { requestApi } from './cloud'
import type { QuizItem, QuizResult } from './types'

// 数据来源优先级：
// 1. 微信云开发云函数 quiz（题库检索 / 官网题库 / 纠错）
// 2. 云托管容器（攻略、召唤兽、图标识别等接口；H5 与本地调试走 HTTP）
// 3. 内置题库兜底
export type DataSource = 'cloud' | 'http' | 'local'

export interface QuizSearchResult {
  list: QuizResult[]
  source: DataSource
  total: number
  /** 整库按大类统计的题目数 */
  categories: Record<string, number>
  /** 当前大类下按子类统计的题目数 */
  subs: Record<string, number>
}

function cloudApi() {
  const wx = (globalThis as any).wx
  const cloud = wx && wx.cloud
  return cloud && typeof cloud.callFunction === 'function' ? cloud : null
}

async function callCloud(name: string, data: any) {
  const cloud = cloudApi()
  if (!cloud) return null
  const res = await cloud.callFunction({ name, data })
  const result = res && res.result
  return result && result.ok ? result.data : null
}

function matchScore(question: string, keyword: string): number {
  if (question.includes(keyword)) return 1
  const chars = new Set(question.split(''))
  let hit = 0
  for (const ch of keyword) {
    if (chars.has(ch)) hit += 1
  }
  return hit / keyword.length
}

function localSearch(keyword: string, cat: string, sub: string): QuizSearchResult {
  const categories: Record<string, number> = {}
  for (const item of quizItems) {
    const key = item.category || '其他'
    categories[key] = (categories[key] || 0) + 1
  }

  const catFiltered = cat && cat !== '全部' ? quizItems.filter((item) => (item.category || '其他') === cat) : quizItems
  const subs: Record<string, number> = {}
  if (cat && cat !== '全部') {
    for (const item of catFiltered) {
      const key = item.sub || '未分类'
      subs[key] = (subs[key] || 0) + 1
    }
  }

  const scoped = sub && sub !== '全部子类' ? catFiltered.filter((item) => (item.sub || '未分类') === sub) : catFiltered
  const kw = keyword.trim()
  const matched = kw
    ? scoped
        .map((item) => ({ ...item, score: matchScore(item.question, kw) }))
        .filter((item) => item.score >= 0.6)
        .sort((a, b) => b.score - a.score)
    : scoped.map((item) => ({ ...item, score: 1 }))

  return { list: matched.slice(0, 50), source: 'local', total: matched.length, categories, subs }
}

export async function searchQuiz(keyword: string, cat = '全部', sub = '全部子类'): Promise<QuizSearchResult> {
  const kw = keyword.trim()

  try {
    const cloudData = await callCloud('quiz', { action: 'search', keyword: kw, category: cat, sub })
    if (cloudData && Array.isArray(cloudData.list)) {
      return {
        list: cloudData.list,
        source: 'cloud',
        total: Number(cloudData.total) || cloudData.list.length,
        categories: cloudData.categories || {},
        subs: cloudData.subs || {}
      }
    }
  } catch (err) {
    // 继续尝试 HTTP
  }

  try {
    const res = await requestApi<any>('/api/quiz', { method: 'POST', data: { kw, cat, sub } })
    if (res.statusCode === 200 && res.data && Array.isArray(res.data.list)) {
      return {
        list: res.data.list,
        source: 'http',
        total: Number(res.data.total) || res.data.list.length,
        categories: res.data.categories || {},
        subs: res.data.subs || {}
      }
    }
  } catch (err) {
    // 继续走内置题库
  }

  return localSearch(kw, cat, sub)
}

/** 在线检索结果来源：云函数 / 本地 HTTP 中转 / 全部失败 */
export type RemoteSource = 'cloud' | 'http' | 'none'

export interface RemoteQuizResult {
  ok: boolean
  total: number
  list: QuizItem[]
  source: RemoteSource
}

// 实时查官网题库，不落库：云函数 -> 本地 HTTP -> 空结果
export async function searchRemoteQuiz(keyword: string): Promise<RemoteQuizResult> {
  const kw = keyword.trim()
  if (!kw) return { ok: true, total: 0, list: [], source: 'none' }

  try {
    const cloudData = await callCloud('quiz', { action: 'remote', kw })
    if (cloudData && Array.isArray(cloudData.list)) {
      return {
        ok: cloudData.ok !== false,
        total: Number(cloudData.total) || cloudData.list.length,
        list: cloudData.list,
        source: 'cloud'
      }
    }
  } catch (err) {
    // 继续尝试本地 HTTP
  }

  try {
    const res = await requestApi<any>('/api/quiz/remote', { method: 'POST', data: { kw }, timeout: 8000 })
    if (res.statusCode === 200 && res.data && Array.isArray(res.data.list)) {
      return {
        ok: res.data.ok !== false,
        total: Number(res.data.total) || res.data.list.length,
        list: res.data.list,
        source: 'http'
      }
    }
  } catch (err) {
    // 走空结果
  }

  return { ok: false, total: 0, list: [], source: 'none' }
}

/** 图标识别候选：distance 是汉明距离，越小越像，不直接展示给用户 */
export interface IconCandidate {
  name: string
  group: string
  distance: number
}

export interface IconRecognizeResult {
  ok: boolean
  boxes?: number
  candidates?: IconCandidate[]
  error?: string
}

const DISTANCE_UNKNOWN = 99

function normalizeCandidates(value: unknown): IconCandidate[] {
  if (!Array.isArray(value)) return []
  const list: IconCandidate[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.name !== 'string') continue
    list.push({
      name: row.name,
      group: typeof row.group === 'string' ? row.group : '',
      distance: typeof row.distance === 'number' ? row.distance : DISTANCE_UNKNOWN
    })
  }
  return list
}

// 整图识别：前端只传 data URL，图标定位与匹配都在服务端完成。
// 接口失败时 HTTP 仍是 200，靠 body 里的 ok 区分。
export async function recognizeIcon(base64: string): Promise<IconRecognizeResult> {
  const image = base64.trim()
  if (!image) return { ok: false, error: '没读到图片，请重新选择' }

  try {
    const res = await requestApi<Record<string, unknown>>('/api/icon/recognize', {
      method: 'POST',
      data: { image },
      timeout: 30000
    })
    const data = res.data
    if (res.statusCode !== 200 || !data || typeof data !== 'object') {
      return { ok: false }
    }
    if (data.ok === false) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : '' }
    }
    return {
      ok: true,
      boxes: typeof data.boxes === 'number' ? data.boxes : undefined,
      candidates: normalizeCandidates(data.candidates)
    }
  } catch (err) {
    return { ok: false }
  }
}

export async function reportQuiz(question: string, currentAnswer: string, suggestion: string) {
  try {
    const cloudResult = await callCloud('quiz', {
      action: 'report',
      question,
      currentAnswer,
      suggestion
    })
    if (cloudResult) return true
  } catch (err) {
    // 继续尝试 HTTP
  }

  try {
    const res = await requestApi('/api/quiz/report', {
      method: 'POST',
      data: { question, currentAnswer, suggestion }
    })
    return res.statusCode === 200
  } catch (err) {
    return false
  }
}

/** 副本难度分类，攻略页按此顺序分组展示 */
export type DungeonType = '普通' | '侠士' | '英雄' | '特殊'

/** 答题 / 问答条目：q 是问题或场景，a 是答案，note 是补充说明（可能为空串） */
export interface QaItem {
  q: string
  a: string
  note: string
}

/** 攻略 · 副本列表项：只有概要字段，流程 / 产出 / 注意事项在详情里 */
export interface DungeonSummary {
  id: string
  name: string
  type: DungeonType
  /** 标记「系列副本」，空串表示普通条目 */
  series: string
  level: string
  players: string
  entry: string
  duration: string
}

export interface DungeonDetail extends DungeonSummary {
  steps: string[]
  /** 战斗技巧，按战斗逐条列出 */
  battle: string[]
  /** 紧急任务，空串表示该条没有 */
  urgent: string
  /** 答题答案，按数据顺序展示 */
  qa: QaItem[]
  drops: string[]
  tips: string[]
  note: string
  source: string[]
}

export interface DungeonListResult {
  ok: boolean
  updatedAt: string
  list: DungeonSummary[]
}

export interface DungeonDetailResult {
  ok: boolean
  data: DungeonDetail | null
}

/** 攻略 · 日常 / 周末活动列表项 */
export interface ActivitySummary {
  id: string
  name: string
  /** 周末活动 / 日常活动 */
  type: string
  level: string
  players: string
  entry: string
  duration: string
}

export interface ActivityDetail extends ActivitySummary {
  steps: string[]
  /** 战斗技巧，含定棋 / 走位这类玩法要点 */
  battle: string[]
  urgent: string
  qa: QaItem[]
  drops: string[]
  tips: string[]
  note: string
  source: string[]
}

export interface ActivityListResult {
  ok: boolean
  updatedAt: string
  types: string[]
  list: ActivitySummary[]
}

export interface ActivityDetailResult {
  ok: boolean
  data: ActivityDetail | null
}

/** 攻略 · 如梦奇谭（看戏）列表项 */
export interface TheaterSummary {
  id: string
  name: string
  level: string
  players: string
  entry: string
  duration: string
}

export interface TheaterDetail extends TheaterSummary {
  steps: string[]
  /** 战斗技巧，按战斗逐条列出 */
  battle: string[]
  /** 紧急任务，空串表示该条没有 */
  urgent: string
  /** 答题答案，按数据顺序展示 */
  qa: QaItem[]
  drops: string[]
  tips: string[]
  note: string
  source: string[]
}

export interface TheaterListResult {
  ok: boolean
  updatedAt: string
  list: TheaterSummary[]
}

export interface TheaterDetailResult {
  ok: boolean
  data: TheaterDetail | null
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function toTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
}

// 答题答案逐项归一化：q / a / note 缺省为空串，问题与答案都空的条目直接丢弃
function toQaList(value: unknown): QaItem[] {
  if (!Array.isArray(value)) return []
  const list: QaItem[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const qa: QaItem = { q: toText(row.q), a: toText(row.a), note: toText(row.note) }
    if (!qa.q && !qa.a) continue
    list.push(qa)
  }
  return list
}

/** 副本与如梦奇谭共用的概要字段 */
interface SummaryBase {
  id: string
  name: string
  level: string
  players: string
  entry: string
  duration: string
}

function toSummaryBase(row: Record<string, unknown>): SummaryBase {
  return {
    id: toText(row.id),
    name: toText(row.name),
    level: toText(row.level),
    players: toText(row.players),
    entry: toText(row.entry),
    duration: toText(row.duration)
  }
}

const DUNGEON_TYPES: DungeonType[] = ['普通', '侠士', '英雄', '特殊']

// 分类缺失或不在四类内时落到「普通」，避免列表出现无法分组的数据
function toDungeonType(value: unknown): DungeonType {
  const text = toText(value)
  return DUNGEON_TYPES.find((item) => item === text) || '普通'
}

function toSummary(row: Record<string, unknown>): DungeonSummary {
  return {
    ...toSummaryBase(row),
    type: toDungeonType(row.type),
    series: toText(row.series)
  }
}

function toTheaterSummary(row: Record<string, unknown>): TheaterSummary {
  return toSummaryBase(row)
}

function normalizeDungeonList(value: unknown): DungeonSummary[] {
  if (!Array.isArray(value)) return []
  const list: DungeonSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const summary = toSummary(item as Record<string, unknown>)
    if (!summary.id) continue
    list.push(summary)
  }
  return list
}

function normalizeDungeon(value: unknown): DungeonDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const summary = toSummary(row)
  if (!summary.id) return null
  return {
    ...summary,
    steps: toTextList(row.steps),
    battle: toTextList(row.battle),
    urgent: toText(row.urgent),
    qa: toQaList(row.qa),
    drops: toTextList(row.drops),
    tips: toTextList(row.tips),
    note: toText(row.note),
    source: toTextList(row.source)
  }
}

function toActivitySummary(row: Record<string, unknown>): ActivitySummary {
  return {
    ...toSummaryBase(row),
    type: toText(row.type)
  }
}

function normalizeActivityList(value: unknown): ActivitySummary[] {
  if (!Array.isArray(value)) return []
  const list: ActivitySummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const summary = toActivitySummary(item as Record<string, unknown>)
    if (!summary.id) continue
    list.push(summary)
  }
  return list
}

function normalizeActivity(value: unknown): ActivityDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const summary = toActivitySummary(row)
  if (!summary.id) return null
  return {
    ...summary,
    steps: toTextList(row.steps),
    battle: toTextList(row.battle),
    urgent: toText(row.urgent),
    qa: toQaList(row.qa),
    drops: toTextList(row.drops),
    tips: toTextList(row.tips),
    note: toText(row.note),
    source: toTextList(row.source)
  }
}

function normalizeTheaterList(value: unknown): TheaterSummary[] {
  if (!Array.isArray(value)) return []
  const list: TheaterSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const summary = toTheaterSummary(item as Record<string, unknown>)
    if (!summary.id) continue
    list.push(summary)
  }
  return list
}

function normalizeTheater(value: unknown): TheaterDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const summary = toTheaterSummary(row)
  if (!summary.id) return null
  return {
    ...summary,
    steps: toTextList(row.steps),
    battle: toTextList(row.battle),
    urgent: toText(row.urgent),
    qa: toQaList(row.qa),
    drops: toTextList(row.drops),
    tips: toTextList(row.tips),
    note: toText(row.note),
    source: toTextList(row.source)
  }
}

// 副本列表：失败时不抛错，由页面决定是否展示重试
export async function getDungeons(): Promise<DungeonListResult> {
  try {
    const res = await requestApi<Record<string, unknown>>('/api/dungeons')
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, updatedAt: toText(data.updatedAt), list: normalizeDungeonList(data.list) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, updatedAt: '', list: [] }
}

export async function getDungeon(id: string): Promise<DungeonDetailResult> {
  const key = id.trim()
  if (!key) return { ok: false, data: null }
  try {
    const res = await requestApi<Record<string, unknown>>(`/api/dungeons/${encodeURIComponent(key)}`)
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, data: normalizeDungeon(data.data) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, data: null }
}

// 日常 / 周末活动列表：失败不抛错，由页面决定是否展示重试
export async function getActivities(): Promise<ActivityListResult> {
  try {
    const res = await requestApi<Record<string, unknown>>('/api/activities')
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return {
        ok: true,
        updatedAt: toText(data.updatedAt),
        types: toTextList(data.types),
        list: normalizeActivityList(data.list)
      }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, updatedAt: '', types: [], list: [] }
}

export async function getActivity(id: string): Promise<ActivityDetailResult> {
  const key = id.trim()
  if (!key) return { ok: false, data: null }
  try {
    const res = await requestApi<Record<string, unknown>>(`/api/activities/${encodeURIComponent(key)}`)
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, data: normalizeActivity(data.data) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, data: null }
}

// 如梦奇谭（看戏）列表：同样失败不抛错，由页面决定是否展示重试
export async function getTheaters(): Promise<TheaterListResult> {
  try {
    const res = await requestApi<Record<string, unknown>>('/api/theaters')
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, updatedAt: toText(data.updatedAt), list: normalizeTheaterList(data.list) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, updatedAt: '', list: [] }
}

export async function getTheater(id: string): Promise<TheaterDetailResult> {
  const key = id.trim()
  if (!key) return { ok: false, data: null }
  try {
    const res = await requestApi<Record<string, unknown>>(`/api/theaters/${encodeURIComponent(key)}`)
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, data: normalizeTheater(data.data) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, data: null }
}

/** 神器任务分类：起 / 转 / 合 */
export type ArtifactType = '起' | '转' | '合'

/** 神器任务的通用规则：刷新、领取入口、奖励说明、紧急任务说明 */
export interface ArtifactCommonInfo {
  refresh: string
  entry: string
  note: string
  urgentRule: string
}

/** 攻略 · 神器任务列表项：只有概要字段，流程 / 产出 / 注意事项在详情里 */
export interface ArtifactSummary {
  id: string
  name: string
  type: ArtifactType
  level: string
  players: string
  entry: string
  duration: string
}

export interface ArtifactDetail extends ArtifactSummary {
  steps: string[]
  /** 战斗技巧，按战斗逐条列出 */
  battle: string[]
  /** 紧急任务，空串表示该条没有 */
  urgent: string
  /** 答题答案，按数据顺序展示 */
  qa: QaItem[]
  drops: string[]
  tips: string[]
  note: string
  source: string[]
}

export interface ArtifactListResult {
  ok: boolean
  updatedAt: string
  commonInfo: ArtifactCommonInfo
  list: ArtifactSummary[]
}

export interface ArtifactDetailResult {
  ok: boolean
  data: ArtifactDetail | null
}

const ARTIFACT_TYPES: ArtifactType[] = ['起', '转', '合']

// 分类缺失或不在三类内时落到「起」，避免列表出现无法分组的数据
function toArtifactType(value: unknown): ArtifactType {
  const text = toText(value)
  return ARTIFACT_TYPES.find((item) => item === text) || '起'
}

function toArtifactSummary(row: Record<string, unknown>): ArtifactSummary {
  return {
    ...toSummaryBase(row),
    type: toArtifactType(row.type)
  }
}

function toArtifactCommonInfo(value: unknown): ArtifactCommonInfo {
  if (!value || typeof value !== 'object') return { refresh: '', entry: '', note: '', urgentRule: '' }
  const row = value as Record<string, unknown>
  return {
    refresh: toText(row.refresh),
    entry: toText(row.entry),
    note: toText(row.note),
    urgentRule: toText(row.urgentRule)
  }
}

function normalizeArtifactList(value: unknown): ArtifactSummary[] {
  if (!Array.isArray(value)) return []
  const list: ArtifactSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const summary = toArtifactSummary(item as Record<string, unknown>)
    if (!summary.id) continue
    list.push(summary)
  }
  return list
}

function normalizeArtifact(value: unknown): ArtifactDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const summary = toArtifactSummary(row)
  if (!summary.id) return null
  return {
    ...summary,
    steps: toTextList(row.steps),
    battle: toTextList(row.battle),
    urgent: toText(row.urgent),
    qa: toQaList(row.qa),
    drops: toTextList(row.drops),
    tips: toTextList(row.tips),
    note: toText(row.note),
    source: toTextList(row.source)
  }
}

// 神器任务列表：同样失败不抛错，由页面决定是否展示重试
export async function getArtifacts(): Promise<ArtifactListResult> {
  try {
    const res = await requestApi<Record<string, unknown>>('/api/artifacts')
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return {
        ok: true,
        updatedAt: toText(data.updatedAt),
        commonInfo: toArtifactCommonInfo(data.commonInfo),
        list: normalizeArtifactList(data.list)
      }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, updatedAt: '', commonInfo: { refresh: '', entry: '', note: '', urgentRule: '' }, list: [] }
}

export async function getArtifact(id: string): Promise<ArtifactDetailResult> {
  const key = id.trim()
  if (!key) return { ok: false, data: null }
  try {
    const res = await requestApi<Record<string, unknown>>(`/api/artifacts/${encodeURIComponent(key)}`)
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, data: normalizeArtifact(data.data) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, data: null }
}

/** 攻略 · 挑战玩法条目列表项：名称 + 等级 / 人数 / 入口 / 时长 */
export interface ChallengeItemSummary {
  id: string
  name: string
  level: string
  players: string
  entry: string
  duration: string
}

/** 挑战玩法分组：天罡星 / 地煞星 / 生死劫 / 化圣 / 杀法与技巧，key 由数据给出 */
export interface ChallengeGroupSummary {
  key: string
  name: string
  /** 该组的通用规则说明，可能为空串 */
  intro: string
  count: number
  items: ChallengeItemSummary[]
}

export interface ChallengeDetail extends ChallengeItemSummary {
  /** 所属分组的 key */
  group: string
  /** 所属分组的名称，详情顶部标签用 */
  groupName: string
  steps: string[]
  /** 战斗技巧，按战斗逐条列出 */
  battle: string[]
  /** 紧急任务，空串表示该条没有 */
  urgent: string
  /** 答题答案，按数据顺序展示 */
  qa: QaItem[]
  tips: string[]
  note: string
  source: string[]
}

export interface ChallengeListResult {
  ok: boolean
  updatedAt: string
  groups: ChallengeGroupSummary[]
}

export interface ChallengeDetailResult {
  ok: boolean
  data: ChallengeDetail | null
}

function normalizeChallengeItems(value: unknown): ChallengeItemSummary[] {
  if (!Array.isArray(value)) return []
  const list: ChallengeItemSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const summary = toSummaryBase(item as Record<string, unknown>)
    if (!summary.id) continue
    list.push(summary)
  }
  return list
}

// 分组名与 intro 缺失时为空串，count 异常时用条目数兜底
function normalizeChallengeGroups(value: unknown): ChallengeGroupSummary[] {
  if (!Array.isArray(value)) return []
  const groups: ChallengeGroupSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const key = toText(row.key)
    if (!key) continue
    const items = normalizeChallengeItems(row.items)
    const count = typeof row.count === 'number' && row.count >= 0 ? row.count : items.length
    groups.push({
      key,
      name: toText(row.name),
      intro: toText(row.intro),
      count,
      items
    })
  }
  return groups
}

function normalizeChallenge(value: unknown): ChallengeDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const summary = toSummaryBase(row)
  if (!summary.id) return null
  return {
    ...summary,
    group: toText(row.group),
    groupName: toText(row.groupName),
    steps: toTextList(row.steps),
    battle: toTextList(row.battle),
    urgent: toText(row.urgent),
    qa: toQaList(row.qa),
    tips: toTextList(row.tips),
    note: toText(row.note),
    source: toTextList(row.source)
  }
}

// 挑战玩法列表：一次取回全部分组与条目，失败不抛错
export async function getChallenges(): Promise<ChallengeListResult> {
  try {
    const res = await requestApi<Record<string, unknown>>('/api/challenges')
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, updatedAt: toText(data.updatedAt), groups: normalizeChallengeGroups(data.groups) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, updatedAt: '', groups: [] }
}

export async function getChallenge(id: string): Promise<ChallengeDetailResult> {
  const key = id.trim()
  if (!key) return { ok: false, data: null }
  try {
    const res = await requestApi<Record<string, unknown>>(`/api/challenges/${encodeURIComponent(key)}`)
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return { ok: true, data: normalizeChallenge(data.data) }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, data: null }
}

/** 召唤兽类型：普通 / 稀有 / 神兽 / 泡泡灵仙，直接沿用官方数据分组 */
export type PetType = '普通' | '稀有' | '神兽' | '泡泡灵仙'

/** 六项资质：攻击 / 防御 / 体力 / 法力 / 速度 / 躲闪，值为 [下限, 上限] */
export interface PetZizhi {
  attack?: [number, number]
  def?: [number, number]
  hp?: [number, number]
  magic?: [number, number]
  speed?: [number, number]
  dodge?: [number, number]
}

export interface PetInfo {
  id: string
  name: string
  type: PetType
  /** 参战等级，0 表示无门槛 */
  carryLv: number
  scene: string
  /** 成长 [下限, 上限] */
  grow: [number, number]
  zizhi: PetZizhi
  desc: string
  /** 必带技能 */
  base: string[]
  /** 可能携带技能（神兽为初始技能） */
  maybe: string[]
  /** 神兽转生后技能 */
  rebirth: string[]
}

export interface PetSkill {
  name: string
  desc: string
}

export interface PetDataResult {
  ok: boolean
  updatedAt: string
  source: string
  pets: PetInfo[]
  skills: PetSkill[]
}

function toNumPair(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined
  const a = Number(value[0])
  const b = Number(value[1])
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined
  return [a, b]
}

function normalizePetZizhi(value: unknown): PetZizhi {
  if (!value || typeof value !== 'object') return {}
  const row = value as Record<string, unknown>
  const out: PetZizhi = {}
  for (const key of ['attack', 'def', 'hp', 'magic', 'speed', 'dodge'] as const) {
    const pair = toNumPair(row[key])
    if (pair) out[key] = pair
  }
  return out
}

function normalizePets(value: unknown): PetInfo[] {
  if (!Array.isArray(value)) return []
  const list: PetInfo[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const id = toText(row.id)
    const name = toText(row.name)
    if (!id || !name) continue
    const type = toText(row.type)
    list.push({
      id,
      name,
      type: (type === '稀有' || type === '神兽' || type === '泡泡灵仙' ? type : '普通') as PetType,
      carryLv: Number(row.carryLv) || 0,
      scene: toText(row.scene),
      grow: toNumPair(row.grow) || [1, 1],
      zizhi: normalizePetZizhi(row.zizhi),
      desc: toText(row.desc),
      base: toTextList(row.base),
      maybe: toTextList(row.maybe),
      rebirth: toTextList(row.rebirth)
    })
  }
  return list
}

function normalizeSkills(value: unknown): PetSkill[] {
  if (!Array.isArray(value)) return []
  const list: PetSkill[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const name = toText(row.name)
    if (!name) continue
    list.push({ name, desc: toText(row.desc) })
  }
  return list
}

// 召唤兽图鉴与技能：全量一次取回，模拟打书 / 模拟合宠共用
export async function getPets(): Promise<PetDataResult> {
  try {
    const res = await requestApi<Record<string, unknown>>('/api/pets', { timeout: 6000 })
    const data = res.data
    if (res.statusCode === 200 && data && data.ok === true) {
      return {
        ok: true,
        updatedAt: toText(data.updatedAt),
        source: toText(data.source),
        pets: normalizePets(data.pets),
        skills: normalizeSkills(data.skills)
      }
    }
  } catch (err) {
    // 网络异常统一按失败处理
  }
  return { ok: false, updatedAt: '', source: '', pets: [], skills: [] }
}

const cloud = require('wx-server-sdk')
const https = require('https')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const $ = db.command.aggregate
const COLLECTION = 'quiz_items'
const REPORT_COLLECTION = 'quiz_reports'
const PAGE_SIZE = 50

// 官网题库在线检索：模块级缓存，冷启动后复用，TTL 10 分钟
const REMOTE_API = 'https://xyqtbq.webapp.163.com/tiku/search'
const REMOTE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const REMOTE_REFERER = 'https://xyq.163.com/tools/tk.html'
const REMOTE_TIMEOUT = 5000
const REMOTE_TTL = 10 * 60 * 1000
const REMOTE_CACHE_MAX = 300
const remoteCache = new Map()

exports.main = async (event = {}) => {
  const action = event.action || 'search'

  if (action === 'search') return search(event)
  if (action === 'remote') return remote(event)
  if (action === 'import') return importItems(event)
  if (action === 'report') return report(event)
  return { ok: false, reason: `unknown action: ${action}` }
}

function score(question, keyword) {
  if (question.includes(keyword)) return 1
  const chars = new Set(question.split(''))
  let hit = 0
  for (const ch of keyword) {
    if (chars.has(ch)) hit += 1
  }
  return hit / keyword.length
}

async function categoryStats() {
  const stats = {}
  try {
    const res = await db
      .collection(COLLECTION)
      .aggregate()
      .group({ _id: '$category', n: $.sum(1) })
      .end()
    for (const row of res.list || []) {
      const key = row._id || '其他'
      stats[key] = row.n
    }
  } catch (err) {
    // 聚合失败时忽略统计，不影响查询
  }
  return stats
}

async function subStats(category) {
  const stats = {}
  if (!category) return stats
  try {
    const res = await db
      .collection(COLLECTION)
      .aggregate()
      .match({ category })
      .group({ _id: '$sub', n: $.sum(1) })
      .end()
    for (const row of res.list || []) {
      const key = row._id || '未分类'
      stats[key] = row.n
    }
  } catch (err) {
    // 聚合失败时忽略统计，不影响查询
  }
  return stats
}

async function search(event) {
  const keyword = String(event.keyword || event.kw || '').trim()
  const cat = String(event.category || event.cat || '').trim()
  const sub = String(event.sub || '').trim()

  const where = {}
  if (cat && cat !== '全部') where.category = cat
  if (sub && sub !== '全部子类') where.sub = sub

  try {
    const categories = await categoryStats()
    const subs = cat && cat !== '全部' ? await subStats(cat) : {}

    if (!keyword) {
      const counted = await db.collection(COLLECTION).where(where).count()
      const items = await db.collection(COLLECTION).where(where).limit(PAGE_SIZE).get()
      return {
        ok: true,
        data: {
          total: counted.total || 0,
          list: (items.data || []).map((item) => ({ ...item, score: 1 })),
          categories,
          subs
        }
      }
    }

    // 先用正则做包含匹配，命中率最高
    const exactWhere = {
      ...where,
      question: db.RegExp({ regexp: keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), options: 'i' })
    }
    const exact = await db.collection(COLLECTION).where(exactWhere).limit(PAGE_SIZE).get()
    const exactCount = await db.collection(COLLECTION).where(exactWhere).count()

    if (exact.data && exact.data.length) {
      return {
        ok: true,
        data: {
          total: exactCount.total || exact.data.length,
          list: exact.data.map((item) => ({ ...item, score: 1 })),
          categories,
          subs
        }
      }
    }

    // 没有包含匹配时退回取样做相似度排序
    const sample = await db.collection(COLLECTION).where(where).limit(500).get()
    const list = (sample.data || [])
      .map((item) => ({ ...item, score: score(item.question, keyword) }))
      .filter((item) => item.score >= 0.6)
      .sort((a, b) => b.score - a.score)
      .slice(0, PAGE_SIZE)

    return { ok: true, data: { total: list.length, list, categories, subs } }
  } catch (err) {
    return { ok: true, data: { total: 0, list: [], categories: {}, subs: {} } }
  }
}

function remoteCacheGet(keyword) {
  const entry = remoteCache.get(keyword)
  if (!entry) return null
  if (Date.now() - entry.at > REMOTE_TTL) {
    remoteCache.delete(keyword)
    return null
  }
  return entry
}

function remoteCacheSet(keyword, value) {
  if (!remoteCache.has(keyword) && remoteCache.size >= REMOTE_CACHE_MAX) {
    const oldest = remoteCache.keys().next()
    if (!oldest.done) remoteCache.delete(oldest.value)
  }
  remoteCache.set(keyword, { at: Date.now(), ...value })
}

function fetchRemoteText(keyword) {
  return new Promise((resolve, reject) => {
    const target = `${REMOTE_API}?c=&q=${encodeURIComponent(keyword)}&f=show`
    const req = https.get(
      target,
      {
        headers: {
          'User-Agent': REMOTE_UA,
          Referer: REMOTE_REFERER,
          Accept: 'application/json, text/javascript, */*; q=0.01'
        },
        timeout: REMOTE_TIMEOUT
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          reject(new Error(`官网返回 ${res.statusCode}`))
          return
        }
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        res.on('error', () => reject(new Error('读取官网响应失败')))
      }
    )
    req.on('timeout', () => req.destroy(new Error('官网请求超时')))
    req.on('error', (err) => reject(new Error((err && err.message) || '官网请求失败')))
  })
}

// 返回形如 show({...});
function stripJsonp(text) {
  const start = text.indexOf('(')
  const end = text.lastIndexOf(')')
  if (start === -1 || end <= start) throw new Error('官网返回格式异常')
  return text.slice(start + 1, end)
}

function mapRemoteList(payload) {
  const rows = payload && Array.isArray(payload.data) ? payload.data : []
  const list = []
  rows.forEach((row, index) => {
    const options = Array.isArray(row && row.answers) ? row.answers.map((item) => String(item || '')) : []
    const question = String((row && row.question) || '').trim()
    const answer = options[0] || ''
    if (!question || !answer) return
    list.push({
      id: `remote-${index}`,
      question,
      answer,
      options,
      source: `官网题库·${String((row && row.category) || '未分类')}`,
      remote: true
    })
  })
  return list
}

async function remote(event) {
  const keyword = String(event.kw || event.keyword || '').trim()
  if (!keyword) {
    return { ok: true, data: { ok: true, total: 0, list: [], cached: false } }
  }

  const hit = remoteCacheGet(keyword)
  if (hit) {
    return { ok: true, data: { ok: true, total: hit.total, list: hit.list, cached: true } }
  }

  try {
    const text = await fetchRemoteText(keyword)
    const payload = JSON.parse(stripJsonp(text))
    const list = mapRemoteList(payload)
    remoteCacheSet(keyword, { total: list.length, list })
    return { ok: true, data: { ok: true, total: list.length, list, cached: false } }
  } catch (err) {
    const reason = String((err && err.message) || '官网题库请求失败').slice(0, 80)
    return { ok: true, data: { ok: false, total: 0, list: [], error: reason } }
  }
}

async function importItems(event) {
  const secret = process.env.IMPORT_SECRET
  if (!secret || event.secret !== secret) {
    return { ok: false, reason: 'unauthorized' }
  }

  const raw = Array.isArray(event.list) ? event.list : []
  const list = raw
    .map((item, index) => {
      const question = item && String(item.question || '').trim()
      const answer = item && String(item.answer || '').trim()
      if (!question || !answer) return null
      return {
        id: String(item.id || `q${Date.now()}${index}`),
        question,
        answer,
        source: String(item.source || '导入题库'),
        category: String(item.category || '其他'),
        createdAt: db.serverDate()
      }
    })
    .filter(Boolean)

  if (!list.length) return { ok: false, reason: '没有可用题目，需要 question 与 answer 字段' }

  for (const item of list) {
    await db.collection(COLLECTION).add({ data: item })
  }
  return { ok: true, count: list.length }
}

async function report(event) {
  const question = String(event.question || '').trim()
  if (!question) return { ok: false, reason: '缺少题目内容' }

  await db.collection(REPORT_COLLECTION).add({
    data: {
      question,
      currentAnswer: String(event.currentAnswer || ''),
      suggestion: String(event.suggestion || ''),
      createdAt: db.serverDate()
    }
  })
  return { ok: true }
}

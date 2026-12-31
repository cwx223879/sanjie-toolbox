const http = require('node:http')
const https = require('node:https')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

// 本地数据服务：H5 与开发者工具调试用，接口形状与云函数保持一致。
// 线上小程序走云函数 cloudfunctions/quiz。

const PORT = Number(process.env.PORT || 5178)
const DATA_DIR = path.join(__dirname, 'data')
const QUIZ_FILE = path.join(DATA_DIR, 'quiz.json')
const REPORT_FILE = path.join(DATA_DIR, 'quiz-reports.json')
const ICON_INDEX_FILE = path.join(DATA_DIR, 'icon-index.json')
const DUNGEON_FILE = path.join(DATA_DIR, 'dungeons.json')
const THEATER_FILE = path.join(DATA_DIR, 'theater.json')
const ARTIFACT_FILE = path.join(DATA_DIR, 'artifacts.json')
const CHALLENGE_FILE = path.join(DATA_DIR, 'challenges.json')
const ACTIVITY_FILE = path.join(DATA_DIR, 'activities.json')
const PETS_FILE = path.join(DATA_DIR, 'pets.json')
const ICON_RECOG_SCRIPT = path.join(__dirname, 'py', 'icon_recog.py')
const RECOG_TIMEOUT = 15000
const RECOG_BODY_LIMIT = 12 * 1024 * 1024
const RECOG_MAX_BUFFER = 1024 * 1024

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    return fallback
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
}

// 副本数据每次都读文件，改完 dungeons.json 不重启也能生效
function readDungeons() {
  const payload = readJson(DUNGEON_FILE, null)
  if (!payload || !Array.isArray(payload.dungeons)) return { updatedAt: '', dungeons: [] }
  return { updatedAt: String(payload.updatedAt || ''), dungeons: payload.dungeons }
}

// 如梦奇谭（看戏）数据同样每次读文件，改完 theater.json 不重启也能生效
function readTheaters() {
  const payload = readJson(THEATER_FILE, null)
  if (!payload || !Array.isArray(payload.theaters)) return { updatedAt: '', theaters: [] }
  return { updatedAt: String(payload.updatedAt || ''), theaters: payload.theaters }
}

// 神器攻略数据同样每次读文件，改完 artifacts.json 不重启也能生效
function readArtifacts() {
  const payload = readJson(ARTIFACT_FILE, null)
  if (!payload || !Array.isArray(payload.artifacts)) return { updatedAt: '', commonInfo: {}, artifacts: [] }
  return {
    updatedAt: String(payload.updatedAt || ''),
    commonInfo: payload.commonInfo && typeof payload.commonInfo === 'object' ? payload.commonInfo : {},
    artifacts: payload.artifacts
  }
}

// 天罡星 / 地煞星 / 生死劫 / 化圣 / 杀法技巧数据同样每次读文件，改完 challenges.json 不重启也能生效
function readChallenges() {
  const payload = readJson(CHALLENGE_FILE, null)
  if (!payload || !Array.isArray(payload.groups)) return { updatedAt: '', groups: [] }
  return { updatedAt: String(payload.updatedAt || ''), groups: payload.groups }
}

// 日常 / 周末活动数据同样每次读文件，改完 activities.json 不重启也能生效
function readActivities() {
  const payload = readJson(ACTIVITY_FILE, null)
  if (!payload || !Array.isArray(payload.activities)) {
    return { updatedAt: '', types: [], activities: [] }
  }
  return {
    updatedAt: String(payload.updatedAt || ''),
    types: Array.isArray(payload.types) ? payload.types : [],
    activities: payload.activities
  }
}

// 召唤兽与技能数据同样每次读文件，改完 pets.json 不重启也能生效
function readPets() {
  const payload = readJson(PETS_FILE, null)
  if (!payload || !Array.isArray(payload.pets) || !Array.isArray(payload.skills)) {
    return { updatedAt: '', source: '', pets: [], skills: [] }
  }
  return {
    updatedAt: String(payload.updatedAt || ''),
    source: String(payload.source || ''),
    pets: payload.pets,
    skills: payload.skills
  }
}

const PAGE_SIZE = 50

function countBy(list, pick) {
  const stats = {}
  for (const item of list) {
    const key = pick(item)
    if (!key) continue
    stats[key] = (stats[key] || 0) + 1
  }
  return stats
}

function scoreQuestion(question, keyword) {
  if (question.includes(keyword)) return 1
  const chars = new Set(question.split(''))
  let hit = 0
  for (const ch of keyword) {
    if (chars.has(ch)) hit += 1
  }
  return hit / keyword.length
}

function send(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Content-Length': Buffer.byteLength(body)
  })
  res.end(body)
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体超过 ' + Math.round(limit / 1024 / 1024) + 'MB'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text) return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch (err) {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

// ---- 官网题库在线检索（不落库，进程内缓存 10 分钟） ----
const REMOTE_API = 'https://xyqtbq.webapp.163.com/tiku/search'
const REMOTE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
const REMOTE_REFERER = 'https://xyq.163.com/tools/tk.html'
const REMOTE_TIMEOUT = 5000
const REMOTE_TTL = 10 * 60 * 1000
const REMOTE_CACHE_MAX = 300

// key: 关键词 -> { at, total, list }
const remoteCache = new Map()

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

// 本地开发环境可能需要经由代理出网；线上直连时该变量为空，行为不变
function createProxyAgent() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
  if (!proxy) return null
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent')
    return new HttpsProxyAgent(proxy)
  } catch (err) {
    console.warn('[data-api] 代理组件不可用，改为直连：', err.message)
    return null
  }
}

const REMOTE_AGENT = createProxyAgent()

function fetchRemoteText(keyword) {
  return new Promise((resolve, reject) => {
    const target = `${REMOTE_API}?c=&q=${encodeURIComponent(keyword)}&f=show`
    const req = https.get(
      target,
      {
        ...(REMOTE_AGENT ? { agent: REMOTE_AGENT } : {}),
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

// 图标识别：整图交给 python（掩膜 + 连通域 + dHash），Node 只做转运
function runIconRecog(file) {
  return new Promise((resolve, reject) => {
    execFile(
      process.env.PYTHON_BIN || 'python3',
      [ICON_RECOG_SCRIPT, file],
      { timeout: RECOG_TIMEOUT, maxBuffer: RECOG_MAX_BUFFER, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          let reason = err.killed ? '识别超时（15 秒）' : err.message || '识别进程执行失败'
          try {
            const parsed = JSON.parse(String(stdout || '').trim())
            if (parsed && parsed.error) reason = String(parsed.error)
          } catch (parseErr) {
            // stdout 不是 JSON 时保留原始错误
          }
          reject(new Error(reason))
          return
        }
        try {
          resolve(JSON.parse(String(stdout || '').trim()))
        } catch (parseErr) {
          reject(new Error('识别结果不是合法 JSON'))
        }
      }
    )
  })
}

const routes = {
  'GET /api/quiz': (req, res, url) => {
    const keyword = String(url.searchParams.get('kw') || '').trim()
    const cat = String(url.searchParams.get('cat') || '').trim()
    const sub = String(url.searchParams.get('sub') || '').trim()
    const all = readJson(QUIZ_FILE, [])

    // categories：整库按大类统计
    const categories = countBy(all, (item) => item.category || '其他')

    const catFiltered =
      cat && cat !== '全部' ? all.filter((item) => (item.category || '其他') === cat) : all

    // subs：仅在指定大类的范围内按子类统计
    const subs = cat && cat !== '全部' ? countBy(catFiltered, (item) => item.sub || '未分类') : {}

    const items = sub && sub !== '全部子类' ? catFiltered.filter((item) => (item.sub || '未分类') === sub) : catFiltered

    if (!keyword) {
      send(res, 200, {
        total: items.length,
        list: items.slice(0, PAGE_SIZE),
        categories,
        subs
      })
      return
    }

    const matched = items
      .map((item) => ({ ...item, score: scoreQuestion(item.question, keyword) }))
      .filter((item) => item.score >= 0.6)
      .sort((a, b) => b.score - a.score)

    send(res, 200, {
      total: matched.length,
      list: matched.slice(0, PAGE_SIZE),
      categories,
      subs
    })
  },

  'GET /api/quiz/remote': async (req, res, url) => {    const keyword = String(url.searchParams.get('kw') || '').trim()
    if (!keyword) {
      send(res, 200, { ok: true, total: 0, list: [], cached: false })
      return
    }

    const hit = remoteCacheGet(keyword)
    if (hit) {
      send(res, 200, { ok: true, total: hit.total, list: hit.list, cached: true })
      return
    }

    try {
      const text = await fetchRemoteText(keyword)
      const payload = JSON.parse(stripJsonp(text))
      const list = mapRemoteList(payload)
      remoteCacheSet(keyword, { total: list.length, list })
      send(res, 200, { ok: true, total: list.length, list, cached: false })
    } catch (err) {
      const reason = String((err && err.message) || '官网题库请求失败').slice(0, 80)
      send(res, 200, { ok: false, total: 0, list: [], error: reason })
    }
  },

  'POST /api/quiz/import': async (req, res) => {
    const body = await readBody(req)
    const raw = Array.isArray(body) ? body : body.list
    if (!Array.isArray(raw)) {
      send(res, 400, { ok: false, reason: '需要 question 与 answer 字段' })
      return
    }

    const items = readJson(QUIZ_FILE, [])
    const existing = new Set(items.map((item) => item.question))
    const added = []

    raw.forEach((item, index) => {
      const question = String((item && item.question) || '').trim()
      const answer = String((item && item.answer) || '').trim()
      if (!question || !answer || existing.has(question)) return
      existing.add(question)
      added.push({
        id: String(item.id || `q${Date.now()}${index}`),
        question,
        answer,
        source: String(item.source || '导入题库')
      })
    })

    if (!added.length) {
      send(res, 400, { ok: false, reason: '没有新增题目（可能全部重复）' })
      return
    }

    writeJson(QUIZ_FILE, items.concat(added))
    send(res, 200, { ok: true, count: added.length, total: items.length + added.length })
  },

  'POST /api/quiz/report': async (req, res) => {
    const body = await readBody(req)
    const question = String(body.question || '').trim()
    if (!question) {
      send(res, 400, { ok: false, reason: '缺少题目内容' })
      return
    }

    const reports = readJson(REPORT_FILE, [])
    reports.push({
      question,
      currentAnswer: String(body.currentAnswer || ''),
      suggestion: String(body.suggestion || ''),
      createdAt: new Date().toISOString()
    })
    writeJson(REPORT_FILE, reports)
    send(res, 200, { ok: true })
  },

  // 图标匹配：前端算好 dHash 传上来，这里只做汉明距离排序（零依赖、无图片解码）
  'POST /api/icon/match': async (req, res) => {
    const body = await readBody(req)
    const hash = String(body.hash || '').trim().toLowerCase()
    const limit = Math.min(Number(body.limit) || 3, 10)
    if (!/^[0-9a-f]{16}$/.test(hash)) {
      send(res, 400, { ok: false, reason: 'hash 需要 16 位十六进制' })
      return
    }

    const index = readJson(ICON_INDEX_FILE, [])
    const dist = (a, b) => {
      let d = 0
      for (let i = 0; i < 16; i += 1) {
        let x = parseInt(a[i], 16) ^ parseInt(b[i], 16)
        while (x) {
          d += x & 1
          x >>= 1
        }
      }
      return d
    }

    const list = index
      .map((item) => ({ name: item.name, group: item.group, file: item.file, distance: dist(hash, item.hash) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit)

    send(res, 200, { ok: true, total: index.length, list })
  },

  // 整图识别：前端只传截图 base64，图标定位与匹配全在服务端完成
  'POST /api/icon/recognize': async (req, res) => {
    const body = await readBody(req, RECOG_BODY_LIMIT)
    const raw = typeof body.image === 'string' ? body.image.trim() : ''
    if (!raw) {
      send(res, 200, { ok: false, error: '缺少 image（base64）' })
      return
    }

    const base64 = raw.replace(/^data:image\/[^;]+;base64,/, '')
    const fileBuffer = Buffer.from(base64, 'base64')
    if (!fileBuffer.length) {
      send(res, 200, { ok: false, error: 'base64 解码失败' })
      return
    }

    const tmpFile = path.join(
      os.tmpdir(),
      `icon-recog-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.png`
    )
    try {
      fs.writeFileSync(tmpFile, fileBuffer)
      const result = await runIconRecog(tmpFile)
      send(res, 200, { ok: true, ...result })
    } catch (err) {
      send(res, 200, { ok: false, error: String((err && err.message) || '识别失败').slice(0, 120) })
    } finally {
      try {
        fs.unlinkSync(tmpFile)
      } catch (unlinkErr) {
        // 临时文件可能已被清理，忽略
      }
    }
  },

  'GET /api/icon/list': (req, res) => {
    const index = readJson(ICON_INDEX_FILE, [])
    send(res, 200, { ok: true, total: index.length, list: index })
  },

  // 副本列表只给概要字段，详情走 /api/dungeons/:id，避免列表体积过大
  'GET /api/dungeons': (req, res) => {
    const { updatedAt, dungeons } = readDungeons()
    send(res, 200, {
      ok: true,
      updatedAt,
      list: dungeons.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type || '',
        series: item.series || '',
        level: item.level,
        players: item.players,
        entry: item.entry,
        duration: item.duration
      }))
    })
  },

  // 如梦奇谭（看戏）列表同样只给概要字段，详情走 /api/theaters/:id
  'GET /api/theaters': (req, res) => {
    const { updatedAt, theaters } = readTheaters()
    send(res, 200, {
      ok: true,
      updatedAt,
      list: theaters.map((item) => ({
        id: item.id,
        name: item.name,
        level: item.level,
        players: item.players,
        entry: item.entry,
        duration: item.duration
      }))
    })
  },

  // 神器任务列表只给概要字段，详情（含流程、掉落、来源）走 /api/artifacts/:id
  'GET /api/artifacts': (req, res) => {
    const { updatedAt, commonInfo, artifacts } = readArtifacts()
    send(res, 200, {
      ok: true,
      updatedAt,
      commonInfo,
      list: artifacts.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type || '',
        level: item.level,
        players: item.players,
        entry: item.entry,
        duration: item.duration
      }))
    })
  },

  // 天罡星 / 地煞星 / 生死劫 / 化圣 / 杀法技巧：列表按分组给概要，详情走 /api/challenges/:id
  'GET /api/challenges': (req, res) => {
    const { updatedAt, groups } = readChallenges()
    send(res, 200, {
      ok: true,
      updatedAt,
      groups: groups.map((group) => ({
        key: group.key,
        name: group.name,
        intro: group.intro || '',
        count: Array.isArray(group.items) ? group.items.length : 0,
        items: (Array.isArray(group.items) ? group.items : []).map((item) => ({
          id: item.id,
          name: item.name,
          level: item.level || '',
          players: item.players || '',
          entry: item.entry || '',
          duration: item.duration || ''
        }))
      }))
    })
  },

  // 日常 / 周末活动：列表只给概要，详情走 /api/activities/:id
  'GET /api/activities': (req, res) => {
    const { updatedAt, types, activities } = readActivities()
    send(res, 200, {
      ok: true,
      updatedAt,
      types,
      list: activities.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type || '',
        level: item.level,
        players: item.players,
        entry: item.entry,
        duration: item.duration
      }))
    })
  },

  // 召唤兽与技能：一次性返回全量，娱乐模块的模拟打书 / 模拟合宠共用
  'GET /api/pets': (req, res) => {
    const { updatedAt, source, pets, skills } = readPets()
    send(res, 200, { ok: true, updatedAt, source, pets, skills })
  },

  // 中文关键词放进 URL 时若未编码，Node 的 HTTP 解析会直接返回 400。
  // 这两个 POST 入口改用 JSON body 传参，彻底绕开编码问题。
  'POST /api/quiz': async (req, res) => {
    const body = await readBody(req)
    const params = new URLSearchParams({
      kw: String(body.kw || ''),
      cat: String(body.cat || ''),
      sub: String(body.sub || '')
    })
    await routes['GET /api/quiz'](req, res, { searchParams: params })
  },

  'POST /api/quiz/remote': async (req, res) => {
    const body = await readBody(req)
    const params = new URLSearchParams({ kw: String(body.kw || '') })
    await routes['GET /api/quiz/remote'](req, res, { searchParams: params })
  }
}

const DUNGEON_DETAIL_PREFIX = '/api/dungeons/'
const THEATER_DETAIL_PREFIX = '/api/theaters/'
const ARTIFACT_DETAIL_PREFIX = '/api/artifacts/'
const CHALLENGE_DETAIL_PREFIX = '/api/challenges/'
const ACTIVITY_DETAIL_PREFIX = '/api/activities/'

function sendDungeonDetail(res, id) {
  const { dungeons } = readDungeons()
  const hit = dungeons.find((item) => item.id === id)
  if (!hit) {
    send(res, 200, { ok: false, error: 'not found' })
    return
  }
  send(res, 200, { ok: true, data: hit })
}

function sendTheaterDetail(res, id) {
  const { theaters } = readTheaters()
  const hit = theaters.find((item) => item.id === id)
  if (!hit) {
    send(res, 200, { ok: false, error: 'not found' })
    return
  }
  send(res, 200, { ok: true, data: hit })
}

function sendArtifactDetail(res, id) {
  const { artifacts } = readArtifacts()
  const hit = artifacts.find((item) => item.id === id)
  if (!hit) {
    send(res, 200, { ok: false, error: 'not found' })
    return
  }
  send(res, 200, { ok: true, data: hit })
}

function sendChallengeDetail(res, id) {
  const { groups } = readChallenges()
  for (const group of groups) {
    const items = Array.isArray(group.items) ? group.items : []
    const hit = items.find((item) => item.id === id)
    if (!hit) continue
    send(res, 200, { ok: true, data: { ...hit, group: group.key, groupName: group.name } })
    return
  }
  send(res, 200, { ok: false, error: 'not found' })
}

function sendActivityDetail(res, id) {
  const { activities } = readActivities()
  const hit = activities.find((item) => item.id === id)
  if (!hit) {
    send(res, 200, { ok: false, error: 'not found' })
    return
  }
  send(res, 200, { ok: true, data: hit })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)

  if (req.method === 'OPTIONS') {
    send(res, 204, {})
    return
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    send(res, 200, { ok: true, port: PORT })
    return
  }

  // /api/dungeons/<id> 是动态路径，走不了下面的固定路由表
  if (req.method === 'GET' && url.pathname.startsWith(DUNGEON_DETAIL_PREFIX)) {
    const raw = url.pathname.slice(DUNGEON_DETAIL_PREFIX.length)
    let id = raw
    try {
      id = decodeURIComponent(raw)
    } catch (err) {
      // id 编码异常时按原文匹配
    }
    sendDungeonDetail(res, id)
    return
  }

  if (req.method === 'GET' && url.pathname.startsWith(THEATER_DETAIL_PREFIX)) {
    const raw = url.pathname.slice(THEATER_DETAIL_PREFIX.length)
    let id = raw
    try {
      id = decodeURIComponent(raw)
    } catch (err) {
      // id 编码异常时按原文匹配
    }
    sendTheaterDetail(res, id)
    return
  }

  if (req.method === 'GET' && url.pathname.startsWith(ARTIFACT_DETAIL_PREFIX)) {
    const raw = url.pathname.slice(ARTIFACT_DETAIL_PREFIX.length)
    let id = raw
    try {
      id = decodeURIComponent(raw)
    } catch (err) {
      // id 编码异常时按原文匹配
    }
    sendArtifactDetail(res, id)
    return
  }

  if (req.method === 'GET' && url.pathname.startsWith(CHALLENGE_DETAIL_PREFIX)) {
    const raw = url.pathname.slice(CHALLENGE_DETAIL_PREFIX.length)
    let id = raw
    try {
      id = decodeURIComponent(raw)
    } catch (err) {
      // id 编码异常时按原文匹配
    }
    sendChallengeDetail(res, id)
    return
  }

  if (req.method === 'GET' && url.pathname.startsWith(ACTIVITY_DETAIL_PREFIX)) {
    const raw = url.pathname.slice(ACTIVITY_DETAIL_PREFIX.length)
    let id = raw
    try {
      id = decodeURIComponent(raw)
    } catch (err) {
      // id 编码异常时按原文匹配
    }
    sendActivityDetail(res, id)
    return
  }

  const handler = routes[`${req.method} ${url.pathname}`]
  if (!handler) {
    send(res, 404, { ok: false, reason: 'not found' })
    return
  }

  try {
    await handler(req, res, url)
  } catch (err) {
    send(res, 400, { ok: false, reason: err.message })
  }
})

server.listen(PORT, () => {
  console.log(`[data-api] listening on http://127.0.0.1:${PORT}`)
})

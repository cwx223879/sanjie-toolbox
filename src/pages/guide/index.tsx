import { useEffect, useRef, useState } from 'react'
import Taro from '@tarojs/taro'
import { Input, Text, View } from '@tarojs/components'
import {
  getActivities,
  getActivity,
  getArtifact,
  getArtifacts,
  getChallenge,
  getChallenges,
  getDungeon,
  getDungeons,
  getTheater,
  getTheaters
} from '../../services/api'
import type {
  ActivitySummary,
  ArtifactCommonInfo,
  ArtifactSummary,
  ArtifactType,
  ChallengeGroupSummary,
  ChallengeItemSummary,
  DungeonSummary,
  DungeonType,
  QaItem,
  TheaterSummary
} from '../../services/api'
import './index.scss'

type LoadState = 'idle' | 'loading' | 'done' | 'error'
type EntryKey = 'dungeon' | 'theater' | 'artifact' | 'challenge' | 'activity' | 'adventure' | 'casual'
/** 主页面 / 分类页 / 条目列表页，详情页由 selectedId 决定 */
type PageView = 'home' | 'types' | 'list'
/** 详情是从搜索结果还是从列表进入，决定「返回上一页」回到哪里 */
type DetailFrom = 'search' | 'list'

const FAIL_TEXT = '攻略加载失败，请稍后重试'
const EMPTY_SEARCH_TEXT = '没找到相关内容，换个关键词试试'
const SEARCH_DEBOUNCE = 250
const COMMON_KEY = 'artifact-common'
const CHALLENGE_INTRO_KEY = 'challenge-intro'

// 地煞星攻略暂不对外展示：数据保留，入口与搜索都过滤掉
const HIDDEN_CHALLENGE_KEYS = ['disha']

const EMPTY_COMMON_INFO: ArtifactCommonInfo = { refresh: '', entry: '', note: '', urgentRule: '' }

// 入口元信息：grouped 表示点进去先看分类，否则直接进条目列表
const ENTRY_META: Record<EntryKey, { title: string; grouped: boolean }> = {
  dungeon: { title: '副本攻略', grouped: true },
  theater: { title: '如梦奇谭（看戏）', grouped: false },
  artifact: { title: '神器攻略', grouped: true },
  challenge: { title: '挑战玩法', grouped: true },
  activity: { title: '日常活动', grouped: true },
  adventure: { title: '奇遇任务', grouped: false },
  casual: { title: '休闲玩法', grouped: false }
}

// 日常活动按周末 / 日常两类分组
const ACTIVITY_GROUPS: { type: string; label: string }[] = [
  { type: '周末活动', label: '周末活动' },
  { type: '日常活动', label: '日常活动' }
]

// 奇遇任务 / 休闲玩法没有二级分类，入口直接对应一个活动类型
const ACTIVITY_TYPE_BY_ENTRY: Partial<Record<EntryKey, string>> = {
  adventure: '奇遇任务',
  casual: '休闲玩法'
}

// 副本按难度分组的固定顺序
const DUNGEON_GROUPS: { type: DungeonType; label: string }[] = [
  { type: '普通', label: '普通副本' },
  { type: '侠士', label: '侠士副本' },
  { type: '英雄', label: '英雄副本' },
  { type: '特殊', label: '特殊副本' }
]

// 神器任务按类型分组的固定顺序
const ARTIFACT_GROUPS: { type: ArtifactType; label: string }[] = [
  { type: '起', label: '起' },
  { type: '转', label: '转' },
  { type: '合', label: '合' }
]

// 详情面板只关心这些字段，副本 / 如梦奇谭 / 神器 / 挑战共用一套渲染
interface DetailView {
  name: string
  /** 神器 / 挑战详情顶部的类型标签，其他来源为空串 */
  typeLabel: string
  level: string
  players: string
  entry: string
  duration: string
  note: string
  steps: string[]
  /** 战斗技巧，按战斗逐条列出 */
  battle: string[]
  /** 紧急任务，空串表示该条没有 */
  urgent: string
  /** 答题答案，按数据顺序展示 */
  qa: QaItem[]
  drops: string[]
  tips: string[]
  source: string[]
}

interface SearchHit {
  key: string
  kind: EntryKey
  id: string
  name: string
  label: string
}

// 搜索比对前统一去掉空格（含全角空格）并转小写
function normalizeKeyword(value: string): string {
  return value.replace(/[\s\u3000]/g, '').toLowerCase()
}

export default function GuidePage() {
  const [updatedAt, setUpdatedAt] = useState('')

  // 三个列表各自独立的加载态与数据
  const [dungeonState, setDungeonState] = useState<LoadState>('idle')
  const [dungeons, setDungeons] = useState<DungeonSummary[]>([])
  const [theaterState, setTheaterState] = useState<LoadState>('idle')
  const [theaters, setTheaters] = useState<TheaterSummary[]>([])
  const [artifactState, setArtifactState] = useState<LoadState>('idle')
  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([])
  const [commonInfo, setCommonInfo] = useState<ArtifactCommonInfo>(EMPTY_COMMON_INFO)
  const [challengeState, setChallengeState] = useState<LoadState>('idle')
  const [challengeGroups, setChallengeGroups] = useState<ChallengeGroupSummary[]>([])
  const [activityState, setActivityState] = useState<LoadState>('idle')
  const [activities, setActivities] = useState<ActivitySummary[]>([])

  // 页面层级：主页面 → 分类页 → 条目列表页；详情由 selectedId 叠加在列表页之上
  const [view, setView] = useState<PageView>('home')
  const [activeEntry, setActiveEntry] = useState<EntryKey>('dungeon')
  // 当前分类 / 分组的 key：'' 表示还没选分类
  const [activeGroup, setActiveGroup] = useState('')
  const [detailFrom, setDetailFrom] = useState<DetailFrom>('list')

  // 折叠状态：key 形如 artifact-common，默认折叠，各块互不影响
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})

  // 搜索：keyword 是输入框原文，query 是防抖后真正用于匹配的关键词
  const [keyword, setKeyword] = useState('')
  const [query, setQuery] = useState('')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 选中的条目为空展示列表，非空展示详情
  const [selectedId, setSelectedId] = useState('')
  const [detailKind, setDetailKind] = useState<EntryKey>('dungeon')
  const [detailState, setDetailState] = useState<LoadState>('idle')
  const [detail, setDetail] = useState<DetailView | null>(null)

  // 地煞星暂时隐藏，列表、简介与搜索都按这个过滤后的集合走
  const visibleChallengeGroups = challengeGroups.filter(
    (group) => !HIDDEN_CHALLENGE_KEYS.includes(group.key)
  )

  const loadDungeons = () => {
    setDungeonState('loading')
    getDungeons().then((res) => {
      if (!res.ok) {
        setDungeonState('error')
        return
      }
      setDungeons(res.list)
      setUpdatedAt(res.updatedAt)
      setDungeonState('done')
    })
  }

  const loadTheaters = () => {
    setTheaterState('loading')
    getTheaters().then((res) => {
      if (!res.ok) {
        setTheaterState('error')
        return
      }
      setTheaters(res.list)
      setUpdatedAt(res.updatedAt)
      setTheaterState('done')
    })
  }

  const loadArtifacts = () => {
    setArtifactState('loading')
    getArtifacts().then((res) => {
      if (!res.ok) {
        setArtifactState('error')
        return
      }
      setArtifacts(res.list)
      setCommonInfo(res.commonInfo)
      setUpdatedAt(res.updatedAt)
      setArtifactState('done')
    })
  }

  // 挑战玩法一次取回全部分组，进入时请求
  const loadChallenges = () => {
    setChallengeState('loading')
    getChallenges().then((res) => {
      if (!res.ok) {
        setChallengeState('error')
        return
      }
      setChallengeGroups(res.groups)
      setUpdatedAt(res.updatedAt)
      setChallengeState('done')
    })
  }

  // 日常 / 周末活动一次取回全部条目
  const loadActivities = () => {
    setActivityState('loading')
    getActivities().then((res) => {
      if (!res.ok) {
        setActivityState('error')
        return
      }
      setActivities(res.list)
      setUpdatedAt(res.updatedAt)
      setActivityState('done')
    })
  }

  // 搜索需要的列表都按需加载，命中过的数据源（done）不再重复请求
  const loadForSearch = () => {
    if (dungeonState === 'idle') loadDungeons()
    if (theaterState === 'idle') loadTheaters()
    if (artifactState === 'idle') loadArtifacts()
    if (challengeState === 'idle') loadChallenges()
    if (activityState === 'idle') loadActivities()
  }

  const retrySearch = () => {
    if (dungeonState !== 'done' && dungeonState !== 'loading') loadDungeons()
    if (theaterState !== 'done' && theaterState !== 'loading') loadTheaters()
    if (artifactState !== 'done' && artifactState !== 'loading') loadArtifacts()
    if (challengeState !== 'done' && challengeState !== 'loading') loadChallenges()
    if (activityState !== 'done' && activityState !== 'loading') loadActivities()
  }

  useEffect(() => {
    if (!normalizeKeyword(query)) return
    loadForSearch()
    // 只在关键词变化时触发，加载态自身变化不重复进入
  }, [query])

  // 切页面或进出详情时回到顶部，避免带着上一页的滚动位置
  useEffect(() => {
    void Taro.pageScrollTo({ scrollTop: 0, duration: 0 }).catch(() => undefined)
  }, [view, selectedId])

  const changeKeyword = (value: string) => {
    // 在详情页直接输入关键词时退出详情，立刻看搜索结果
    if (normalizeKeyword(value) && selectedId) {
      setSelectedId('')
      setDetail(null)
      setDetailState('idle')
    }
    setKeyword(value)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    // 清空时立刻生效，不必等防抖
    if (!normalizeKeyword(value)) {
      debounceRef.current = null
      setQuery(value)
      return
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null
      setQuery(value)
    }, SEARCH_DEBOUNCE)
  }

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  // 点击入口：有分类的进分类页，没有分类（如梦奇谭）直接进条目列表
  const openEntry = (key: EntryKey) => {
    setActiveEntry(key)
    setActiveGroup('')
    setView(ENTRY_META[key].grouped ? 'types' : 'list')
    if (key === 'dungeon' && dungeonState === 'idle') loadDungeons()
    if (key === 'theater' && theaterState === 'idle') loadTheaters()
    if (key === 'artifact' && artifactState === 'idle') loadArtifacts()
    if (key === 'challenge' && challengeState === 'idle') loadChallenges()
    if (key === 'activity' && activityState === 'idle') loadActivities()
    if ((key === 'adventure' || key === 'casual') && activityState === 'idle') loadActivities()
  }

  const openGroup = (key: string) => {
    setActiveGroup(key)
    setView('list')
  }

  // 返回主页面：清空搜索、分类与详情，回到四张入口卡片
  const goHome = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = null
    setView('home')
    setActiveEntry('dungeon')
    setActiveGroup('')
    setSelectedId('')
    setDetailKind('dungeon')
    setDetailFrom('list')
    setDetail(null)
    setDetailState('idle')
    setKeyword('')
    setQuery('')
    setOpenGroups({})
  }

  // 返回上一页：详情 → 列表（或搜索结果），列表 → 分类页 / 主页面
  const goBack = () => {
    if (selectedId) {
      const fromSearch = detailFrom === 'search' && !!normalizeKeyword(query)
      setSelectedId('')
      setDetail(null)
      setDetailState('idle')
      // 从列表进的详情一律回列表（如梦奇谭没有分类，也回它的列表）
      if (!fromSearch) setView('list')
      return
    }
    if (view === 'list') {
      setView(activeGroup ? 'types' : 'home')
      return
    }
    goHome()
  }

  const startDetail = (kind: EntryKey, id: string, from: DetailFrom) => {
    setDetailFrom(from)
    setSelectedId(id)
    setDetailKind(kind)
    setDetail(null)
    setDetailState('loading')
  }

  const openDungeon = (id: string, from: DetailFrom = 'list') => {
    startDetail('dungeon', id, from)
    getDungeon(id).then((res) => {
      if (!res.ok || !res.data) {
        setDetailState('error')
        return
      }
      setDetail({ ...res.data, typeLabel: '' })
      setDetailState('done')
    })
  }

  const openTheater = (id: string, from: DetailFrom = 'list') => {
    startDetail('theater', id, from)
    getTheater(id).then((res) => {
      if (!res.ok || !res.data) {
        setDetailState('error')
        return
      }
      setDetail({ ...res.data, typeLabel: '' })
      setDetailState('done')
    })
  }

  const openArtifact = (id: string, from: DetailFrom = 'list') => {
    startDetail('artifact', id, from)
    getArtifact(id).then((res) => {
      if (!res.ok || !res.data) {
        setDetailState('error')
        return
      }
      setDetail({ ...res.data, typeLabel: `神器·${res.data.type}` })
      setDetailState('done')
    })
  }

  const openChallenge = (id: string, from: DetailFrom = 'list') => {
    startDetail('challenge', id, from)
    getChallenge(id).then((res) => {
      if (!res.ok || !res.data) {
        setDetailState('error')
        return
      }
      // 挑战玩法没有产出字段，drops 统一留空
      setDetail({ ...res.data, typeLabel: `挑战·${res.data.groupName}`, drops: [] })
      setDetailState('done')
    })
  }

  const openActivity = (id: string, from: DetailFrom = 'list') => {
    startDetail('activity', id, from)
    getActivity(id).then((res) => {
      if (!res.ok || !res.data) {
        setDetailState('error')
        return
      }
      setDetail({ ...res.data, typeLabel: `活动·${res.data.type}` })
      setDetailState('done')
    })
  }

  const openSearchHit = (hit: SearchHit) => {
    if (hit.kind === 'theater') {
      openTheater(hit.id, 'search')
      return
    }
    if (hit.kind === 'artifact') {
      openArtifact(hit.id, 'search')
      return
    }
    if (hit.kind === 'challenge') {
      openChallenge(hit.id, 'search')
      return
    }
    if (hit.kind === 'activity') {
      openActivity(hit.id, 'search')
      return
    }
    openDungeon(hit.id, 'search')
  }

  const retryDetail = () => {
    if (detailKind === 'theater') {
      openTheater(selectedId, detailFrom)
      return
    }
    if (detailKind === 'artifact') {
      openArtifact(selectedId, detailFrom)
      return
    }
    if (detailKind === 'challenge') {
      openChallenge(selectedId, detailFrom)
      return
    }
    if (detailKind === 'activity') {
      openActivity(selectedId, detailFrom)
      return
    }
    openDungeon(selectedId, detailFrom)
  }

  const renderHint = (state: LoadState, retry: () => void) => {
    if (state === 'error') {
      return (
        <View className='dungeon-hint'>
          <Text className='dungeon-hint__text'>{FAIL_TEXT}</Text>
          <View className='dungeon-retry' onClick={retry}>
            <Text className='dungeon-retry__text'>重试</Text>
          </View>
        </View>
      )
    }
    return (
      <View className='dungeon-hint'>
        <Text className='dungeon-hint__text'>加载中…</Text>
      </View>
    )
  }

  // 各来源共用的条目行
  const renderRow = (
    key: string,
    name: string,
    level: string,
    players: string,
    onOpen: () => void
  ) => {
    const sub = [level, players].filter((item) => item).join(' · ')
    return (
      <View className='dungeon-row' key={key} onClick={onOpen}>
        <View className='row__main'>
          <Text className='row__title'>{name}</Text>
          {sub ? <View className='row__sub'>{sub}</View> : null}
        </View>
        <Text className='dungeon-row__action'>详情</Text>
      </View>
    )
  }

  // 类型行：一行一个难度 / 类型，名称 + 数量，点击进入该类型下的条目列表页
  const renderTypeRow = (label: string, count: number, onOpen: () => void) => (
    <View className='dungeon-type' key={label} onClick={onOpen}>
      <View className='dungeon-type__main'>
        <Text className='dungeon-type__title'>{label}</Text>
        <Text className='dungeon-type__count'>{` · ${count}`}</Text>
      </View>
      <Text className='dungeon-type__action'>查看</Text>
    </View>
  )

  // 子页面面包屑：可点上跳，返回按钮统一放在页头标题后
  const renderNav = (trail: { label: string; onClick?: () => void }[]) => (
    <View className='guide-nav'>
      <View className='guide-nav__trail'>
        {trail.map((item, index) => (
          <View
            className={`guide-nav__crumb${item.onClick ? ' guide-nav__crumb--link' : ''}`}
            key={item.label}
            onClick={item.onClick}
          >
            {index > 0 ? <Text className='guide-nav__sep'>/</Text> : null}
            <Text className='guide-nav__text'>{item.label}</Text>
          </View>
        ))}
      </View>
    </View>
  )

  // 分组标题行：可点击折叠，标题 + 数量 + 展开/收起指示
  const renderGroupHeader = (groupKey: string, label: string, count: number) => {
    const open = !!openGroups[groupKey]
    return (
      <View className='dungeon-group__hd' onClick={() => toggleGroup(groupKey)}>
        <View className='dungeon-group__main'>
          <Text className='dungeon-group__title'>{label}</Text>
          <Text className='dungeon-group__count'>{` · ${count}`}</Text>
        </View>
        <Text className='dungeon-group__indicator'>{open ? '收起' : '展开'}</Text>
      </View>
    )
  }

  // 神器通用规则：分类页顶部的折叠块，空值整行跳过
  const renderArtifactCommon = () => {
    const rows = [
      { label: '刷新', value: commonInfo.refresh },
      { label: '领取入口', value: commonInfo.entry },
      { label: '奖励与注意', value: commonInfo.note },
      { label: '紧急任务', value: commonInfo.urgentRule }
    ].filter((row) => row.value)
    if (!rows.length) return null
    const open = !!openGroups[COMMON_KEY]
    return (
      <View className='artifact-common'>
        {renderGroupHeader(COMMON_KEY, '通用规则', rows.length)}
        {open ? (
          <View className='artifact-common__body'>
            {rows.map((row) => (
              <View className='artifact-common__row' key={row.label}>
                <Text className='artifact-common__label'>{row.label}</Text>
                <Text className='artifact-common__text'>{row.value}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    )
  }

  // 挑战玩法通用规则：分类页顶部的折叠块，按组展示 intro，空 intro 跳过
  const renderChallengeIntro = () => {
    const rows = visibleChallengeGroups.filter((group) => group.intro)
    if (!rows.length) return null
    const open = !!openGroups[CHALLENGE_INTRO_KEY]
    return (
      <View className='challenge-intro'>
        {renderGroupHeader(CHALLENGE_INTRO_KEY, '通用规则', rows.length)}
        {open ? (
          <View className='challenge-intro__body'>
            {rows.map((row) => (
              <View className='challenge-intro__row' key={row.key}>
                <Text className='challenge-intro__label'>{row.name}</Text>
                <Text className='challenge-intro__text'>{row.intro}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    )
  }

  // 分类页：副本按难度、神器按起转合、挑战按玩法分组
  const renderTypes = () => {
    const meta = ENTRY_META[activeEntry]

    if (activeEntry === 'dungeon') {
      if (dungeonState !== 'done') {
        return (
          <View>
            {renderNav([{ label: meta.title }])}
            {renderHint(dungeonState, loadDungeons)}
          </View>
        )
      }
      return (
        <View>
          {renderNav([{ label: meta.title }])}
          <View className='card dungeon-list'>
            {DUNGEON_GROUPS.map((group) => {
              const count = dungeons.filter((item) => item.type === group.type).length
              if (!count) return null
              return renderTypeRow(group.label, count, () => openGroup(group.type))
            })}
          </View>
        </View>
      )
    }

    if (activeEntry === 'artifact') {
      if (artifactState !== 'done') {
        return (
          <View>
            {renderNav([{ label: meta.title }])}
            {renderHint(artifactState, loadArtifacts)}
          </View>
        )
      }
      return (
        <View>
          {renderNav([{ label: meta.title }])}
          <View className='card dungeon-list artifact-list'>
            {renderArtifactCommon()}
            {ARTIFACT_GROUPS.map((group) => {
              const count = artifacts.filter((item) => item.type === group.type).length
              if (!count) return null
              return renderTypeRow(group.label, count, () => openGroup(group.type))
            })}
          </View>
        </View>
      )
    }

    if (activeEntry === 'activity') {
      if (activityState !== 'done') {
        return (
          <View>
            {renderNav([{ label: meta.title }])}
            {renderHint(activityState, loadActivities)}
          </View>
        )
      }
      return (
        <View>
          {renderNav([{ label: meta.title }])}
          <View className='card dungeon-list'>
            {ACTIVITY_GROUPS.map((group) => {
              const count = activities.filter((item) => item.type === group.type).length
              if (!count) return null
              return renderTypeRow(group.label, count, () => openGroup(group.type))
            })}
          </View>
        </View>
      )
    }

    if (challengeState !== 'done') {
      return (
        <View>
          {renderNav([{ label: meta.title }])}
          {renderHint(challengeState, loadChallenges)}
        </View>
      )
    }
    return (
      <View>
        {renderNav([{ label: meta.title }])}
        <View className='card dungeon-list'>
          {renderChallengeIntro()}
          {visibleChallengeGroups.map((group) =>
            renderTypeRow(group.name, group.count, () => openGroup(group.key))
          )}
        </View>
      </View>
    )
  }

  // 当前分类 / 分组的显示名
  const currentGroupLabel = (): string => {
    if (activeEntry === 'dungeon') {
      const hit = DUNGEON_GROUPS.find((group) => group.type === activeGroup)
      return hit ? hit.label : ''
    }
    if (activeEntry === 'artifact') return activeGroup
    if (activeEntry === 'activity') {
      const hit = ACTIVITY_GROUPS.find((group) => group.type === activeGroup)
      return hit ? hit.label : ''
    }
    if (activeEntry === 'challenge') {
      const hit = visibleChallengeGroups.find((group) => group.key === activeGroup)
      return hit ? hit.name : ''
    }
    return ''
  }

  // 条目列表页
  const renderList = () => {
    const meta = ENTRY_META[activeEntry]
    const groupLabel = currentGroupLabel()
    const trail = groupLabel
      ? [{ label: meta.title, onClick: () => setView('types') }, { label: groupLabel }]
      : [{ label: meta.title }]

    if (activeEntry === 'theater') {
      if (theaterState !== 'done') {
        return (
          <View>
            {renderNav(trail)}
            {renderHint(theaterState, loadTheaters)}
          </View>
        )
      }
      if (!theaters.length) {
        return (
          <View>
            {renderNav(trail)}
            <View className='dungeon-hint'>
              <Text className='dungeon-hint__text'>暂无如梦奇谭数据</Text>
            </View>
          </View>
        )
      }
      return (
        <View>
          {renderNav(trail)}
          <View className='card dungeon-list'>
            {theaters.map((item) =>
              renderRow(item.id, item.name, item.level, item.players, () => openTheater(item.id))
            )}
          </View>
        </View>
      )
    }

    if (activeEntry === 'dungeon') {
      if (dungeonState !== 'done') {
        return (
          <View>
            {renderNav(trail)}
            {renderHint(dungeonState, loadDungeons)}
          </View>
        )
      }
      const items = dungeons.filter((item) => item.type === activeGroup)
      return (
        <View>
          {renderNav(trail)}
          <View className='card dungeon-list'>
            {items.map((item) =>
              renderRow(item.id, item.name, item.level, item.players, () => openDungeon(item.id))
            )}
          </View>
        </View>
      )
    }

    if (activeEntry === 'artifact') {
      if (artifactState !== 'done') {
        return (
          <View>
            {renderNav(trail)}
            {renderHint(artifactState, loadArtifacts)}
          </View>
        )
      }
      const items = artifacts.filter((item) => item.type === activeGroup)
      return (
        <View>
          {renderNav(trail)}
          <View className='card dungeon-list'>
            {items.map((item) =>
              renderRow(item.id, item.name, item.level, item.players, () => openArtifact(item.id))
            )}
          </View>
        </View>
      )
    }

    if (activeEntry === 'activity' || activeEntry === 'adventure' || activeEntry === 'casual') {
      if (activityState !== 'done') {
        return (
          <View>
            {renderNav(trail)}
            {renderHint(activityState, loadActivities)}
          </View>
        )
      }
      const type = ACTIVITY_TYPE_BY_ENTRY[activeEntry] || activeGroup
      const items = activities.filter((item) => item.type === type)
      return (
        <View>
          {renderNav(trail)}
          <View className='card dungeon-list'>
            {items.map((item) =>
              renderRow(item.id, item.name, item.level, item.players, () => openActivity(item.id))
            )}
          </View>
        </View>
      )
    }

    if (challengeState !== 'done') {
      return (
        <View>
          {renderNav(trail)}
          {renderHint(challengeState, loadChallenges)}
        </View>
      )
    }
    const group = visibleChallengeGroups.find((item) => item.key === activeGroup)
    const items: ChallengeItemSummary[] = group ? group.items : []
    return (
      <View>
        {renderNav(trail)}
        <View className='card dungeon-list'>
          {items.map((item) =>
            renderRow(item.id, item.name, item.level, item.players, () => openChallenge(item.id))
          )}
        </View>
      </View>
    )
  }

  // 搜索：各来源按名称模糊匹配，命中后拼成一个列表
  const renderSearchResults = (kw: string) => {
    const hits: SearchHit[] = []
    for (const item of dungeons) {
      if (normalizeKeyword(item.name).includes(kw)) {
        hits.push({ key: `d-${item.id}`, kind: 'dungeon', id: item.id, name: item.name, label: `副本·${item.type}` })
      }
    }
    for (const item of theaters) {
      if (normalizeKeyword(item.name).includes(kw)) {
        hits.push({ key: `t-${item.id}`, kind: 'theater', id: item.id, name: item.name, label: '看戏' })
      }
    }
    for (const item of artifacts) {
      if (normalizeKeyword(item.name).includes(kw)) {
        hits.push({ key: `a-${item.id}`, kind: 'artifact', id: item.id, name: item.name, label: `神器·${item.type}` })
      }
    }
    for (const group of visibleChallengeGroups) {
      for (const item of group.items) {
        if (normalizeKeyword(item.name).includes(kw)) {
          hits.push({
            key: `c-${item.id}`,
            kind: 'challenge',
            id: item.id,
            name: item.name,
            label: `挑战·${group.name}`
          })
        }
      }
    }

    for (const item of activities) {
      if (normalizeKeyword(item.name).includes(kw)) {
        hits.push({
          key: `ac-${item.id}`,
          kind: 'activity',
          id: item.id,
          name: item.name,
          label: `活动·${item.type}`
        })
      }
    }

    if (hits.length) {
      return (
        <View>
          {renderNav([{ label: '搜索结果' }])}
          <View className='card guide-search'>
            <View className='guide-search__hd'>
              <Text className='guide-search__title'>搜索结果</Text>
              <Text className='guide-search__count'>{`${hits.length} 条`}</Text>
            </View>
            {hits.map((hit) => (
              <View className='dungeon-row' key={hit.key} onClick={() => openSearchHit(hit)}>
                <View className='row__main'>
                  <Text className='row__title'>{hit.name}</Text>
                </View>
                <Text className='guide-search__label'>{hit.label}</Text>
              </View>
            ))}
          </View>
        </View>
      )
    }

    const failed =
      dungeonState === 'error' ||
      theaterState === 'error' ||
      artifactState === 'error' ||
      challengeState === 'error' ||
      activityState === 'error'
    if (failed) return renderHint('error', retrySearch)
    const pending =
      dungeonState !== 'done' ||
      theaterState !== 'done' ||
      artifactState !== 'done' ||
      challengeState !== 'done' ||
      activityState !== 'done'
    if (pending) {
      return (
        <View className='dungeon-hint'>
          <Text className='dungeon-hint__text'>搜索中…</Text>
        </View>
      )
    }
    return (
      <View className='dungeon-hint'>
        <Text className='dungeon-hint__text'>{EMPTY_SEARCH_TEXT}</Text>
      </View>
    )
  }

  const renderDetail = () => {
    const meta = ENTRY_META[detailKind]
    const trail = [
      {
        label: meta.title,
        onClick: () => {
          setSelectedId('')
          setDetail(null)
          setDetailState('idle')
          setActiveEntry(detailKind)
          setActiveGroup('')
          setView(meta.grouped ? 'types' : 'list')
        }
      },
      { label: detail ? detail.name : '详情' }
    ]

    if (detailState !== 'done' || !detail) {
      return (
        <View>
          {renderNav(trail)}
          {renderHint(detailState, retryDetail)}
        </View>
      )
    }

    return (
      <View>
        {renderNav(trail)}

        <View className='card'>
          <View className='dungeon-detail__hd'>
            <Text className='dungeon-detail__name'>{detail.name}</Text>
          </View>

          {detail.note ? <View className='dungeon-note'>{detail.note}</View> : null}

          <View className='dungeon-tags'>
            {detail.typeLabel ? (
              <Text className='dungeon-tag dungeon-tag--type'>{detail.typeLabel}</Text>
            ) : null}
            {detail.level ? <Text className='dungeon-tag'>准入 {detail.level}</Text> : null}
            {detail.players ? <Text className='dungeon-tag'>人数 {detail.players}</Text> : null}
            {detail.entry ? <Text className='dungeon-tag'>入口 {detail.entry}</Text> : null}
            {detail.duration ? <Text className='dungeon-tag'>时长 {detail.duration}</Text> : null}
          </View>

          {detail.steps.length ? (
            <View className='dungeon-block'>
              <View className='dungeon-block__hd'>流程要点</View>
              {detail.steps.map((step, index) => (
                <View className='dungeon-step' key={`step-${index}`}>
                  <Text className='dungeon-step__no'>{index + 1}</Text>
                  <Text className='dungeon-step__text'>{step}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {detail.battle.length ? (
            <View className='dungeon-block'>
              <View className='dungeon-block__hd'>战斗技巧</View>
              {detail.battle.map((item, index) => (
                <View className='dungeon-battle' key={`battle-${index}`}>
                  <Text className='dungeon-battle__no'>{index + 1}</Text>
                  <Text className='dungeon-battle__text'>{item}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {detail.urgent ? (
            <View className='dungeon-block'>
              <View className='dungeon-block__hd'>紧急任务</View>
              <View className='dungeon-urgent'>
                <Text className='dungeon-urgent__text'>{detail.urgent}</Text>
              </View>
            </View>
          ) : null}

          {detail.qa.length ? (
            <View className='dungeon-block'>
              <View className='dungeon-block__hd'>答题答案</View>
              {detail.qa.map((item, index) => (
                <View className='dungeon-qa' key={`qa-${index}`}>
                  <Text className='dungeon-qa__q'>{item.q}</Text>
                  {item.a ? <Text className='dungeon-qa__a'>{item.a}</Text> : null}
                  {item.note ? <Text className='dungeon-qa__note'>{item.note}</Text> : null}
                </View>
              ))}
            </View>
          ) : null}

          {detail.drops.length ? (
            <View className='dungeon-block'>
              <View className='dungeon-block__hd'>产出</View>
              {detail.drops.map((drop, index) => (
                <View className='dungeon-item' key={`drop-${index}`}>
                  <Text className='dungeon-item__dot'>·</Text>
                  <Text className='dungeon-item__text'>{drop}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {detail.tips.length ? (
            <View className='dungeon-block'>
              <View className='dungeon-block__hd'>注意事项</View>
              {detail.tips.map((tip, index) => (
                <View className='dungeon-item' key={`tip-${index}`}>
                  <Text className='dungeon-item__dot'>·</Text>
                  <Text className='dungeon-item__text'>{tip}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {detail.source.length ? (
            <View className='dungeon-source'>
              <Text className='dungeon-source__label'>参考来源</Text>
              {detail.source.map((url, index) => (
                <Text className='dungeon-source__link' key={`src-${index}`}>
                  {url}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    )
  }

  // 主页面入口卡片：点击进入对应分类页，不再就地展开
  const renderEntry = (key: EntryKey, title: string, sub: string) => (
    <View className='dungeon-entry' onClick={() => openEntry(key)}>
      <View className='row__main'>
        <Text className='dungeon-entry__title'>{title}</Text>
        <View className='dungeon-entry__sub'>{sub}</View>
      </View>
      <Text className='dungeon-entry__action'>进入</Text>
    </View>
  )

  const dungeonSub =
    dungeonState === 'done' && dungeons.length
      ? `${dungeons.length} 个副本 · 按难度分组`
      : '等级 / 人数 / 入口 / 流程 / 产出'
  const theaterSub =
    theaterState === 'done' && theaters.length ? `${theaters.length} 个剧目` : '等级 / 人数 / 入口 / 流程 / 产出'
  const artifactSub =
    artifactState === 'done' && artifacts.length
      ? `${artifacts.length} 个任务 · 起 / 转 / 合`
      : '通用规则 / 流程 / 奖励'
  const activityCount = activities.filter((item) => item.type === '周末活动' || item.type === '日常活动').length
  const adventureCount = activities.filter((item) => item.type === '奇遇任务').length
  const casualCount = activities.filter((item) => item.type === '休闲玩法').length
  const activitySub =
    activityState === 'done' && activityCount
      ? `${activityCount} 个玩法 · 周末 / 日常`
      : '玩法流程 / 战斗技巧 / 定棋与玩法技巧'
  const adventureSub =
    activityState === 'done' && adventureCount
      ? `${adventureCount} 条奇遇 · 九色鹿 / 维摩诘`
      : '触发条件 / 流程 / 结局'
  const casualSub =
    activityState === 'done' && casualCount
      ? `${casualCount} 个玩法 · 摇钱树 / 钓鱼 / 卡牌`
      : '种植 / 钓鱼 / 卡牌 / 捕捉'
  // 挑战玩法的总量按可见分组的 count 累加，隐藏分组不计入
  const challengeTotal = visibleChallengeGroups.reduce((sum, group) => sum + group.count, 0)
  const challengeSub =
    challengeState === 'done' && challengeTotal
      ? `${challengeTotal} 条 · 天罡星 / 生死劫 / 化圣 / 杀法与技巧`
      : '天罡星 / 生死劫 / 化圣 / 杀法与技巧'

  const kw = normalizeKeyword(query)
  // 首页（四张入口卡片）不显示返回按钮
  const isHome = !selectedId && !kw && view === 'home'

  const renderBody = () => {
    if (selectedId) return renderDetail()
    if (kw) return renderSearchResults(kw)
    if (view === 'types') return renderTypes()
    if (view === 'list') return renderList()
    return (
      <View>
        <View className='guide-entries'>
          {renderEntry('dungeon', '副本攻略', dungeonSub)}
          {renderEntry('theater', '如梦奇谭（看戏）', theaterSub)}
          {renderEntry('artifact', '神器攻略', artifactSub)}
          {renderEntry('challenge', '挑战玩法', challengeSub)}
          {renderEntry('activity', '日常活动', activitySub)}
          {renderEntry('adventure', '奇遇任务', adventureSub)}
          {renderEntry('casual', '休闲玩法', casualSub)}
        </View>
        <View className='guide-intro'>
          攻略会做成结构化的速查卡，而不是整篇长文。
          每条卡片标注信息出处与采集时间，方便你快速定位关键信息。
        </View>
      </View>
    )
  }

  return (
    <View className='app-page'>
      <View className='guide-topbar'>
        <View className='hd'>
          <View className='hd__row'>
            <View className='hd__lead'>
              <Text className='hd__title'>玩法攻略</Text>
              {isHome ? null : (
                <View className='hd__nav'>
                  <View className='hd__nav-btn' onClick={goBack}>
                    <Text className='hd__nav-btn-text'>返回</Text>
                  </View>
                  <View className='hd__nav-btn' onClick={goHome}>
                    <Text className='hd__nav-btn-text'>主页</Text>
                  </View>
                </View>
              )}
            </View>
            <Text className='badge-demo'>{updatedAt ? `更新 ${updatedAt}` : '待更新'}</Text>
          </View>
          <View className='hd__sub'>速查卡形式：等级 / 人数 / 入口 / 流程 / 产出</View>
        </View>

        <View className='search'>
          <Input
            className='search__input'
            value={keyword}
            placeholder='按名称搜索'
            placeholderClass='search__ph'
            confirmType='search'
            onInput={(e) => changeKeyword(e.detail.value)}
          />
        </View>
      </View>

      {renderBody()}
    </View>
  )
}

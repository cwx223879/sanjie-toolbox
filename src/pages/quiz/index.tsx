import { useEffect, useMemo, useRef, useState } from 'react'
import Taro from '@tarojs/taro'
import { Button, Input, Text, View } from '@tarojs/components'
import { recognizeIcon, reportQuiz, searchQuiz, searchRemoteQuiz } from '../../services/api'
import type { IconCandidate } from '../../services/api'
import { chooseImagePath, imageToBase64 } from '../../services/imageToBase64'
import type { QuizItem, QuizResult } from '../../services/types'
import './index.scss'

const SOURCE_LABEL = {
  cloud: '云题库',
  http: '在线题库',
  local: '内置题库'
} as const

const ALL_CATEGORY = '全部'
const ALL_SUB = '全部子类'
const PAGE_SIZE = 50
const DEBOUNCE_MS = 300

type RemoteState = 'idle' | 'loading' | 'done' | 'error'

type ConfidenceLevel = 'high' | 'mid' | 'low'

// 距离只用来判置信度，不直接展示
function confidenceOf(distance: number): { level: ConfidenceLevel; label: string } {
  if (distance <= 10) return { level: 'high', label: '置信度高' }
  if (distance <= 20) return { level: 'mid', label: '置信度中' }
  return { level: 'low', label: '置信度低' }
}

export default function QuizPage() {
  const [keyword, setKeyword] = useState('')
  const [results, setResults] = useState<QuizResult[]>([])
  const [total, setTotal] = useState(0)
  const [searched, setSearched] = useState(false)
  const [source, setSource] = useState<keyof typeof SOURCE_LABEL>('local')
  const [category, setCategory] = useState(ALL_CATEGORY)
  const [sub, setSub] = useState(ALL_SUB)
  const [categories, setCategories] = useState<Record<string, number>>({})
  const [subs, setSubs] = useState<Record<string, number>>({})
  const [remoteList, setRemoteList] = useState<QuizItem[]>([])
  const [remoteTotal, setRemoteTotal] = useState(0)
  const [remoteState, setRemoteState] = useState<RemoteState>('idle')
  const [iconLoading, setIconLoading] = useState(false)
  // null 表示不展示识别区块，空数组表示「拍到了但没认出图标」
  const [iconCandidates, setIconCandidates] = useState<IconCandidate[] | null>(null)
  // 隐私授权弹窗：选图属于微信隐私接口，未同意时系统会先要求用户授权
  const [privacyVisible, setPrivacyVisible] = useState(false)

  const privacyResolveRef = useRef<((res: { buttonId?: string; event: 'agree' | 'disagree' }) => void) | null>(null)

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seqRef = useRef(0)

  const runSearch = (value: string, cat = category, nextSub = sub) => {
    setKeyword(value)
    const kw = value.trim()

    // 没有关键词时不查询、也不展示任何推荐题目，只留提示语
    if (!kw) {
      seqRef.current += 1
      setResults([])
      setTotal(0)
      setSearched(false)
      setRemoteList([])
      setRemoteTotal(0)
      setRemoteState('idle')
      return
    }

    const seq = seqRef.current + 1
    seqRef.current = seq

    searchQuiz(value, cat, nextSub).then((res) => {
      if (seq !== seqRef.current) return
      setResults(res.list)
      setTotal(res.total)
      setCategories(res.categories)
      setSubs(res.subs)
      setSource(res.source)
      setSearched(true)

      // 关键词够长时同时查一次官网题库：本地题库覆盖有限，只靠本地命中会漏掉很多题
      if (kw.length < 2) {
        setRemoteList([])
        setRemoteTotal(0)
        setRemoteState('idle')
        return
      }

      setRemoteList([])
      setRemoteTotal(0)
      setRemoteState('loading')
      searchRemoteQuiz(kw).then((remote) => {
        if (seq !== seqRef.current) return
        if (!remote.ok || remote.source === 'none') {
          setRemoteState('error')
          return
        }
        setRemoteList(remote.list.slice(0, 50))
        setRemoteTotal(remote.total)
        setRemoteState('done')
      })
    })
  }

  const changeInput = (value: string) => {
    setKeyword(value)
    // 重新输入关键词时，拍照识别结果自动让位给文字搜索
    if (value.trim()) setIconCandidates(null)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null
      runSearch(value)
    }, DEBOUNCE_MS)
  }

  const takePhoto = async () => {
    if (iconLoading) return

    let filePath: string | null = null
    try {
      filePath = await chooseImagePath()
    } catch (err) {
      Taro.showToast({ title: err instanceof Error ? err.message : '读取图片失败，请重试', icon: 'none' })
      return
    }
    if (!filePath) return // 用户取消，不提示

    setIconLoading(true)
    try {
      const base64 = await imageToBase64(filePath)
      const res = await recognizeIcon(base64)
      if (!res.ok) {
        Taro.showToast({ title: res.error || '识别失败，请重试', icon: 'none' })
        return
      }
      setIconCandidates(res.candidates || [])
    } catch (err) {
      Taro.showToast({ title: '识别失败，请重试', icon: 'none' })
    } finally {
      setIconLoading(false)
    }
  }

  // 微信隐私协议：选图时触发 onNeedPrivacyAuthorization，由页面弹窗让用户确认
  useEffect(() => {
    const wx = (globalThis as any).wx
    if (!wx || typeof wx.onNeedPrivacyAuthorization !== 'function') return
    wx.onNeedPrivacyAuthorization((resolve: (res: { buttonId?: string; event: 'agree' | 'disagree' }) => void) => {
      privacyResolveRef.current = resolve
      setPrivacyVisible(true)
    })
  }, [])

  const finishPrivacy = (agree: boolean) => {
    const resolve = privacyResolveRef.current
    privacyResolveRef.current = null
    setPrivacyVisible(false)
    if (resolve) resolve(agree ? { buttonId: 'agree-btn', event: 'agree' } : { event: 'disagree' })
    if (!agree) Taro.showToast({ title: '未同意隐私协议，无法识别截图', icon: 'none' })
  }

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    },
    []
  )

  const countText = useMemo(() => {
    if (!searched) return '输入关键词即可查答案'
    return `匹配到 ${total} 条`
  }, [searched, total])

  const copyAnswer = (item: QuizItem) => {
    Taro.setClipboardData({ data: item.answer }).then(() => {
      Taro.showToast({ title: '答案已复制', icon: 'none' })
    })
  }

  const report = (item: QuizItem) => {
    Taro.showModal({
      title: '答案有误？',
      content: `题目：${item.question}\n当前答案：${item.answer}\n\n提交后我们会人工核对。`,
      confirmText: '提交反馈'
    }).then((res) => {
      if (!res.confirm) return
      reportQuiz(item.question, item.answer, '').then((ok) => {
        Taro.showToast({ title: ok ? '已提交，感谢反馈' : '提交失败，请稍后再试', icon: 'none' })
      })
    })
  }

  // 在线结果没有匹配度，score 传 undefined 时隐藏
  const renderRow = (item: QuizItem, score?: number) => (
    <View className='quiz-row' key={item.id} onClick={() => copyAnswer(item)}>
      <View className='quiz-row__q'>{item.question}</View>
      {item.options && item.options.length === 4 ? (
        <View className='quiz-options'>
          {item.options.map((option, index) => (
            <View
              key={`${item.id}-opt-${index}`}
              className={`quiz-options__cell ${option === item.answer ? 'quiz-options__cell--right' : ''}`}
            >
              {option}
            </View>
          ))}
        </View>
      ) : (
        <View className='quiz-row__a'>{item.answer}</View>
      )}
      <View className='quiz-row__meta'>
        <Text className='quiz-tag'>{item.sub || item.category || item.source}</Text>
        <Text
          className='quiz-report'
          onClick={(e) => {
            e.stopPropagation()
            report(item)
          }}
        >
          答案有误
        </Text>
        {typeof score === 'number' && <Text className='quiz-score'>匹配度 {Math.round(score * 100)}%</Text>}
      </View>
    </View>
  )

  return (
    <View className='app-page'>
      <View className='topbar'>
        <View className='hd'>
          <View className='hd__row'>
            <Text className='hd__title'>答题器</Text>
            <Text className='badge-demo'>{SOURCE_LABEL[source]}</Text>
          </View>
          <View className='hd__sub'>{countText} · 点击结果复制，答案有误可反馈</View>
        </View>

        <View className='search'>
          <Input
            className='search__input'
            value={keyword}
            placeholder='输入题目关键词，如「摄妖香」'
            placeholderClass='search__ph'
            confirmType='search'
            onInput={(e) => changeInput(e.detail.value)}
          />
        </View>

        <View
          className={`ocr-btn ${iconLoading ? 'ocr-btn--busy' : ''}`}
          onClick={iconLoading ? undefined : takePhoto}
        >
          <Text className='ocr-btn__text'>{iconLoading ? '识别中…' : '拍照搜题'}</Text>
        </View>
      </View>

      {iconCandidates && (
        <View className='icon-result'>
          <View className='icon-result__hd'>
            <Text className='icon-result__title'>图标识别结果</Text>
            <Text className='icon-result__clear' onClick={() => setIconCandidates(null)}>
              清空
            </Text>
          </View>
          {iconCandidates.length > 0 ? (
            iconCandidates.map((item, index) => {
              const confidence = confidenceOf(item.distance)
              return (
                <View className='icon-row' key={`${item.name}-${index}`}>
                  <Text className='icon-row__name'>{item.name}</Text>
                  <View className='icon-row__meta'>
                    {item.group ? <Text className='icon-tag'>{item.group}</Text> : null}
                    <Text className={`icon-tag icon-tag--${confidence.level}`}>{confidence.label}</Text>
                  </View>
                </View>
              )
            })
          ) : (
            <View className='remote-hint'>没认出图标，换个角度重拍试试</View>
          )}
        </View>
      )}

      {results.length > 0 && <View className='card'>{results.map((item) => renderRow(item, item.score))}</View>}

      {results.length === 0 && remoteState === 'idle' && (
        <View className='card'>
          <View className='empty'>
            {searched
              ? '没找到这道题\n换个题干里的词试试，比如角色名、物品名、NPC 名字'
              : '输入题干里的几个字就能查答案\n例如「摄妖香」「师傅」「密码」'}
          </View>
        </View>
      )}

      {results.length === 0 && (remoteState === 'loading' || remoteState === 'error') && (
        <View className='card'>
          <View className='remote-hint'>
            {remoteState === 'loading' ? '正在检索官网题库…' : '官网题库暂不可用'}
          </View>
        </View>
      )}

      {remoteState === 'done' && (
        <View className='card remote-group'>
          <View className='remote-group__hd'>
            <Text className='remote-group__title'>官网题库 · 在线结果</Text>
            <Text className='remote-group__count'>{`${remoteTotal} 条`}</Text>
          </View>
          {remoteList.length > 0 ? (
            remoteList.map((item) => renderRow(item))
          ) : (
            <View className='remote-hint'>官网题库未检索到相关题目</View>
          )}
        </View>
      )}

      {privacyVisible && (
        <View className='privacy'>
          <View className='privacy__panel'>
            <Text className='privacy__title'>用户隐私保护提示</Text>
            <View className='privacy__text'>
              拍照搜题会读取你选择的相册图片或相机照片，仅用于在服务端识别技能图标，不会保存或提供给第三方。同意后即可继续使用该功能。
            </View>
            <Button
              id='agree-btn'
              className='privacy__btn privacy__btn--agree'
              openType='agreePrivacyAuthorization'
              onAgreePrivacyAuthorization={() => finishPrivacy(true)}
              onClick={() => finishPrivacy(true)}
            >
              同意并继续
            </Button>
            <Button className='privacy__btn' onClick={() => finishPrivacy(false)}>
              暂不使用
            </Button>
          </View>
        </View>
      )}
    </View>
  )
}

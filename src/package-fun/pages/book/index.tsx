import { useEffect, useMemo, useRef, useState } from 'react'
import { Input, Image, ScrollView, Text, View } from '@tarojs/components'
import { getPets } from '../../../services/api'
import type { PetInfo, PetSkill } from '../../../services/api'
import { addSlotChance, applyBook, defaultSkills, findConflicts, findSameFamily } from '../../../services/petSim'
import type { BookOutcome } from '../../../services/petSim'
import { PetAvatar, PetPicker, SkillGrid, SkillPicker, skillIcon } from '../../components/PetUI'
import './index.scss'

type LoadState = 'loading' | 'done' | 'error'

interface BookLogItem {
  skill: string
  added: boolean
  replaced: string
  before: string[]
}

// 操作记录只留最近这些步，避免页面无限变长
const LOG_LIMIT = 12

export default function BookPage() {
  const [state, setState] = useState<LoadState>('loading')
  const [pets, setPets] = useState<PetInfo[]>([])
  const [skills, setSkills] = useState<PetSkill[]>([])

  const [pet, setPet] = useState<PetInfo | null>(null)
  const [picking, setPicking] = useState(true)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [owned, setOwned] = useState<string[]>([])
  const [initial, setInitial] = useState<string[]>([])
  const [log, setLog] = useState<BookLogItem[]>([])
  const [pending, setPending] = useState('')
  const [keyword, setKeyword] = useState('')
  const [message, setMessage] = useState('')
  const [messageKind, setMessageKind] = useState<'plain' | 'good' | 'bad'>('plain')
  const [mood, setMood] = useState<{ name: string; type: 'add' | 'lose' } | null>(null)

  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = () => {
    setState('loading')
    getPets().then((res) => {
      if (!res.ok) {
        setState('error')
        return
      }
      setPets(res.pets)
      setSkills(res.skills)
      setState('done')
    })
  }

  useEffect(() => {
    load()
    return () => {
      if (moodTimer.current) clearTimeout(moodTimer.current)
    }
  }, [])

  const descOf = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of skills) map[item.name] = item.desc
    return map
  }, [skills])

  const pickPet = (next: PetInfo) => {
    const start = defaultSkills(next)
    setPet(next)
    setOwned(start)
    setInitial(start)
    setLog([])
    setPending('')
    setMessage('')
    setMood(null)
    setKeyword('')
    setPicking(false)
    setSheetOpen(false)
  }

  const flash = (name: string, type: 'add' | 'lose') => {
    setMood({ name, type })
    if (moodTimer.current) clearTimeout(moodTimer.current)
    moodTimer.current = setTimeout(() => setMood(null), 1400)
  }

  const chance = pet ? addSlotChance(owned.length, pet.carryLv) : 0
  const conflicts = pending ? findConflicts(pending, owned) : []
  const sameFamily = pending ? findSameFamily(pending, owned) : []
  const already = pending ? owned.includes(pending) : false

  const bookList = useMemo(() => {
    const kw = keyword.trim()
    const pool = skills.filter((item) => !owned.includes(item.name))
    if (!kw) return pool
    return pool.filter((item) => item.name.includes(kw) || item.desc.includes(kw))
  }, [skills, keyword, owned])

  const doBook = () => {
    if (!pet || !pending || already || conflicts.length) return
    const outcome: BookOutcome = applyBook(owned, pending, pet.carryLv)
    setOwned(outcome.owned)
    setLog((prev) =>
      [{ skill: outcome.skill, added: outcome.added, replaced: outcome.replaced, before: owned }, ...prev].slice(0, LOG_LIMIT)
    )
    if (outcome.added) {
      setMessage(`「${outcome.skill}」加格成功，技能数 ${owned.length} → ${outcome.owned.length}`)
      setMessageKind('good')
      flash(outcome.skill, 'add')
    } else {
      setMessage(`没加格，「${outcome.skill}」顶替了「${outcome.replaced}」`)
      setMessageKind('bad')
      flash(outcome.skill, 'lose')
    }
    setPending('')
  }

  const undo = () => {
    if (!log.length) return
    const [last, ...rest] = log
    setOwned(last.before)
    setLog(rest)
    setMessage(`已撤销「${last.skill}」`)
    setMessageKind('plain')
    setMood(null)
  }

  const reset = () => {
    setOwned(initial.slice())
    setLog([])
    setPending('')
    setMessage('已重置为天生技能')
    setMessageKind('plain')
    setMood(null)
  }

  const toggleSkill = (name: string) => {
    setOwned((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : prev.concat(name)))
    setMessage('')
    setMood(null)
  }

  if (state === 'loading') {
    return (
      <View className='app-page book-page'>
        <View className='empty'>召唤兽数据加载中…</View>
      </View>
    )
  }

  if (state === 'error') {
    return (
      <View className='app-page book-page'>
        <View className='empty'>
          <Text>召唤兽数据加载失败，请检查数据服务后重试</Text>
          <View className='fun-retry' onClick={load}>
            <Text className='fun-retry__text'>重新加载</Text>
          </View>
        </View>
      </View>
    )
  }

  if (picking || !pet) {
    return (
      <View className='app-page book-page'>
        <PetPicker
          pets={pets}
          title='选择要打书的召唤兽'
          onPick={pickPet}
          onClose={pet ? () => setPicking(false) : undefined}
        />
      </View>
    )
  }

  return (
    <View className='app-page book-page'>
      {/* 召唤兽头部：头像 + 基本信息 + 资质 */}
      <View className='pet-head'>
        <PetAvatar pet={pet} large />
        <View className='pet-head__main'>
          <View className='pet-head__row'>
            <Text className='pet-head__name'>{pet.name}</Text>
            <Text className='pet-head__type'>{pet.type}</Text>
          </View>
          <Text className='pet-head__sub'>
            {pet.carryLv ? `参战 ${pet.carryLv} 级` : '无参战等级'} · 成长 {pet.grow[0].toFixed(3)}
            {pet.grow[1] !== pet.grow[0] ? `~${pet.grow[1].toFixed(3)}` : ''} · 技能 {owned.length}
          </Text>
          <Text className='pet-head__sub'>下一本：加格 {chance}% / 顶替 {100 - chance}%</Text>
        </View>
        <View className='pet-head__swap' onClick={() => setPicking(true)}>
          换一只
        </View>
      </View>

      <View className='fun-card'>
        <View className='pet-stats'>
          {(
            [
              ['攻击', pet.zizhi.attack],
              ['防御', pet.zizhi.def],
              ['体力', pet.zizhi.hp],
              ['法力', pet.zizhi.magic],
              ['速度', pet.zizhi.speed],
              ['躲闪', pet.zizhi.dodge]
            ] as [string, [number, number] | undefined][]
          ).map(([label, range]) => (
            <View key={label} className='pet-stats__item'>
              <View className='pet-stats__box'>
                <Text className='pet-stats__label'>{label}资质</Text>
                <Text className='pet-stats__value'>
                  {range ? `${range[0]}-${range[1]}` : '—'}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      {/* 技能台面：点技能可移除，点「加技能」进技能库 */}
      <View className='fun-card'>
        <View className='fun-panel__hd'>
          <Text className='fun-panel__title'>技能 · {owned.length}</Text>
          <Text className='fun-link' onClick={() => setSheetOpen(true)}>
            手动设置技能
          </Text>
        </View>
        <SkillGrid skills={owned} slots={8} columns={4} onRemove={(name) => toggleSkill(name)} onAdd={() => setSheetOpen(true)} mood={mood} />
        <View className='fun-meta'>
          <Text className='fun-meta__item'>点击技能可移出台面</Text>
          <Text className='fun-meta__item'>加格概率随技能数下降</Text>
        </View>
        <View className='fun-actions'>
          <View className='fun-btn' onClick={() => setSheetOpen(true)}>
            <Text className='fun-btn__text'>指定初始技能</Text>
          </View>
          <View className='fun-btn' onClick={reset}>
            <Text className='fun-btn__text'>重置天生技能</Text>
          </View>
        </View>
      </View>

      {/* 兽诀：选中后下方出现学习面板 */}
      <View className='fun-panel'>
        <View className='fun-panel__hd'>
          <Text className='fun-panel__title'>选择魔兽要诀</Text>
          <Text className='fun-panel__close'>{bookList.length} 本可打</Text>
        </View>
        <View className='search'>
          <Input
            className='search__input'
            value={keyword}
            placeholder='搜索兽诀名或效果'
            placeholderClass='search__ph'
            onInput={(e) => setKeyword(e.detail.value)}
          />
        </View>
        <ScrollView scrollY className='book-list'>
          {bookList.map((item) => {
            const icon = skillIcon(item.name)
            return (
              <View
                key={item.name}
                className={`book-item ${pending === item.name ? 'book-item--on' : ''}`}
                onClick={() => setPending(pending === item.name ? '' : item.name)}
              >
                {icon ? (
                  <Image className='book-item__icon' src={icon} mode='aspectFit' />
                ) : (
                  <View className='book-item__icon book-item__icon--empty' />
                )}
                <View className='book-item__main'>
                  <Text className='book-item__name'>{item.name}</Text>
                  <Text className='book-item__desc'>{item.desc || '官方未收录描述'}</Text>
                </View>
              </View>
            )
          })}
          {!bookList.length ? <View className='empty'>没有匹配的兽诀</View> : null}
        </ScrollView>
      </View>

      {pending ? (
        <View className='fun-card'>
          <View className='fun-panel__hd'>
            <Text className='fun-panel__title'>待打：{pending}</Text>
            <Text className='fun-panel__close' onClick={() => setPending('')}>
              取消
            </Text>
          </View>
          <Text className='fun-card__sub'>{descOf[pending] || '官方未收录该技能描述'}</Text>
          {already ? <Text className='fun-warn'>这只召唤兽已经有该技能，无法重复学习。</Text> : null}
          {conflicts.length ? (
            <Text className='fun-warn'>与已有技能互斥：{conflicts.join('、')}，无法学习。</Text>
          ) : null}
          {sameFamily.length ? (
            <Text className='fun-tip'>同族技能：{sameFamily.join('、')}（可共存，通常只有最高级生效）</Text>
          ) : null}
          <View className='book-learn'>
            <Text className='book-learn__chance'>
              加格 <Text className='book-learn__chance-strong'>{chance}%</Text> · 失败顶替 {100 - chance}%
            </Text>
            <Text className='fun-meta__item'>技能数 {owned.length}</Text>
          </View>
          <View className='fun-actions'>
            <View
              className={`fun-btn fun-btn--primary fun-btn--big ${already || conflicts.length ? 'fun-btn--off' : ''}`}
              onClick={doBook}
            >
              <Text className='fun-btn__text'>学习</Text>
            </View>
          </View>
        </View>
      ) : null}

      {message ? <View className={`fun-message fun-message--${messageKind}`}>{message}</View> : null}

      {log.length ? (
        <View className='fun-panel'>
          <View className='fun-panel__hd'>
            <Text className='fun-panel__title'>操作记录</Text>
            <Text className='fun-link' onClick={undo}>
              撤销上一本
            </Text>
          </View>
          {log.map((item, index) => (
            <View key={`${item.skill}-${index}`} className='fun-log'>
              <Text className='fun-log__name'>{item.skill}</Text>
              <Text className={item.added ? 'fun-log__add' : 'fun-log__replace'}>
                {item.added ? '加格成功' : `顶替 ${item.replaced}`}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <View className='fun-note'>
        <Text className='fun-note__title'>规则口径</Text>
        <Text className='fun-note__line'>
          加格概率（官方公示）：学习前 0 技能 100%、1 技能 20%、2 技能 10%、3 技能 5%（参战等级 &lt;125），参战 ≥125
          的 3 技能与 4 技能以上均为 0%。
        </Text>
        <Text className='fun-note__line'>
          顶替对象在已有技能中等概率抽取——官方只公示了加格概率，未公示逐技能覆盖权重，这里是显式假设。
        </Text>
        <Text className='fun-note__line'>
          已建模的互斥：神佑复生↔鬼魂术；否定信仰↔感知/隐身/驱鬼/四属性吸收/鬼魂术/神佑复生/神迹；天狐之舞↔出其不意/信仰；茁壮、欣欣向荣↔神佑/鬼魂。互斥表未穷举。
        </Text>
        <Text className='fun-note__line'>未建模：法术认证后的天赋技能、赐福、超级兽诀专属规则、价格与交易。</Text>
      </View>

      <SkillPicker
        open={sheetOpen}
        title='手动设置技能（可指定任意初始技能）'
        skills={skills}
        selected={owned}
        onToggle={toggleSkill}
        onClose={() => setSheetOpen(false)}
      />
    </View>
  )
}

import { useMemo, useState } from 'react'
import { Image, Input, ScrollView, Text, View } from '@tarojs/components'
import type { PetInfo } from '../../services/api'
import { PET_ICON, SKILL_ICON } from '../assetsMap'
import './pet-ui.scss'

// 小程序里分包页面按相对路径取图，H5 走站点根路径
const ASSET_BASE = process.env.TARO_ENV === 'h5' ? '/package-fun/assets/' : '../../assets/'

export function petIcon(id: string): string {
  const file = PET_ICON[String(id)]
  return file ? `${ASSET_BASE}${file}` : ''
}

export function skillIcon(name: string): string {
  const file = SKILL_ICON[name]
  return file ? `${ASSET_BASE}${file}` : ''
}

/** 召唤兽头像：缺图时退化成名字首字徽记 */
export function PetAvatar(props: { pet: PetInfo; large?: boolean }) {
  const src = petIcon(props.pet.id)
  return (
    <View className={`pet-avatar ${props.large ? 'pet-avatar--lg' : ''}`}>
      {src ? (
        <Image className='pet-avatar__img' src={src} mode='aspectFit' />
      ) : (
        <Text className='pet-avatar__fallback'>{props.pet.name.slice(0, 1)}</Text>
      )}
    </View>
  )
}

/** 单个技能格：图标 + 名字，传入 onRemove 时点击即移除 */
export function SkillCell(props: {
  name: string
  onRemove?: () => void
  mood?: 'add' | 'lose'
  /** 未选中的技能池技能 */
  ghost?: boolean
  /** 右下角补充标记，例如继承来源 */
  tag?: string
}) {
  const src = skillIcon(props.name)
  return (
    <View
      className={`skill-cell ${props.mood ? `skill-cell--${props.mood}` : ''} ${
        props.ghost ? 'skill-cell--ghost' : ''
      }`}
      onClick={props.onRemove}
    >
      <View className='skill-cell__icon'>
        {src ? (
          <Image className='skill-cell__img' src={src} mode='aspectFit' />
        ) : (
          <Text className='skill-cell__none'>?</Text>
        )}
      </View>
      <Text className='skill-cell__name'>{props.name}</Text>
      {props.tag ? <Text className='skill-cell__tag'>{props.tag}</Text> : null}
    </View>
  )
}

/** 技能格矩阵：技能 + 补足的空格，最后一格可点开技能库 */
export function SkillGrid(props: {
  skills: string[]
  /** 至少铺满多少格 */
  slots?: number
  columns?: number
  onRemove?: (name: string) => void
  onAdd?: () => void
  mood?: { name: string; type: 'add' | 'lose' } | null
}) {
  const columns = props.columns || 4
  const total = Math.max(props.slots || columns, Math.ceil(props.skills.length / columns) * columns)
  const fill = total - props.skills.length

  return (
    <View className={`skill-grid skill-grid--${columns}`}>
      {props.skills.map((name, index) => (
        <SkillCell
          key={`${name}-${index}`}
          name={name}
          mood={props.mood && props.mood.name === name ? props.mood.type : undefined}
          onRemove={
            props.onRemove
              ? () => {
                  if (props.onRemove) props.onRemove(name)
                }
              : undefined
          }
        />
      ))}
      {Array.from({ length: fill }).map((_, index) =>
        index === 0 && props.onAdd ? (
          <View key='slot-add' className='skill-cell skill-cell--empty' onClick={props.onAdd}>
            <View className='skill-cell__icon skill-cell__icon--empty'>
              <Text className='skill-cell__plus'>+</Text>
            </View>
            <Text className='skill-cell__name'>加技能</Text>
          </View>
        ) : (
          <View key={`slot-${index}`} className='skill-cell skill-cell--empty'>
            <View className='skill-cell__icon skill-cell__icon--empty' />
            <Text className='skill-cell__name'>空</Text>
          </View>
        )
      )}
    </View>
  )
}

/** 选择召唤兽：带头像、类型筛选与搜索；allowTypes 用于排除不能参与玩法的类型 */
export function PetPicker(props: {
  pets: PetInfo[]
  title: string
  onPick: (pet: PetInfo) => void
  onClose?: () => void
  allowTypes?: string[]
}) {
  const allTypes = ['普通', '稀有', '神兽', '泡泡灵仙']
  const allowed = props.allowTypes
  const types = ['全部'].concat(allowed ? allTypes.filter((item) => allowed.includes(item)) : allTypes)
  const [keyword, setKeyword] = useState('')
  const [type, setType] = useState('全部')

  const list = useMemo(() => {
    const kw = keyword.trim()
    return props.pets.filter((pet) => {
      if (props.allowTypes && !props.allowTypes.includes(pet.type)) return false
      if (type !== '全部' && pet.type !== type) return false
      return !kw || pet.name.includes(kw)
    })
  }, [props.pets, props.allowTypes, keyword, type])

  return (
    <View className='fun-panel'>
      <View className='fun-panel__hd'>
        <Text className='fun-panel__title'>{props.title}</Text>
        {props.onClose ? (
          <Text className='fun-panel__close' onClick={props.onClose}>
            收起
          </Text>
        ) : null}
      </View>
      <View className='search'>
        <Input
          className='search__input'
          value={keyword}
          placeholder='按名字搜索'
          placeholderClass='search__ph'
          onInput={(e) => setKeyword(e.detail.value)}
        />
      </View>
      <ScrollView scrollX className='chips'>
        {types.map((item) => (
          <View key={item} className={`chip ${type === item ? 'chip--on' : ''}`} onClick={() => setType(item)}>
            <Text>{item}</Text>
          </View>
        ))}
      </ScrollView>
      <ScrollView scrollY className='pet-pick-list'>
        {list.map((pet) => (
          <View key={pet.id} className='pet-pick' onClick={() => props.onPick(pet)}>
            <PetAvatar pet={pet} />
            <View className='pet-pick__main'>
              <Text className='pet-pick__name'>{pet.name}</Text>
              <Text className='pet-pick__sub'>
                {pet.type} · {pet.carryLv ? `参战 ${pet.carryLv} 级` : '无参战等级'} · 成长{' '}
                {((pet.grow[0] + pet.grow[1]) / 2).toFixed(3)}
              </Text>
            </View>
            <Text className='pet-pick__arrow'>›</Text>
          </View>
        ))}
        {!list.length ? <View className='empty'>没有匹配的召唤兽</View> : null}
      </ScrollView>
    </View>
  )
}

/** 手动设置技能：全技能库勾选，已选中的打勾 */
export function SkillPicker(props: {
  open: boolean
  title: string
  skills: { name: string; desc: string }[]
  selected: string[]
  onToggle: (name: string) => void
  onClose: () => void
}) {
  const [keyword, setKeyword] = useState('')
  const list = useMemo(() => {
    const kw = keyword.trim()
    if (!kw) return props.skills
    return props.skills.filter((item) => item.name.includes(kw) || item.desc.includes(kw))
  }, [props.skills, keyword])

  if (!props.open) return null

  return (
    <View className='skill-sheet'>
      <View className='skill-sheet__mask' onClick={props.onClose} />
      <View className='skill-sheet__panel'>
        <View className='skill-sheet__hd'>
          <Text className='skill-sheet__title'>{props.title}</Text>
          <Text className='skill-sheet__done' onClick={props.onClose}>
            完成
          </Text>
        </View>
        <View className='search'>
          <Input
            className='search__input'
            value={keyword}
            placeholder='搜索技能名或效果'
            placeholderClass='search__ph'
            onInput={(e) => setKeyword(e.detail.value)}
          />
        </View>
        <ScrollView scrollY className='skill-sheet__list'>
          {list.map((item) => {
            const on = props.selected.includes(item.name)
            return (
              <View
                key={item.name}
                className={`skill-option ${on ? 'skill-option--on' : ''}`}
                onClick={() => props.onToggle(item.name)}
              >
                <SkillCell name={item.name} />
                <Text className='skill-option__desc'>{item.desc || '官方未收录描述'}</Text>
                <Text className={`skill-option__mark ${on ? 'skill-option__mark--on' : ''}`}>
                  {on ? '已选' : '选'}
                </Text>
              </View>
            )
          })}
          {!list.length ? <View className='empty'>没有匹配的技能</View> : null}
        </ScrollView>
        <Text className='skill-sheet__hint'>已选 {props.selected.length} 个技能，点「完成」返回</Text>
      </View>
    </View>
  )
}

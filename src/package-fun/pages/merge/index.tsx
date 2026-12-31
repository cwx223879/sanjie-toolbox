import { useEffect, useMemo, useState } from 'react'
import { Text, View } from '@tarojs/components'
import { getPets } from '../../../services/api'
import type { PetInfo } from '../../../services/api'
import {
  GROW_TIERS,
  MERGE_SKILL_CHANCE,
  ZIZHI_KEYS,
  ZIZHI_LABEL,
  ZIZHI_TIERS,
  defaultSkills,
  petSkillPool,
  simulateMerge
} from '../../../services/petSim'
import type { MergeOutcome } from '../../../services/petSim'
import { PetAvatar, PetPicker, SkillCell } from '../../components/PetUI'
import './index.scss'

type LoadState = 'loading' | 'done' | 'error'
type Slot = 'a' | 'b'

interface SideState {
  pet: PetInfo
  skills: string[]
}

export default function MergePage() {
  const [state, setState] = useState<LoadState>('loading')
  const [pets, setPets] = useState<PetInfo[]>([])
  const [sideA, setSideA] = useState<SideState | null>(null)
  const [sideB, setSideB] = useState<SideState | null>(null)
  const [pickingSlot, setPickingSlot] = useState<Slot | ''>('')
  const [result, setResult] = useState<MergeOutcome | null>(null)

  const load = () => {
    setState('loading')
    getPets().then((res) => {
      if (!res.ok) {
        setState('error')
        return
      }
      setPets(res.pets)
      setState('done')
    })
  }

  useEffect(() => {
    load()
  }, [])

  const resultPet = useMemo(
    () => (result ? pets.find((item) => String(item.id) === String(result.petId)) || null : null),
    [pets, result]
  )

  const pick = (slot: Slot, pet: PetInfo) => {
    const next = { pet, skills: defaultSkills(pet) }
    if (slot === 'a') setSideA(next)
    else setSideB(next)
    setPickingSlot('')
    setResult(null)
  }

  const toggleSkill = (slot: Slot, name: string) => {
    const side = slot === 'a' ? sideA : sideB
    if (!side) return
    const skills = side.skills.includes(name)
      ? side.skills.filter((item) => item !== name)
      : side.skills.concat(name)
    if (slot === 'a') setSideA({ ...side, skills })
    else setSideB({ ...side, skills })
    setResult(null)
  }

  const merge = () => {
    if (!sideA || !sideB) return
    setResult(simulateMerge(sideA, sideB))
  }

  const renderSide = (slot: Slot) => {
    const side = slot === 'a' ? sideA : sideB
    const label = slot === 'a' ? '素材一' : '素材二'
    if (!side) {
      return (
        <View className='fun-slot' onClick={() => setPickingSlot(slot)}>
          <Text className='fun-slot__placeholder'>+ 选择{label}</Text>
        </View>
      )
    }

    const pool = petSkillPool(side.pet)
    return (
      <View className='fun-card'>
        <View className='pet-head pet-head--inner'>
          <PetAvatar pet={side.pet} />
          <View className='pet-head__main'>
            <View className='pet-head__row'>
              <Text className='pet-head__name'>{side.pet.name}</Text>
              <Text className='pet-head__type'>{side.pet.type}</Text>
            </View>
            <Text className='pet-head__sub'>
              {label} · 参战 {side.pet.carryLv || '无'} · 成长 {side.pet.grow[0].toFixed(3)} · 技能{' '}
              {side.skills.length}/{pool.length}
            </Text>
          </View>
          <View className='pet-head__swap' onClick={() => setPickingSlot(slot)}>
            更换
          </View>
        </View>

        <Text className='fun-tip'>点击技能切换是否参与炼妖（虚线为未选）</Text>
        <View className='skill-grid skill-grid--5'>
          {pool.map((name) => {
            const on = side.skills.includes(name)
            return <SkillCell key={name} name={name} ghost={!on} onRemove={() => toggleSkill(slot, name)} />
          })}
        </View>
      </View>
    )
  }

  return (
    <View className='app-page merge-page'>
      <View className='hd'>
        <View className='hd__row'>
          <Text className='hd__title'>模拟合宠</Text>
          <View className='badge-demo'>炼妖</View>
        </View>
        <Text className='hd__sub'>每只素材的每个技能 {MERGE_SKILL_CHANCE}% 继承，资质 21 档、成长 4 档</Text>
      </View>

      {state === 'loading' ? <View className='empty'>召唤兽数据加载中…</View> : null}
      {state === 'error' ? (
        <View className='empty'>
          <Text>召唤兽数据加载失败，请检查数据服务后重试</Text>
          <View className='fun-retry' onClick={load}>
            <Text className='fun-retry__text'>重新加载</Text>
          </View>
        </View>
      ) : null}

      {state === 'done' ? (
        <View>
          {pickingSlot ? (
            <PetPicker
              pets={pets}
              allowTypes={['普通', '稀有', '泡泡灵仙']}
              title={`选择${pickingSlot === 'a' ? '素材一' : '素材二'}`}
              onPick={(pet) => pick(pickingSlot, pet)}
              onClose={() => setPickingSlot('')}
            />
          ) : null}

          {renderSide('a')}
          {renderSide('b')}

          <View className='fun-actions'>
            <View
              className={`fun-btn fun-btn--primary fun-btn--big ${sideA && sideB ? '' : 'fun-btn--off'}`}
              onClick={merge}
            >
              <Text className='fun-btn__text'>炼妖</Text>
            </View>
            <View
              className='fun-btn fun-btn--big'
              onClick={() => {
                setSideA(null)
                setSideB(null)
                setResult(null)
              }}
            >
              <Text className='fun-btn__text'>清空素材</Text>
            </View>
          </View>

          {result ? (
            <View className='fun-card fun-result merge-result'>
              <View className='pet-head pet-head--inner'>
                {resultPet ? <PetAvatar pet={resultPet} large /> : null}
                <View className='pet-head__main'>
                  <View className='pet-head__row'>
                    <Text className='pet-head__name'>{result.name}</Text>
                    <Text className='pet-head__type'>产物</Text>
                  </View>
                  <Text className='pet-head__sub'>
                    技能 {result.skills.length}/{result.poolSize} 继承 · 资质档位 ×{ZIZHI_TIERS[result.zizhiTier].toFixed(2)} ·
                    成长档位 ×{GROW_TIERS[result.growTier].toFixed(2)}
                  </Text>
                </View>
              </View>

              <View className='skill-grid skill-grid--4'>
                {result.skills.map((name, index) => (
                  <SkillCell
                    key={`${name}-${index}`}
                    name={name}
                    tag={result.skillFrom[index] === 0 ? '素材一' : result.skillFrom[index] === 1 ? '素材二' : '共有'}
                  />
                ))}
                {!result.skills.length ? <Text className='fun-skill__empty'>一个技能都没继承到，属于运气极差</Text> : null}
              </View>

              <View className='fun-zizhi'>
                {ZIZHI_KEYS.map((key) => {
                  const value = result.zizhi[key]
                  if (!value) return null
                  return (
                    <View key={key} className='fun-zizhi__row'>
                      <Text className='fun-zizhi__label'>{ZIZHI_LABEL[key]}</Text>
                      <Text className='fun-zizhi__value'>{value}</Text>
                    </View>
                  )
                })}
                <View className='fun-zizhi__row'>
                  <Text className='fun-zizhi__label'>成长</Text>
                  <Text className='fun-zizhi__value'>{result.grow.toFixed(3)}</Text>
                </View>
              </View>
            </View>
          ) : null}

          <View className='fun-note'>
            <Text className='fun-note__title'>规则口径</Text>
            <Text className='fun-note__line'>
              技能继承（官方公示）：两只素材各自的每个技能有 {MERGE_SKILL_CHANCE}% 概率被产物继承，认证技能不参与。
            </Text>
            <Text className='fun-note__line'>
              资质（玩家实测规律）：以两只素材资质平均值为 1 倍，产物为 0.70~1.10 共 21 档之一，且不超过对应资质上限。
            </Text>
            <Text className='fun-note__line'>
              成长（玩家实测规律）：以两只素材成长平均值为 1 倍，产物为 0.96 / 0.98 / 1.00 / 1.02 四档之一，上限 1.3。
            </Text>
            <Text className='fun-note__line'>
              本模拟器把档位与产物种类都按等概率处理，且不建模泡泡 / 大海龟 / 0 级野生这类失败结果——官方未公示这些分布，结果仅供推演。
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  )
}

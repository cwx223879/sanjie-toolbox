import type { PetInfo, PetZizhi } from './api'

// 娱乐模块的纯计算部分：打书与合宠的规则都在这里，页面只负责交互。

/**
 * 打书「加格」概率，官方游戏内规则公示口径：
 * 学习前技能数 0 → 100%；1 → 20%；2 → 10%；3 → 5%（参战等级 <125）；3 且 ≥125 → 0%；≥4 → 0%。
 * 判定失败时顶替一个已有技能。
 */
export function addSlotChance(ownedCount: number, carryLv: number): number {
  if (ownedCount <= 0) return 100
  if (ownedCount === 1) return 20
  if (ownedCount === 2) return 10
  if (ownedCount === 3) return carryLv >= 125 ? 0 : 5
  return 0
}

/** 技能家族：去掉超级 / 高级 / 低级前缀后同名视为同族，用于冲突与同族提示 */
export function skillFamily(name: string): string {
  return name.replace(/^(超级|高级|低级)/, '').trim()
}

// 已确认的硬互斥（官方公告与论坛整理口径），未穷举，页面会注明
const CONFLICT_PAIRS: string[][] = [
  ['神佑复生', '鬼魂术'],
  [
    '否定信仰',
    '感知',
    '隐身',
    '驱鬼',
    '火属性吸收',
    '水属性吸收',
    '风属性吸收',
    '雷属性吸收',
    '鬼魂术',
    '神佑复生',
    '神迹'
  ],
  ['天狐之舞', '出其不意', '信仰', '否定信仰'],
  ['茁壮', '欣欣向荣', '神佑复生', '鬼魂术']
]

function conflictSetOf(family: string): Set<string> {
  const out = new Set<string>()
  for (const group of CONFLICT_PAIRS) {
    const families = group.map(skillFamily)
    if (families.includes(family)) {
      for (const item of families) {
        if (item !== family) out.add(item)
      }
    }
  }
  return out
}

/** 找出与目标技能互斥的已有技能（返回已有技能原名，按家族匹配） */
export function findConflicts(target: string, owned: string[]): string[] {
  const blocked = conflictSetOf(skillFamily(target))
  return owned.filter((item) => blocked.has(skillFamily(item)))
}

/** 同族但不同级的技能（例如已有高级连击再想打连击） */
export function findSameFamily(target: string, owned: string[]): string[] {
  const family = skillFamily(target)
  return owned.filter((item) => item !== target && skillFamily(item) === family)
}

export interface BookOutcome {
  /** 本次学习的兽诀 */
  skill: string
  /** 是否加格成功；false 表示顶替了已有技能 */
  added: boolean
  /** 被顶替的技能名，空串表示没顶 */
  replaced: string
  /** 学习后的技能列表 */
  owned: string[]
}

/**
 * 打一本兽诀。调用前需保证：技能不在 owned 里、且与 owned 无硬冲突。
 * 顶替对象按「等概率」在已有技能里抽一个——官方只公示了加格概率，
 * 没有公示逐技能覆盖权重，等概率是本模拟器的显式假设。
 */
export function applyBook(
  owned: string[],
  skill: string,
  carryLv: number,
  rnd: () => number = Math.random
): BookOutcome {
  const chance = addSlotChance(owned.length, carryLv)
  if (owned.length === 0 || rnd() * 100 < chance) {
    return { skill, added: true, replaced: '', owned: owned.concat(skill) }
  }
  const index = Math.min(owned.length - 1, Math.floor(rnd() * owned.length))
  const replaced = owned[index]
  const next = owned.slice()
  next[index] = skill
  return { skill, added: false, replaced, owned: next }
}

/** 一只召唤兽可用于打书 / 合宠的技能池：普通取必带 + 可能携带，神兽取初始 + 转生 */
export function petSkillPool(pet: PetInfo): string[] {
  const pool: string[] = []
  for (const name of pet.base.concat(pet.maybe, pet.rebirth)) {
    if (!pool.includes(name)) pool.push(name)
  }
  return pool
}

/**
 * 默认初始技能：必带技能全给，再用可能携带技能按顺序补到 4 格；
 * 没有必带技能的召唤兽取可能携带技能前 4 个作教学示例，不代表实际捕获概率。
 */
export function defaultSkills(pet: PetInfo): string[] {
  const out: string[] = []
  for (const name of pet.base) {
    if (!out.includes(name)) out.push(name)
  }
  for (const name of pet.maybe) {
    if (out.length >= 4) break
    if (!out.includes(name)) out.push(name)
  }
  return out.slice(0, 4)
}

export const ZIZHI_LABEL: Record<keyof PetZizhi, string> = {
  attack: '攻击资质',
  def: '防御资质',
  hp: '体力资质',
  magic: '法力资质',
  speed: '速度资质',
  dodge: '躲闪资质'
}

export const ZIZHI_KEYS = ['attack', 'def', 'hp', 'magic', 'speed', 'dodge'] as const

/** 炼妖资质档位：0.70 ~ 1.10，共 21 档，1 倍为两只素材资质的平均值 */
export const ZIZHI_TIERS = Array.from({ length: 21 }, (_, i) => Number((0.7 + i * 0.02).toFixed(2)))

/** 炼妖成长档位：0.96 / 0.98 / 1.00 / 1.02，1 倍为两只素材成长的平均值 */
export const GROW_TIERS = [0.96, 0.98, 1.0, 1.02]

/** 每只素材的技能有 35% 概率被炼妖产物继承（官方炼妖规则公示） */
export const MERGE_SKILL_CHANCE = 35

export interface MergeSide {
  pet: PetInfo
  skills: string[]
}

export interface MergeOutcome {
  name: string
  /** 产物沿用素材之一，id 用于展示对应头像 */
  petId: string
  skills: string[]
  /** 继承的技能来源：0 = 素材一，1 = 素材二 */
  skillFrom: number[]
  zizhi: Partial<Record<keyof PetZizhi, number>>
  zizhiTier: number
  grow: number
  growTier: number
  /** 两只素材技能总数，用于展示继承比例 */
  poolSize: number
}

function mid(value: [number, number] | undefined): number {
  if (!value) return 0
  return (value[0] + value[1]) / 2
}

function clamp(value: number, max: number | undefined): number {
  if (!max || max <= 0) return value
  return Math.min(value, max)
}

/**
 * 模拟一次炼妖。官方公示：每只素材的每个技能有 35% 概率被继承；
 * 资质为两者均值 × 21 个档位之一，成长均值 × 4 个档位之一，且不超过对应上限。
 * 档位等概率、产物种类随机取素材之一，属于本模拟器的假设（官方未公示分布）；
 * 泡泡 / 大海龟 / 0 级野生等失败结果与认证技能不建模。
 */
export function simulateMerge(a: MergeSide, b: MergeSide, rnd: () => number = Math.random): MergeOutcome {
  const skills: string[] = []
  const skillFrom: number[] = []
  const pool: { name: string; from: number }[] = []
  for (const name of a.skills) pool.push({ name, from: 0 })
  for (const name of b.skills) {
    const hit = pool.find((item) => item.name === name)
    if (hit) hit.from = -1
    else pool.push({ name, from: 1 })
  }
  for (const item of pool) {
    if (rnd() * 100 < MERGE_SKILL_CHANCE) {
      skills.push(item.name)
      skillFrom.push(item.from)
    }
  }

  const resultPet = rnd() < 0.5 ? a.pet : b.pet
  const zizhiTier = Math.floor(rnd() * ZIZHI_TIERS.length)
  const tierFactor = ZIZHI_TIERS[zizhiTier]
  const zizhi: Partial<Record<keyof PetZizhi, number>> = {}
  for (const key of ZIZHI_KEYS) {
    const base = (mid(a.pet.zizhi[key]) + mid(b.pet.zizhi[key])) / 2
    if (!base) continue
    const cap = resultPet.zizhi[key] ? resultPet.zizhi[key][1] : undefined
    zizhi[key] = Math.round(clamp(base * tierFactor, cap))
  }

  const growTier = Math.floor(rnd() * GROW_TIERS.length)
  const growBase = (a.pet.grow[0] + b.pet.grow[0]) / 2
  const grow = Number(clamp(growBase * GROW_TIERS[growTier], 1.3).toFixed(3))

  return {
    name: resultPet.name,
    petId: resultPet.id,
    skills,
    skillFrom,
    zizhi,
    zizhiTier,
    grow,
    growTier,
    poolSize: pool.length
  }
}

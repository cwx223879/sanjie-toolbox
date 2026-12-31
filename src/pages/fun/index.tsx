import { useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { getPets } from '../../services/api'
import './index.scss'

// 娱乐首页只做入口：带图的具体模拟拆到 package-fun 分包，素材不进主包
export default function FunPage() {
  const [petCount, setPetCount] = useState(0)
  const [skillCount, setSkillCount] = useState(0)
  const [updatedAt, setUpdatedAt] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    getPets().then((res) => {
      if (!res.ok) {
        setFailed(true)
        return
      }
      setPetCount(res.pets.length)
      setSkillCount(res.skills.length)
      setUpdatedAt(res.updatedAt)
    })
  }, [])

  const open = (view: 'book' | 'merge') => {
    Taro.navigateTo({ url: `/package-fun/pages/${view}/index` })
  }

  return (
    <View className='app-page fun-page'>
      <View className='hd'>
        <View className='hd__row'>
          <Text className='hd__title'>娱乐</Text>
          <View className='badge-demo'>模拟器</View>
        </View>
        <Text className='hd__sub'>
          {failed
            ? '召唤兽数据暂不可用，进入模拟器后可重新加载'
            : `召唤兽 ${petCount} 只 · 技能 ${skillCount} 个${updatedAt ? ` · 数据 ${updatedAt}` : ''}`}
        </Text>
      </View>

      <View className='fun-entries'>
        <View className='fun-entry' onClick={() => open('book')}>
          <View className='fun-entry__main'>
            <Text className='fun-entry__title'>模拟打书</Text>
            <Text className='fun-entry__sub'>
              选召唤兽、配初始技能，挑兽决学习，看加格与顶替
            </Text>
          </View>
          <Text className='fun-entry__arrow'>›</Text>
        </View>
        <View className='fun-entry' onClick={() => open('merge')}>
          <View className='fun-entry__main'>
            <Text className='fun-entry__title'>模拟合宠</Text>
            <Text className='fun-entry__sub'>两只宝宝炼妖，看技能继承与资质、成长档位</Text>
          </View>
          <Text className='fun-entry__arrow'>›</Text>
        </View>

        <View className='fun-note'>
          <Text className='fun-note__title'>数据与口径</Text>
          <Text className='fun-note__line'>
            召唤兽与技能取自官方 gSync 召唤兽数据，含资质区间、成长、必带与可能携带技能；头像与兽诀图标随分包发布。
          </Text>
          <Text className='fun-note__line'>
            概率取自游戏内公示：打书加格 0→1 100%、1→2 20%、2→3 10%、3→4 5%（参战 &lt;125），炼妖每个技能 35% 继承。
          </Text>
          <Text className='fun-note__line'>
            官方未公示的部分（顶替权重、资质与成长档位分布、产物种类）按等概率建模，结果仅供推演。
          </Text>
        </View>
      </View>
    </View>
  )
}

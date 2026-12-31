import type { QuizItem } from './types'

// 初始题库：均来自公开题库的常识题，可直接被导入数据覆盖
export const quizItems: QuizItem[] = [
  { id: 'q01', question: '大唐官府的师傅是谁？', answer: '程咬金', source: '科举·乡试' },
  { id: 'q02', question: '化生寺的师傅是谁？', answer: '空度禅师', source: '科举·乡试' },
  { id: 'q03', question: '女儿村的师傅是谁？', answer: '孙婆婆', source: '科举·乡试' },
  { id: 'q04', question: '方寸山的师傅是谁？', answer: '菩提祖师', source: '科举·乡试' },
  { id: 'q05', question: '龙宫的师傅是谁？', answer: '东海龙王', source: '科举·乡试' },
  { id: 'q06', question: '普陀山的师傅是谁？', answer: '观音姐姐', source: '科举·乡试' },
  { id: 'q07', question: '五庄观的师傅是谁？', answer: '镇元大仙', source: '科举·乡试' },
  { id: 'q08', question: '天宫的师傅是谁？', answer: '李靖', source: '科举·会试' },
  { id: 'q09', question: '梦幻西游中有多少个种族？', answer: '3 个（人、魔、仙）', source: '科举·会试' },
  { id: 'q10', question: '门派称谓任务在哪里领取？', answer: '本门首席大弟子', source: '科举·会试' },
  { id: 'q11', question: '杂货店出售的“摄妖香”有什么作用？', answer: '不再遇到场景等级低于自己等级的怪物暗雷', source: '帮派答题' },
  { id: 'q12', question: '长安罗道人出售飞行符，飞行符不能直接到达的地方是？', answer: '江南野外', source: '科举·乡试' },
  { id: 'q13', question: '杂货店出售一种可以在战斗中查看怪物当前气血的物品，它是？', answer: '洞冥草', source: '科举·乡试' }
]

export const guideCategories = [
  { key: 'fuben', name: '副本攻略', ready: false },
  { key: 'shenqi', name: '神器攻略', ready: false },
  { key: 'tiandi', name: '天地攻略', ready: false },
  { key: 'shengsi', name: '生死劫', ready: false },
  { key: 'huasheng', name: '化圣', ready: false },
  { key: 'zhoumo', name: '周末活动', ready: false },
  { key: 'kanxi', name: '看戏', ready: false },
  { key: 'qiyu', name: '奇遇', ready: false }
]

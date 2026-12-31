export default defineAppConfig({
  pages: [
    'pages/quiz/index',
    'pages/guide/index',
    'pages/fun/index'
  ],
  // 打书 / 合宠带召唤兽头像与兽决图标，素材放分包避免撑爆主包 2MB
  subPackages: [
    {
      root: 'package-fun',
      pages: ['pages/book/index', 'pages/merge/index']
    }
  ],
  window: {
    backgroundTextStyle: 'dark',
    navigationBarBackgroundColor: '#f5f4f0',
    navigationBarTitleText: '三界工具箱',
    navigationBarTextStyle: 'black',
    backgroundColor: '#f5f4f0'
  },
  tabBar: {
    color: '#7a7568',
    selectedColor: '#9a6b2f',
    backgroundColor: '#ffffff',
    borderStyle: 'white',
    list: [
      { pagePath: 'pages/quiz/index', text: '答题' },
      { pagePath: 'pages/guide/index', text: '攻略' },
      { pagePath: 'pages/fun/index', text: '娱乐' }
    ]
  }
})

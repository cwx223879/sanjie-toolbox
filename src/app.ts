import { PropsWithChildren } from 'react'
import { useLaunch } from '@tarojs/taro'

import { CLOUD_ENV } from './services/cloud'
import './app.scss'

function App({ children }: PropsWithChildren<any>) {
  useLaunch(() => {
    const wx = (globalThis as any).wx
    if (wx && wx.cloud) {
      wx.cloud.init({ env: CLOUD_ENV, traceUser: true })
    }
  })

  // children 是将要会渲染的页面
  return children
}

export default App

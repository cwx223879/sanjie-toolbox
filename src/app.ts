import { PropsWithChildren } from 'react'
import { useLaunch } from '@tarojs/taro'

import { CLOUD_ENV } from './services/cloud'
import './app.scss'

function App({ children }: PropsWithChildren<any>) {
  useLaunch(() => {
    const cloud = (globalThis as any).wx?.cloud
    if (cloud) {
      cloud.init({ env: CLOUD_ENV, traceUser: true })
    }
  })

  // children 是将要会渲染的页面
  return children
}

export default App

import Taro from '@tarojs/taro'

// 云开发环境 ID：小程序端统一从这里取，避免多文件重复写死
export const CLOUD_ENV = 'chenyulong-d1gn9v3qscd4fb618'
// 云托管服务名：容器发布后要与微信云托管控制台里的服务名一致
export const CLOUD_SERVICE = 'sanjie-toolbox'

const DEFAULT_TIMEOUT = 4000

type HttpMethod = 'GET' | 'POST'

export interface ApiResponse<T> {
  statusCode: number
  data: T
}

export interface ApiOptions {
  method?: HttpMethod
  data?: unknown
  timeout?: number
}

// 小程序运行时没有 process 全局，直接读 process.env 会在启动时抛 ReferenceError
function readEnv(key: string): string {
  if (typeof process === 'undefined' || !process.env) return ''
  const value = process.env[key]
  return typeof value === 'string' ? value : ''
}

// 只有 H5 与本地调试才需要 HTTP 地址：优先环境变量，其次同源代理，最后开发态本地服务。
// 生产构建不再回落 127.0.0.1：真机上这个地址必然不通，只会白等超时。
function resolveHttpBase(): string {
  const configured = readEnv('TARO_APP_API_BASE')
  if (configured) return configured.replace(/\/+$/, '')
  if (process.env.TARO_ENV === 'h5') {
    const loc = (globalThis as any).location
    return loc && loc.origin ? loc.origin : ''
  }
  return process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:5178' : ''
}

const HTTP_BASE = resolveHttpBase()

function wxCloud(): any {
  const wx = (globalThis as any).wx
  return wx && wx.cloud && typeof wx.cloud.callContainer === 'function' ? wx.cloud : null
}

/**
 * 统一数据请求：小程序走云托管容器，H5 / 本地调试走 HTTP。
 * 单条接口失败不在这里吞掉，交给调用方按 ok:false 处理。
 */
export async function requestApi<T>(path: string, options: ApiOptions = {}): Promise<ApiResponse<T>> {
  const { method = 'GET', data, timeout = DEFAULT_TIMEOUT } = options
  const cloud = wxCloud()

  if (cloud) {
    try {
      const res = await cloud.callContainer({
        config: { env: CLOUD_ENV },
        path,
        method,
        header: {
          'X-WX-SERVICE': CLOUD_SERVICE,
          'Content-Type': 'application/json'
        },
        data,
        timeout
      })
      return { statusCode: Number(res.statusCode) || 200, data: res.data as T }
    } catch (err) {
      // 云托管未部署或调用异常时，本地调试仍可回落到 HTTP 数据服务
      if (!HTTP_BASE) throw err
    }
  }

  if (!HTTP_BASE) throw new Error('当前环境没有配置数据服务地址')

  const res = await Taro.request<T>({
    url: `${HTTP_BASE}${path}`,
    method,
    header: { 'Content-Type': 'application/json' },
    data,
    timeout
  })
  return { statusCode: res.statusCode, data: res.data }
}

import Taro from '@tarojs/taro'

// 跨端取图：小程序用 chooseMedia + 文件系统读 base64，H5 用 chooseImage + FileReader。
// 平台判断只留在这个文件里，页面只管「拿到 data URL 或 null（用户取消）」。

function mimeOf(filePath: string): string {
  const clean = filePath.split('?')[0].split('#')[0]
  const dot = clean.lastIndexOf('.')
  const ext = dot >= 0 ? clean.slice(dot + 1).toLowerCase() : ''
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  return 'image/png'
}

function isCancel(err: unknown): boolean {
  const raw = err && typeof err === 'object' ? (err as { errMsg?: unknown }).errMsg : err
  return typeof raw === 'string' && /cancel/i.test(raw)
}

// 用户拒绝了隐私授权时微信按 fail 返回，需要给出可理解的提示
function isPrivacyDenied(err: unknown): boolean {
  const raw = err && typeof err === 'object' ? (err as { errMsg?: unknown }).errMsg : err
  return typeof raw === 'string' && /privacy/i.test(raw)
}

/** 选一张图，返回本地临时路径；用户取消返回 null */
export async function chooseImagePath(): Promise<string | null> {
  try {
    if (process.env.TARO_ENV === 'h5') {
      // H5 没有 chooseMedia，用 chooseImage 兼容
      const res = await Taro.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['camera', 'album']
      })
      const paths = res.tempFilePaths || []
      return paths.length > 0 && paths[0] ? paths[0] : null
    }

    const res = await Taro.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed']
    })
    const file = (res.tempFiles || [])[0]
    return file && file.tempFilePath ? file.tempFilePath : null
  } catch (err) {
    if (isCancel(err)) return null
    if (isPrivacyDenied(err)) throw new Error('需要同意隐私协议后才能识别截图')
    throw new Error('选择图片失败')
  }
}

/** 本地临时图片转成 data URL（含 data:image/...;base64, 前缀） */
export function imageToBase64(filePath: string): Promise<string> {
  // Taro H5 下 tempFilePath 本身就是 data URL，直接用
  if (filePath.indexOf('data:') === 0) return Promise.resolve(filePath)
  if (process.env.TARO_ENV === 'h5') return h5ToBase64(filePath)
  return miniToBase64(filePath)
}

function miniToBase64(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    Taro.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res) => {
        const data = typeof res.data === 'string' ? res.data : ''
        if (!data) {
          reject(new Error('读取图片失败'))
          return
        }
        resolve(`data:${mimeOf(filePath)};base64,${data}`)
      },
      fail: () => reject(new Error('读取图片失败'))
    })
  })
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result === 'string') {
        resolve(result)
        return
      }
      reject(new Error('读取图片失败'))
    }
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

async function h5ToBase64(filePath: string): Promise<string> {
  const res = await fetch(filePath)
  if (!res.ok) throw new Error('读取图片失败')
  return blobToDataUrl(await res.blob())
}

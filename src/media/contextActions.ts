/** 时间线与预览窗口共用图片复制、媒体链接和系统另存操作。 */
import { Copy, Download, Link2 } from 'lucide-react'
import type { Actions } from '@/components/ui/ActionMenu'
import { fetchMediaImage, saveMedia } from '@/protocol'

/** 从原始图像字节生成 PNG，不截取缩放后的预览画面。 */
async function clipboardPng(url: string) {
  const bytes = await fetchMediaImage(url)
  const image = await createImageBitmap(new Blob([bytes]))
  try {
    if (image.width * image.height > 40_000_000) {
      throw new Error('图片过大')
    }
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('无法复制图片')
    }
    context.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法转换图片')), 'image/png')
    })
  } finally {
    image.close()
  }
}

/** 在用户点击时立即申请剪贴板写入，图片解码通过 Promise 延后。 */
export function mediaActions(url: string, video: boolean): Actions {
  const label = video ? '视频' : '图片'
  const actions: Actions = []
  if (!video) {
    actions.push({
      label: '复制图片', icon: Copy, pending: '正在复制图片…', success: '已复制图片',
      run: () => navigator.clipboard.write([new ClipboardItem({ 'image/png': clipboardPng(url) })]),
    })
  }
  actions.push(
    { label: '复制' + label + '链接', icon: Link2, run: () => navigator.clipboard.writeText(url), success: '已复制链接' },
    { label: label + '另存为…', icon: Download, run: () => saveMedia(url, video), pending: '正在保存' + label + '…', success: '已保存' },
  )
  return actions
}

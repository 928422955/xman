/** 读取桌面外观偏好，未设置或值无效时跟随系统。 */
export function readTheme() {
  const saved = localStorage.getItem('xman-theme')
  if (saved === 'light' || saved === 'dark') {
    return saved
  }
  return 'system' as const
}

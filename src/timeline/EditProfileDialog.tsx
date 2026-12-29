/** 个人资料页内的编辑弹窗，保存昵称、简介、位置和网站。 */
import { useEffect, useState, type FormEvent } from 'react'
import * as DialogPrimitive from '@animate-ui/react/primitives/radix-ui/dialog'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { X } from '@/components/animate-ui/icons/x'
import { Tip } from '@/components/ui/tooltip'
import { ProtocolError, updateProfile, type Author, type Profile } from '@/protocol'

interface EditProfileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: Author
  profile?: Profile | null
  onSaved: (values: Partial<Profile>) => void
  onOpenExternal: () => void
  onDisconnect?: (expired: boolean) => void
}

/** 补齐协议前缀并格式化为展示标签和可提交地址，非法地址返回空。 */
function normalizeWebsite(raw: string) {
  const value = raw.trim()
  if (!value) {
    return { label: '', url: '' }
  }
  const withScheme = /^https?:\/\//i.test(value) ? value : 'https://' + value
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    const trimmed = parsed.toString().replace(/\/$/, '')
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    return { label: parsed.hostname + path, url: trimmed }
  } catch {
    return null
  }
}

/** 编辑弹窗只在打开时读取当前资料，保存成功后把新资料交回个人页。 */
export function EditProfileDialog({
  open,
  onOpenChange,
  user,
  profile,
  onSaved,
  onOpenExternal,
  onDisconnect,
}: EditProfileDialogProps) {
  const [name, setName] = useState(user.name)
  const [bio, setBio] = useState('')
  const [location, setLocation] = useState('')
  const [website, setWebsite] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) {
      return
    }
    setName(user.name)
    setBio(profile?.bio ?? '')
    setLocation(profile?.location ?? '')
    setWebsite(profile?.website_url || profile?.website || '')
    setSaving(false)
    setError('')
  }, [open, user.name, profile?.bio, profile?.location, profile?.website_url, profile?.website])

  const canSave = name.trim().length > 0
    && name.length <= 50
    && bio.length <= 160
    && location.length <= 30
    && website.length <= 100
    && !saving

  /** 校验并提交资料文本，成功后关闭弹窗并刷新个人页资料。 */
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave) {
      return
    }
    const target = normalizeWebsite(website)
    if (!target) {
      setError('请输入有效的网站地址')
      return
    }
    setSaving(true)
    setError('')
    try {
      const nextName = name.trim()
      const nextBio = bio.trim()
      const nextLocation = location.trim()
      await updateProfile({
        name: nextName,
        bio: nextBio,
        location: nextLocation,
        url: target.url,
      })
      onSaved({
        name: nextName,
        bio: nextBio,
        location: nextLocation,
        website: target.label,
        website_url: target.url,
      })
      onOpenChange(false)
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setError(reason instanceof ProtocolError && reason.message || '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="compose-overlay" />
        <DialogPrimitive.Content className="profile-edit" aria-describedby={undefined}>
          <div className="profile-edit-head">
            <DialogPrimitive.Title className="profile-edit-title">编辑资料</DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Tip label="关闭" side="top">
                <IconButton className="compose-close" aria-label="关闭">
                  <X size={13} animateOnHover />
                </IconButton>
              </Tip>
            </DialogPrimitive.Close>
          </div>
          <form className="profile-edit-form" onSubmit={save}>
            <label className="profile-edit-field">
              <span className="profile-edit-label">
                <span>名称</span>
                <span>{name.length}/50</span>
              </span>
              <input
                value={name}
                maxLength={50}
                autoComplete="off"
                onChange={event => setName(event.target.value)}
              />
            </label>
            <label className="profile-edit-field">
              <span className="profile-edit-label">
                <span>简介</span>
                <span>{bio.length}/160</span>
              </span>
              <textarea
                value={bio}
                rows={3}
                maxLength={160}
                placeholder="介绍一下自己"
                onChange={event => setBio(event.target.value)}
              />
            </label>
            <label className="profile-edit-field">
              <span className="profile-edit-label">
                <span>位置</span>
                <span>{location.length}/30</span>
              </span>
              <input
                value={location}
                maxLength={30}
                autoComplete="off"
                placeholder="城市或地区"
                onChange={event => setLocation(event.target.value)}
              />
            </label>
            <label className="profile-edit-field">
              <span className="profile-edit-label">
                <span>网站</span>
                <span>{website.length}/100</span>
              </span>
              <input
                value={website}
                maxLength={100}
                autoComplete="off"
                placeholder="https://example.com"
                onChange={event => setWebsite(event.target.value)}
              />
            </label>
            <p className="profile-edit-hint">头像和横幅请通过 x.com 设置更换。</p>
            {error && <p className="compose-error" role="alert">{error}</p>}
            <div className="profile-edit-foot">
              <Button type="button" className="profile-action" onClick={onOpenExternal}>
                在 x.com 编辑
              </Button>
              <div className="profile-edit-actions">
                <DialogPrimitive.Close asChild>
                  <Button type="button" className="profile-action">取消</Button>
                </DialogPrimitive.Close>
                <Button type="submit" className="profile-action is-primary" disabled={!canSave}>
                  {saving && <LoaderCircle size={13} animate />}
                  保存
                </Button>
              </div>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

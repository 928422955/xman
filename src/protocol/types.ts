/** XMan 桌面命令的入参、返回值、登录事件与关注流数据。 */
import type { Channel } from '@tauri-apps/api/core'

import type { ConnectionKind, ConnectionsResult, TimelineResult } from './models'
import type { MediaItemPayload, MediaPayload } from './media'
import type { NotificationFilter, ReadingTarget } from './reading'

export type LoginKind = 'web' | 'authorized'
export type LoginPhase = 'loading' | 'ready' | 'browser' | 'confirming'
export type LoginProgress = { phase: LoginPhase } | { phase: 'error'; message: string }
export interface TranslationResult { text: string; source: string }
export type ReactionKind = 'like' | 'repost' | 'bookmark'
export interface ReactionResult { state: 'ok' | 'clicked'; active: boolean; count?: number | null }
export interface ComposeResult { id: string }
export interface UploadMediaResult { id: string }
export type RelationshipAction = 'follow' | 'mute' | 'block'
export interface RelationshipResult { state: 'ok'; active: boolean }

export interface Commands {
  window_shortcut: { input: undefined; output: string | null }
  set_window_shortcut: { input: { value: string | null }; output: string | null }
  user_storage: {
    input: {
      userId: string
      table: 'feed' | 'history' | 'connections' | 'translation' | 'draft'
      key: string
      operation: { action: 'read' | 'delete' } | { action: 'write'; value: unknown }
    }
    output: unknown
  }
  check_update: { input: undefined; output: { version: string; ready: boolean } | { releases: string } | null }
  download_update: { input: { progress: Channel<number> }; output: void }
  install_update: { input: undefined; output: void }
  connected: { input: { resumeWeb: boolean }; output: LoginKind | null }
  connect: { input: { clientId: string; progress: Channel<string> }; output: LoginKind }
  cancel_login: { input: undefined; output: void }
  switch_login: { input: { browser: boolean }; output: void }
  reload_login: { input: undefined; output: void }
  disconnect: { input: undefined; output: void }
  timeline: { input: { source: ReadingTarget; cursor: string | null }; output: TimelineResult }
  connections: { input: { username: string; kind: ConnectionKind; cursor: string | null }; output: ConnectionsResult }
  react: { input: { postId: string; action: ReactionKind; active: boolean }; output: ReactionResult }
  compose: { input: { text: string; replyTo?: string; quoteUrl?: string; mediaIds?: string[] }; output: ComposeResult }
  delete_post: { input: { postId: string }; output: { state: string } }
  pin_post: { input: { postId: string; pinned: boolean }; output: { state: string; active: boolean } }
  upload_media: { input: { mimeType: string; data: string }; output: UploadMediaResult }
  relationship: { input: { userId: string; action: RelationshipAction; active: boolean }; output: RelationshipResult }
  remove_follower: { input: { userId: string }; output: { state: string } }
  update_profile: { input: { name: string; bio: string; location: string; url: string }; output: { state: string } }
  unread_notifications: { input: undefined; output: { count: number } }
  mark_notifications_read: { input: { filter: NotificationFilter; cursor: string }; output: { state: string } }
  open_external: { input: { url: string }; output: void }
  translate: { input: { postId: string; target: 'zh-CN' | 'en' }; output: TranslationResult }
  media_open: { input: { index: number; items: MediaItemPayload[] }; output: void }
  media_state: { input: undefined; output: MediaPayload | null }
  media_close: { input: undefined; output: void }
  media_video: { input: { url: string }; output: ArrayBuffer }
  media_image: { input: { url: string }; output: ArrayBuffer }
  save_media: { input: { url: string; video: boolean }; output: boolean }
}

export type CommandName = keyof Commands
export type Input<Name extends CommandName> = Commands[Name]['input']
export type Output<Name extends CommandName> = Commands[Name]['output']

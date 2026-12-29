/** 个人页按帖子展示媒体缩略图，点击后在独立媒体窗口打开。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Play } from '@/components/animate-ui/icons/play'
import { openMediaWindow } from '@/protocol'
import type { Post } from './posts'
import { mediaItemPayloads } from './posts'

/** 每条帖子只保留一张封面，选择后进入原帖会话。 */
export function MediaGrid({ posts }: { posts: Post[] }) {
  return (
    <div className="mx-auto grid max-w-[670px] grid-cols-3 gap-0.5">
      {posts.map(post => {
        const entries = post.media.flatMap(item => {
          const payload = mediaItemPayloads([item])
          const thumb = item.type === 'photo' ? item.url : (item.preview_image_url ?? item.url)
          if (!payload.length || !thumb) {
            return []
          }
          return [{ item, payload: payload[0], thumb }]
        })
        const cover = entries[0]
        if (!cover) {
          return null
        }
        const video = cover.item.type !== 'photo'
        return (
          <Button
            key={post.id}
            data-media-url={cover.payload.url}
            data-media-video={video}
            className="post-open relative aspect-square overflow-hidden bg-muted"
            tapScale={0.985}
            aria-label={cover.item.alt_text || post.text || (video ? '播放视频' : '查看媒体')}
            onClick={() => {
              void openMediaWindow(entries.map(entry => entry.payload), 0).catch(() => {})
            }}
          >
            <img className="size-full object-cover" loading="lazy" referrerPolicy="no-referrer" src={cover.thumb} alt="" />
            {video && (
              <span className="gallery-play" aria-hidden="true">
                <Play size={15} fill="currentColor" animateOnHover />
              </span>
            )}
            {cover.item.alt_text && (
              <span className="gallery-alt" aria-hidden="true">ALT</span>
            )}
            {entries.length > 1 && (
              <span className="absolute right-2 bottom-2 rounded bg-black/60 px-1.5 text-xs text-white">{entries.length}</span>
            )}
          </Button>
        )
      })}
    </div>
  )
}

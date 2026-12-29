/** 帖子附带的链接卡片，点击后交给站内路由或系统浏览器。 */
import type { LinkCard as LinkCardModel } from '@/protocol'

interface LinkCardProps {
  card: LinkCardModel
  onOpen: (url: string) => void
}

/** 标题、域名和缩略图按可用空间自适应，缺图时保持纯文本卡片。 */
export function LinkCard({ card, onOpen }: LinkCardProps) {
  return (
    <button type="button" className="link-card" data-link={card.url} onClick={() => onOpen(card.url)}>
      <span className="link-card-body">
        <span className="link-card-domain">{card.domain}</span>
        <span className="link-card-title">{card.title}</span>
      </span>
      {card.image_url && (
        <img
          className="link-card-image"
          src={card.image_url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
        />
      )}
    </button>
  )
}

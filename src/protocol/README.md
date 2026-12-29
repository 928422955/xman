# XMan 桌面协议

组件和 Hook 从 `@/protocol` 导入操作及类型。只有 `transport.ts` 发送桌面命令。登录进度通道由 `auth.ts` 管理，业务界面接收 `LoginProgress`。

## 登录

| 操作 | 桌面命令 | 入参 | 成功结果 |
| --- | --- | --- | --- |
| 恢复 | `connected` | `resumeWeb: boolean` | `LoginKind` 或 `null` |
| 登录 | `connect` | `clientId: string`、`progress: Channel<string>` | `LoginKind` |
| 切换登录方式 | `switch_login` | `browser: boolean` | 无 |
| 刷新表单 | `reload_login` | 无 | 无 |
| 取消等待 | `cancel_login` | 无 | 无 |
| 退出 | `disconnect` | 无 | 无 |

`web` 表示由站点页面维护登录状态，`authorized` 表示应用授权。网页登录后的阅读和互动使用该会话的 cookie 直接请求 X 官方网页接口，不再抓取页面 DOM。冷启动恢复标记仅用于决定是否重开登录会话。用户明确退出或站点确认登录过期后清除标记。切换页面和网络错误保留标记。

## 本机与账号数据

- `user_storage` 接收 `userId`、`table`、`key` 和 `operation`。可操作的表仅限 `feed`、`connections`、`history`、`translation`、`draft`，操作为 `read`、`write`、`delete`。主窗口只能访问宿主已确认的当前账号；没有数字 ID 时不读写公共库。
- `window_shortcut` 返回当前全局组合键或 `null`。调用 `set_window_shortcut({ value })` 注册，传入 `null` 解除。只对主窗口开放。
- `media_image({ url })` 返回图片字节，`save_media({ url, video })` 由系统对话框选择保存位置。主窗口和预览窗口均可调用，取消保存返回 `false`。

## 客户端更新

| 操作 | 桌面命令 | 入参 | 成功结果 |
| --- | --- | --- | --- |
| 检查新版 | `check_update` | 无 | 新版 `{ version: string; ready: boolean }`、手动更新 `{ releases: string }` 或无更新 `null` |
| 下载并验签 | `download_update` | `progress: Channel<number>` | 无 |
| 安装并重启 | `install_update` | 无 | 重启应用 |

只有主窗口可以调用。下载进度不代表验签结果；命令成功或检查返回 `ready: true` 后才能提示重启。发布配置见 [发布说明](../../RELEASE.md)。

## 阅读

`readPage(source, cursor)` 调用 `timeline`，返回 `Promise<TimelineResult>`。下表列出网页登录方式可用的阅读目标。应用授权方式沿用已有的关注流。

| 业务 | source.kind | 其他入参 | 客户端入口 |
| --- | --- | --- | --- |
| 首页 | `following` | 无 | 关注 |
| 首页 | `forYou` | 无 | 推荐 |
| 探索 | `explore` | 无 | 顶栏或抽屉探索 |
| 书签 | `bookmarks` | 无 | 侧栏书签 |
| 通知 | `notifications` | `filter` 取 `all`、`priority` 或 `mentions` | 顶栏通知或抽屉 |
| 搜索 | `search` | `query`、`order: 'top'` | 搜索框回车或热门 |
| 搜索 | `search` | `query`、`order: 'latest'` | 最新 |
| 搜索 | `search` | `query`、`order: 'people'` | 用户 |
| 搜索 | `search` | `query`、`order: 'media'` | 媒体 |
| 用户 | `profile` | `username`、`tab: 'posts'` | 作者头像或昵称 |
| 用户 | `profile` | `username`、`tab: 'replies'` | 用户页回复 |
| 用户 | `profile` | `username`、`tab: 'media'` | 用户页媒体 |
| 用户 | `profile` | `username`、`tab: 'likes'` | 本人主页喜欢 |
| 帖子 | `thread` | `username`、`id` | 正文或媒体网格 |

站内搜索在没有关键词时展示最近搜索和探索趋势，允许提前选择分类。输入期间只匹配最近搜索，提交后才读取对应分类。仅支持关注动态的授权方式只能查找已加载的关注帖子。站内地址由 Rust 的 `Resource` 构造，页面无法传入任意网址或脚本。

`readConnections(username, kind, cursor)` 调用 `connections`，`kind` 取 `followers` 或 `following`，返回 `ConnectionsResult`（`account`、`users`、`meta.next_token`）。个人页的关注和粉丝数字直接进入该列表，列表按游标继续读取。

### 返回值

- `account` 为当前账号，窄窗口等情况下可能为空。列表加载结果独立于头像和昵称。
- `profile` 为正在浏览的作者资料。简介和关注数取自页面可见文本，缺失时省略展示。
- `posts.data` 为帖子列表。编号按字符串传递，站点没有展示完整统计时允许 `public_metrics` 为空。
- `posts.data` 中可能出现 `quoted`、`card`、`replying_to`、`pinned` 和 `reposted_by_id`，分别用于引用帖、链接卡片、回复对象提示、置顶状态和转发来源。
- `notifications` 为通知条目，包含图标类型、富文本消息及粗体区间、触发用户、目标帖编号和发布时间；目标帖沿用 `posts.data` 的关联结构。
- `trends` 为探索页趋势、新闻与事件卡片，包含标题、分类、描述、跳转地址、配图和关联话题；趋势来源的帖子仍并入 `posts.data`。
- `posts.includes.users` 与 `posts.includes.media` 通过 `author_id` 和 `media_keys` 关联。作者和帖子均使用站点返回的编号。
- 回复帖携带 `in_reply_to_id`，用于过滤会话中的祖先与旁支，并按回复关系逐层展开。
- `posts.meta.next_token` 为当前目标的续页位置。首屏和刷新传 `null`，续页原样传回上一次的位置。页面位置可能随站点刷新失效。

### 请求生命周期

每个分区保留自己的列表和滚动容器。阅读接口按目标并发请求，切换页面不会取消其他分区的读取。返回缓存页面时无需重新读取。滚动到距底部 320 像素以内时按游标预取一页。失败后保留手动操作。媒体页展示站点接口提供的图片缩略图。

关注和推荐首页每 30 秒在后台读取一次首屏，距上次检查超过 15 秒且窗口重新获得焦点或从后台恢复时补查一次。后台读取通过 `isReading()` 避开正在进行的页面读取，不展示加载状态，失败时保留当前内容。滚动离开顶部后，新帖暂存在内存中并在顶部显示条目数，用户点击后才插入列表；位于顶部时直接插入。

| ProtocolError.code | 界面处理 |
| --- | --- |
| `cancelled` | 忽略被取代的请求 |
| `expired` | 回到登录入口 |
| `cursorLost` | 保留已读列表，提供从首屏刷新的入口 |
| `failed` | 保留当前页面，显示具体错误 |

## 互动

`reactPost(postId, action, active)` 调用 `react`。`action` 支持 `like`、`repost`、`bookmark`，`active` 表示期望的最终状态。桌面端通过 X 网页接口提交对应操作并返回 `{ state, active, count }`；计数缺失时沿用界面乐观值。界面先乐观更新按钮和计数，再以返回值为准，失败时恢复原值并短暂提示。

网页解析同时返回 `liked`、`reposted`、`bookmarked`。`public_metrics` 中各项计数允许为空；界面为回复、转发和喜欢补 0 展示，浏览数缺失时只保留图标。

## 发布、媒体与账号关系

| 操作 | 桌面命令 | 入参 | 成功结果 |
| --- | --- | --- | --- |
| 发布 | `compose` | `text`、`replyTo`、`quoteUrl`、`mediaIds` | `{ id }` |
| 删除 | `delete_post` | `postId` | `{ state }` |
| 置顶 | `pin_post` | `postId`、`pinned` | `{ state, active }` |
| 上传媒体 | `upload_media` | `mimeType`、`data` | `{ id }` |
| 关系操作 | `relationship` | `userId`、`action` 取 `follow`、`mute` 或 `block`、`active` | `{ state, active }` |
| 移除粉丝 | `remove_follower` | `userId` | `{ state }` |
| 编辑资料 | `update_profile` | `name`、`bio`、`location`、`url` | `{ state }` |
| 打开站外链接 | `open_external` | `url` | 无 |

`compose` 支持新帖、回复和引用，`mediaIds` 为 `upload_media` 返回的媒体编号列表，最多 4 个。正文按 X 加权规则校验：链接固定 23，宽字符和表情按 2 计，上限 280。只有媒体或引用帖时可以省略正文，其他情况需要输入内容。

发帖面板的串帖通过顺序调用 `compose` 实现：首条按需附带 `quoteUrl`，后续每条把 `replyTo` 设为上一条返回的 `id`。某条失败时保留已发布进度和已上传媒体编号，重试只继续剩余内容。

`upload_media` 接收 Base64 编码的图片、GIF 或视频，桌面端校验 MIME 和大小后走 X 媒体服务的 INIT、APPEND、FINALIZE 与 STATUS 流程。单个文件上限 80MB。`relationship` 通过当前网页会话提交，结果以站点实际状态为准，界面失败时回滚乐观状态。`remove_follower` 通过 `RemoveFollower` 接口移除粉丝，成功后个人页和粉丝列表同步刷新。

`update_profile` 通过当前网页会话提交昵称、简介、位置和网站，头像与横幅仍由 x.com 设置页处理；失败时界面保留原资料并给出明确错误。

`open_external` 只接受普通 http/https 地址，交给系统默认浏览器打开；站内帖子、主页和话题标签仍由客户端路由处理。

## 翻译

`translateText(postId, target)` 调用 `translate`，`target` 支持 `zh-CN` 和 `en`。桌面端通过当前登录网页会话请求 X 官方翻译接口，读取响应中的 `translation` 和 `sourceLanguage` 返回 `{ text, source }`。界面只对非中文正文展示翻译入口，按帖子编号缓存译文 30 天，失败后可在原位置重试。

## 媒体窗口

宿主维护两个预热媒体窗口，平时隐藏待命，主窗口点击图片或视频时直接复用空闲窗口。

| 操作 | 桌面命令 | 调用窗口 | 入参 | 成功结果 |
| --- | --- | --- | --- | --- |
| 打开媒体 | `media_open` | 主窗口 | `items: MediaItemPayload[]`、`index: number` | 无 |
| 读取当前媒体 | `media_state` | 媒体窗口 | 无 | `MediaPayload` 或 `null` |
| 关闭媒体 | `media_close` | 媒体窗口 | 无 | 无 |

宿主只接受 `pbs.twimg.com` 图片和 `video.twimg.com` 视频地址，并校验数量、类型与尺寸。媒体窗口显示时接收 `media:open` 事件，隐藏时接收 `media:close` 事件；挂载阶段通过 `media_state` 补齐预热期间错过的事件。

### 扩展

新增阅读目标时，同步维护 `reading.ts` 的目标类型、`src-tauri/src/resource.rs` 的地址构造、`src-tauri/src/web_feed.rs` 的变量组装，以及 `src-tauri/src/x_parser.rs` 的响应解析。返回结构集中维护在 `models.ts`。界面复用 `ReadingPage` 和 `useFeed`，目标切换时用独立的组件键隔离数据。

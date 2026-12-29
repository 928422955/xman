<div align="center">
  <img src="./src-tauri/icons/128x128.png" alt="XMan" width="88" height="88" />
  <h1>XMan</h1>
  <p>为小窗口阅读设计的第三方 X 桌面客户端</p>
  <p>
    <a href="https://github.com/928422955/xman/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/928422955/xman?label=Release&color=1989e5&style=flat-square"></a>
    <a href="https://github.com/928422955/xman/actions/workflows/desktop.yml"><img alt="桌面构建" src="https://img.shields.io/github/actions/workflow/status/928422955/xman/desktop.yml?label=Desktop&style=flat-square"></a>
  </p>
  <p><a href="#安装">安装</a> · <a href="#桌面操作">桌面操作</a> · <a href="#本地数据">本地数据</a> · <a href="#开发">开发</a> · <a href="./RELEASE.md">发布指南</a></p>
</div>

XMan 适合放在编辑器旁边。窗口收窄时，顶部导航只保留图标；账号、书签、通知和设置收进抽屉。阅读一条帖子时，可以就地展开多层回复，也可以把图片或视频放到独立窗口，继续浏览时间线。

> XMan 是独立项目，与 X Corp. 无隶属关系。以下介绍以当前源码为准，已发布版本的功能请以 [Releases](https://github.com/928422955/xman/releases) 为准。

## 安装

从 [最新正式版](https://github.com/928422955/xman/releases/latest) 下载对应平台的文件：

| 系统 | 架构 | 下载文件 | 使用方式 |
| --- | --- | --- | --- |
| macOS | Apple Silicon / Intel | `*-universal.dmg` | 将 XMan 拖入「应用程序」 |
| Windows | x64 | `*-x64-setup.exe` | 运行安装程序 |
| Linux | x86_64 | `*-x86_64.AppImage` | 添加执行权限后打开 |

首次使用时在主窗口登录 X。常规网页登录不需要浏览器扩展，也不需要自行注册开发者应用。登录后的时间线、搜索、个人页与媒体预览由客户端绘制。部分功能依赖 X 网页服务，可能受站点调整、网络环境及账号权限影响。

**更新**：打开账号抽屉，选择「检查更新」。下载完成并通过签名验证后，可以自行选择重启时间。从私有仓库时期的 `0.1.0` 升级时，如果遇到仓库权限提示，请从 Releases 手动安装下一版。

## 桌面操作

| 场景 | 操作 |
| --- | --- |
| 看动态 | 切换关注、推荐；离开顶部后，新帖先显示为提示，点击再插入列表 |
| 看讨论 | 点击回复图标原地展开；点击正文进入详情，返回后继续阅读 |
| 搜索 | 空输入时查看历史和趋势，预选热门、最新、用户或媒体，回车提交 |
| 看图与视频 | 独立窗口预览，滚轮缩放图片，多图翻页；右键复制图片、复制链接或另存 |
| 处理内容 | 右键帖子可复制正文、翻译、回复或收藏；选中文字可直接搜索 |
| 发帖 | 支持回复、引用、串帖和媒体附件，自动保存文字草稿 |

### 键盘快捷键

在账号抽屉选择 **全局快捷键**，点击录制区域后按下组合键。窗口在前台时按下会隐藏，切到其他应用后按下会唤回。默认不占用系统快捷键，点「清除」即可解绑。全局快捷键需要桌面环境支持。

以下按键只在应用内生效。macOS 使用 `⌘`，Windows 和 Linux 使用 `Ctrl`。

| 快捷键 | 功能 |
| --- | --- |
| `⌘ / Ctrl` + `B` | 打开或收起账号抽屉 |
| `/` 或 `⌘ / Ctrl` + `F` | 搜索 |
| `⌘ / Ctrl` + `1` 至 `5` | 首页、搜索、通知、书签、我的主页 |
| `⌘ / Ctrl` + `N` | 发帖 |
| `⌘ / Ctrl` + `R` | 刷新当前页面 |
| `J` / `K` | 聚焦下一条 / 上一条帖子 |
| `.` | 回到顶部并查看新帖 |
| `Esc` | 返回上一层或关闭预览 |

## 本地数据

账号数据按数字用户 ID 分库，位置为应用本地数据目录下的 `accounts/<用户 ID>/xman.sqlite3`。数据库保存帖子、列表顺序、分页游标、搜索历史、关系缓存、译文和文字草稿。登录网页的站点存储由系统 WebView 管理，不写入业务数据库。

- 搜索历史保留最近 12 条，可以逐条删除或清空。清除历史不会同时删除已缓存的搜索结果。
- 列表与关系缓存有效期为 7 天，译文为 30 天。草稿不按缓存周期过期。
- 退出登录会释放当前账号的内存状态，**不会删除该账号的数据库**。数据库未单独加密，共用电脑时请注意保护本地系统账号。
- 窗口位置、外观和全局快捷键属于本机设置，不随 X 账号切换。

## 开发

桌面宿主使用 Tauri 2 和 Rust，界面使用 React、TypeScript、Tailwind CSS 与 Animate UI。Vite 提供开发时热更新。

准备 Node.js 24、pnpm 10、Rust stable 和 [Tauri 各平台开发依赖](https://v2.tauri.app/start/prerequisites/)，在仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

只运行 `pnpm dev` 会启动前端服务，不能代替桌面宿主。日常开发无需打包或配置发布签名。

| 目录 | 职责 |
| --- | --- |
| [src/timeline](./src/timeline) | 时间线、搜索、讨论、个人页与发帖 |
| [src/media](./src/media) | 独立媒体窗口、图片查看器与视频控制 |
| [src/protocol](./src/protocol/README.md) | 类型化桌面命令、请求和返回值 |
| [src-tauri/src](./src-tauri/src) | 窗口、登录、网络、系统快捷键和更新 |
| [src-tauri/src/storage](./src-tauri/src/storage) | SQLite 表结构、索引、事务与缓存过期 |

提交问题时请附上系统、应用版本、复现步骤和预期结果。截图与日志请先移除个人信息、验证码及登录凭据。

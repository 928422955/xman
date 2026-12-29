# XMan 发布与更新

日常开发用 `pnpm tauri dev`，前端修改由 Vite 热更新。正式版更新的是完整应用，需要重启一次，不会在阅读或输入时自动退出。

## 首次配置

在仓库根目录执行。使用当前仓库的 GitHub 管理账号登录 `gh`，生成密钥时设置密码，最后一条命令在终端交互输入同一个密码。

```sh
mkdir -p "$HOME/.tauri"
pnpm tauri signer generate -w "$HOME/.tauri/xman.key"
gh variable set TAURI_SIGNING_PUBLIC_KEY < "$HOME/.tauri/xman.key.pub"
gh secret set TAURI_SIGNING_PRIVATE_KEY < "$HOME/.tauri/xman.key"
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
```

密钥只生成一次。把私钥和密码分开备份，不要放进仓库。后续版本沿用同一把密钥，否则旧客户端无法验证新版本。建议限制 `main` 和 `v*` 标签的写入权限。Tauri 更新签名不代替 Apple 公证或 Windows 代码签名。

私有仓库的正式版从应用进程的环境变量 `XMAN_UPDATE_TOKEN` 读取本机授权。使用仅限本仓库、仅有 Contents 读取权限的 GitHub 细粒度令牌，不用签名私钥，也不要写入 Vite 变量。通过桌面图标启动时需要让应用进程继承该变量，仅在终端里设置不会改变已经启动的应用。未配置时仍可登录 GitHub 手动安装。公开仓库构建的版本直接读取公开 Release，不需要令牌。

## 发布版本

1. 修改 `package.json` 的 `version`，使用递增的 `主版本.次版本.修订号`。首版已是 `0.1.0`。
2. 审查并提交变更，推送到 `main`。普通推送和合入主分支的 PR 只执行 TypeScript 检查和 Rust 测试。
3. 在要发布的提交上打标签并单独推送。标签必须与应用版本一致，且提交必须已在 `main` 历史中。

```sh
tag="v$(node -p "require('./package.json').version")"
git tag -a "$tag" -m "XMan $tag"
git push origin "refs/tags/$tag"
```

在 Actions 的 Desktop 流水线查看结果。只有三端产物及签名齐全后才发布 Release 和 `latest.json`。构建失败可重跑失败任务。若上传中断，先检查 Releases 里是否有同名草稿。已发布的版本不覆盖，需要回退时把修复作为更高版本发布。

## 客户端验收

- 首版从 Releases 手动安装：macOS 使用通用 DMG 并复制到应用程序目录，Windows x64 使用安装程序，Linux x64 使用有执行权限的 AppImage。
- 发布更高版本后，打开旧版等待 15 秒，或打开账号抽屉点「检查更新」。应用每 6 小时在前台补查一次。
- 点「下载更新」后收起抽屉，时间线仍可正常使用。完成后点击「重启并更新」。暂不重启时，下一次检查会复用验签通过的缓存。
- 重启后确认抽屉版本号和窗口位置。再次检查应显示「已是最新版本」。网络失败或安装包验签失败时不应退出应用。

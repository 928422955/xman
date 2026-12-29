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

私有仓库的正式版可通过已登录且有仓库读取权限的 GitHub CLI（`gh`）检查并下载更新，不必再配置令牌。macOS 从桌面启动也会查找 Homebrew 的安装目录。没有可用的 CLI 授权时，点击「查看发布页」可在浏览器中登录 GitHub 手动安装。后台检查不会打开浏览器。

公开版本直接读取公开 Release，不依赖 GitHub CLI 或令牌。私有构建也先检查公开地址，无法公开访问时才依次尝试 `XMAN_UPDATE_TOKEN` 和 CLI。令牌只需本仓库的 Contents 读取权限，不要写进应用或 Vite 变量。所有应用内更新均需通过签名验证。旧版 `0.1.0` 不包含此回退逻辑。

## 发布版本

Desktop 流水线仅在推送新的 `v主版本.次版本.修订号` 标签时构建。普通分支推送和 PR 不触发。请在提交前运行 `pnpm exec tsc --noEmit` 和 `cargo test --locked --manifest-path src-tauri/Cargo.toml`。

1. 递增 `package.json` 和 `src-tauri/Cargo.toml` 的版本号，运行 `cargo check --manifest-path src-tauri/Cargo.toml` 同步锁文件。
2. 审查并提交变更，先推送到 `main`。
3. 在要发布的提交上打标签并单独推送。标签必须与 `package.json` 版本一致，且提交必须已在 `main` 历史中。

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

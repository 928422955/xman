/** 以 Git 标签为唯一发布版本，三端签名产物齐全后才生成更新清单。 */
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const tag = process.env.GITHUB_REF_NAME
const repository = process.env.GITHUB_REPOSITORY
if (!repository || !/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(tag)) {
  throw new Error('发布标签必须为 v主版本.次版本.修订号，例如 v0.2.1')
}

const version = tag.slice(1)
const releases = 'https://github.com/' + repository + '/releases'

/** 只改构建副本中 XMan 自身的版本，保持依赖锁定并兼容 Windows 换行。 */
function syncVersion() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const crateVersion = /^(name = "xman"\r?\nversion = ")[^"]+"/m
  for (const file of ['src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']) {
    const source = readFileSync(file, 'utf8')
    if (!crateVersion.test(source)) {
      throw new Error('找不到 XMan 版本：' + file)
    }
    writeFileSync(file, source.replace(crateVersion, (_, prefix) => prefix + version + '"'))
  }
  writeFileSync('package.json', JSON.stringify({ ...pkg, version }, null, 2) + '\n')
}

/** 签名公钥和更新地址只合并进本次发布构建，不改变本地开发配置。 */
function configure() {
  const pubkey = process.env.TAURI_SIGNING_PUBLIC_KEY?.trim()
  if (!pubkey) {
    throw new Error('请先设置 TAURI_SIGNING_PUBLIC_KEY')
  }
  if (!process.env.GITHUB_ENV) {
    throw new Error('仅在 GitHub Actions 构建环境中同步版本')
  }
  syncVersion()
  const config = {
    version,
    bundle: { createUpdaterArtifacts: true },
    plugins: {
      updater: {
        pubkey,
        requireSignedVersion: true,
        endpoints: [releases + '/latest/download/latest.json'],
        windows: { installMode: 'passive' },
      },
    },
  }
  writeFileSync('release-config.json', JSON.stringify(config))
  appendFileSync(process.env.GITHUB_ENV, 'VITE_XMAN_VERSION=' + version + '\n')
}

/** 只收取本次任务的唯一匹配文件，缺包、空文件或重复包都终止发布。 */
function collect(files, suffix, name) {
  const matches = files.filter(file => file.endsWith(suffix))
  if (matches.length !== 1) {
    throw new Error('需要唯一的发布文件：' + suffix)
  }
  const source = join('bundles', matches[0])
  if (!statSync(source).size) {
    throw new Error('发布文件为空：' + source)
  }
  copyFileSync(source, join('release', name))
  return source
}

/** 使用稳定文件名关联签名，两个 macOS 架构共用同一个通用包。 */
function manifest() {
  const files = readdirSync('bundles', { recursive: true })
  const prefix = 'XMan-' + version + '-'
  const platforms = {}
  mkdirSync('release')
  collect(files, '.dmg', prefix + 'universal.dmg')
  for (const [suffix, filename, targets] of [
    ['.app.tar.gz', 'universal.app.tar.gz', ['darwin-aarch64', 'darwin-x86_64']],
    ['.exe', 'x64-setup.exe', ['windows-x86_64']],
    ['.AppImage', 'x86_64.AppImage', ['linux-x86_64']],
  ]) {
    const name = prefix + filename
    const source = collect(files, suffix, name)
    const signature = readFileSync(source + '.sig', 'utf8').trim()
    if (!signature) {
      throw new Error('缺少更新签名：' + source)
    }
    copyFileSync(source + '.sig', join('release', name + '.sig'))
    for (const target of targets) {
      platforms[target] = { url: releases + '/download/' + tag + '/' + name, signature }
    }
  }
  const data = { version, pub_date: new Date().toISOString(), platforms }
  writeFileSync('release/latest.json', JSON.stringify(data, null, 2))
}

switch (process.argv[2]) {
  case 'config':
    configure()
    break
  case 'manifest':
    manifest()
    break
  default:
    throw new Error('请选择 config 或 manifest')
}

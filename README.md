# 微信公众号公开文章归档 Skill

面向**用户已知**的微信公众号文章直链或用户自行保存的页面 HTML，做本地、可校验的归档。它使用一次无登录态公开 GET；成功时保存原始 HTML、正文提取结果、白名单图片与 SHA-256，访问受限时返回清晰状态，不把失败包装成成功。

> 这是“匿名公开请求尝试”，不是“稳定免登录抓取”。没有 Cookie、Token、扫码、浏览器资料、代理、验证码处理或隐藏接口；遇到重定向、登录、验证、`401`、`403`、`429` 或网络异常会停止。

## 适用范围

| 支持 | 不支持 |
| --- | --- |
| 用户明确给出的单篇 `https://mp.weixin.qq.com/...` 链接 | 搜索、发现、枚举或回填账号历史 |
| 用户已保存的本地 HTML 离线导入 | 读取 Cookie、Token、二维码、桌面微信或浏览器 profile |
| 原始 HTML、正文 HTML/Markdown、白名单图片及哈希 | 验证码、访问限制、频率限制或登录机制的绕过 |
| `archived`、`asset_partial`、`needs_manual_browser`、`network_error`、`invalid_input` 等机器可读结果 | 评论、互动数据、音视频、短链自动展开与重定向跟随 |

## 快速开始

要求：Node.js **22.13 或更新版本**。仓库没有运行时依赖。

```sh
git clone https://github.com/remixdawei/wechat-public-article-archive-skill.git
cd wechat-public-article-archive-skill
npm run check
```

### 归档一个已知文章链接

```sh
node skills/wechat-public-article-archive/scripts/wechat-public-archive.mjs ingest \
  --source "SOURCE" \
  --url "https://mp.weixin.qq.com/..." \
  --archive-dir "/absolute/local/archive"
```

### 导入用户保存的 HTML

当上一个命令返回 `needs_manual_browser` 时，由用户在自己的浏览器中保存页面 HTML，再离线导入：

```sh
node skills/wechat-public-article-archive/scripts/wechat-public-archive.mjs ingest \
  --source "SOURCE" \
  --html "/absolute/path/article.html" \
  --captured-url "https://mp.weixin.qq.com/..." \
  --archive-dir "/absolute/local/archive"
```

`--captured-url` 在离线导入时可省略；若省略，内嵌 data-URI 图片仍会保存，远程图片会保留为失败的 manifest 项，而不是被下载。

## 归档结果

每次成功归档会创建一个新的本地目录：

```text
ARCHIVE_ID/
├── original.html       # 原始页面字节
├── content.html        # 提取到的 #js_content HTML
├── content.md          # 标题与纯文本正文
├── metadata.json       # 来源、URL、采集时间、SHA-256
├── assets.json         # 每张图片的来源、哈希、状态与错误码
└── assets/             # 仅允许域名的 PNG/JPEG/GIF/WebP 图片
```

归档目录与文件会尽量以 POSIX `0700` / `0600` 权限写入。`metadata.json` 中的 `status` 是最终事实：

| 状态 | 含义 |
| --- | --- |
| `archived` | HTML、提取结果和允许的图片均已本地保存。 |
| `asset_partial` | 文章已归档，但至少一张图片被拒绝或下载失败；详情在 `assets.json`。 |
| `needs_manual_browser` | 需要用户自己保存 HTML；工具没有尝试绕过访问限制。 |
| `network_error` | 请求未能得到可处理的公开 HTML。 |
| `invalid_input` | 链接、参数或输出目录不符合输入约束。 |

## 访问与数据边界

- 文章链接必须精确匹配 `https://mp.weixin.qq.com`，不接受短链、其他域名、非 443 端口或带用户名/密码的 URL。
- 请求使用手动重定向；任何 3xx 都会停止，而不是访问新地址。
- HTML 最大 8 MiB；最多下载 20 张图片，每张最多 10 MiB。超出数量上限的图片会在 `assets.json` 标为 `skipped` / `asset_limit_reached`，因此结果为 `asset_partial`。
- 图片只允许 `mmbiz.qpic.cn`、`mmbiz.qlogo.cn` 与 `wx.qlogo.cn` 的 HTTPS/443 地址，且不跟随重定向。
- 不将原始 URL、原始 HTML、图片、HAR、Cookie、数据库或归档目录提交到 Git；`.gitignore` 已覆盖常见本地产物。
- 代码的 Apache-2.0 许可不授予文章、图片、商标或其他归档内容的转载、再发布或商业使用权。请自行确认来源、版权、隐私与使用范围。

## 安装为 Codex Skill

复制仓库内的 Skill 目录到本机 Skills 根目录：

```sh
mkdir -p ~/.codex/skills
cp -R skills/wechat-public-article-archive ~/.codex/skills/
```

新的任务中可用 `$wechat-public-article-archive` 触发。Skill 的操作说明位于 [`skills/wechat-public-article-archive/SKILL.md`](skills/wechat-public-article-archive/SKILL.md)。

## 开发与验证

测试仅使用合成 HTML、data-URI 图片和本地 fake transport，不会访问真实公众号链接：

```sh
npm run check
```

覆盖范围包括本地 HTML 导入、验证页、URL 白名单、无 Cookie 的手动重定向请求、图片域名白名单、异常信息脱敏和 CLI 输出。

## 项目说明

- 本项目与腾讯、微信或微信公众平台没有隶属、授权或合作关系。
- `WeChat` / `微信` 及相关商标归其各自权利人所有。
- 发现安全问题请参阅 [`SECURITY.md`](SECURITY.md)；贡献方式见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

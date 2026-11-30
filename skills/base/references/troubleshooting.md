# cfb Troubleshooting

## 先跑 doctor

```bash
cfb doctor --format json
```

按 `data.rows[].check/status/detail` 定位（`status` 为 `ok` / `warn` / `fail`）：

| check | fail / warn 时的常见原因 |
|---|---|
| config | `environment only` 表示没有配置文件，靠环境变量提供 baseUrl + 凭据，这是正常值；`cfb config path` 确认实际路径 |
| server | baseUrl 写错、不是 http/https、或大小写/端口不对；`(cloud)` 标记表示走了 `/wiki` 前缀 |
| auth | `pat` 或 `basic (<用户名>)`；`none` 表示缺凭据。不会打印密钥本身 |
| connection | 401/403 凭据错或无权限；网络不通；`detail` 是服务端原始错误（已去掉尖括号并截断 500 字） |
| space allow-list | `all spaces allowed` / `(empty)` 是 warn 不是错误；某个 `space <KEY>` fail 说明白名单里的空间不存在或无权限访问 |
| download dir | 目录不可写或无法创建；`download` 会失败，其它读取正常 |

## 按错误码/退出码

### `CONFIG` / `USAGE` / exit 2

- 缺 baseUrl：设 `CFB_BASE_URL`，或在配置写 `baseUrl`。
- `baseUrl uses http`：`http://` 必须配 `allowInsecureHttp: true` 或 `CFB_ALLOW_INSECURE_HTTP=true`。
- 缺凭据：`username` + `password`/`passwordEnv`，或 `pat`/`patEnv` 二选一。
- `Environment variable <X> referenced by passwordEnv/patEnv is not set`：指向的变量没设；也可以删掉 `passwordEnv` 换成明文 `password`（注意会落盘）。
- Cloud API token 报 `require username`：给 `username` 填账号邮箱。
- flag 用错命令：`--body` 只对 page、`--offset/--length` 只对 body、`--out/--force` 只对 download、`--text/--space` 只对 search、`--limit` 只对 attachments/comments/comment-attachments/search。
- `--limit` 必须正整数、`--offset` 必须非负整数、`--length` 必须正整数、`--timeout` 必须正整数。
- `--format` 必须是 `auto|table|json|csv|tsv`。
- `search` 同时给 CQL 位置参数和 `--text`，或 `--text` 为空。
- `download` 显式 `--out` 文件已存在且没给 `--force`。
- `config remove-space`：space 不在列表里，或配置是 `"*"` / 未配置 `spaces`。
- 注意：exit 2 且 `--format json` 时错误 envelope 在 **stdout**；table/csv 时在 **stderr**。

### `REJECTED` / exit 3

- `Cannot determine the space of this content...`：命令无法确定内容所属空间，而配置启用了 `spaces` 白名单。这是 fail-closed 设计，不是 bug。
- `Space "<KEY>" is not allowed...`：内容空间不在白名单内。
- 处理办法：让用户确认是否真的需要该空间；不要改代码或用别的方式绕过白名单。

### `HTTP` / exit 1

- **401**：凭据错误或过期。检查来源（env / 配置 / `*.env`），更新后重跑 `doctor`；不要回显密码。
- **403**：账号能登录但无页面/空间权限。不要循环重试，告知用户缺权限。
- **404**：页面 id / 附件 id 不存在，或指向了另一个实例。先用 `search` 确认 id。
- **400**：CQL 语法/字段错误，或 URL 解析出来的页面标识不对；`reason` 里带服务端原文（已去掉尖括号）。
- **5xx / 429**：重试一次；仍失败报告原始 `reason`。
- `Confluence returned non-JSON response`：服务端返回了 HTML（登录页 / SSO 跳转），通常是凭据失效或端点不对；先 `doctor`。

### `CONNECTION` / exit 1

- `fetch failed`、`ECONNREFUSED`、`ENOTFOUND`、`EAI_AGAIN`：内网未连通。先连 VPN/内网，再 `doctor`。
- 目标是 `<base-url>`，必须在内网可达。
- 短链 `/x/...` 必须绝对 URL；跳转后若落到别的 origin 会被拒绝（不会把凭据发给第三方域名）。

### `TIMEOUT` / exit 4

- 默认 30s，覆盖到响应 body 读完；下载超时不会留下半文件。
- 临时调大：`cfb --timeout 60000 ...` 或 `CFB_TIMEOUT_MS=60000 cfb ...`；长期改配置 `timeoutMs`。
- 反复超时先收窄 CQL / 用更小的 body 分块，而不是无限调大超时。

## 结果不符合预期

- **结果在 `data.rows`，不在 `data`** — 这是 cfb 的信封：`columns` + `rows` + `rowCount`，没有 `data.issues` 这类嵌套。
- **`warnings: More results exist beyond the first N...`** — 被 `--limit` 截断；`search` 默认 25，其它列表默认 100，上限 100，且没有翻页参数。收窄查询或加大 `--limit`。
- **`--limit is capped at 100`** — 请求超过 100 会被静默封顶并打 warning，不要以为拿到了全部结果。
- **`page` 里没有正文** — 未加 `--body` 时只返回 `bodyLength`；加 `--body` 或用 `body` 分块。
- **`body` 的 `chunk` 是 XHTML 标签** — storage 格式原文，CLI 不渲染；`totalLength` 是字符数，`hasMore=true` 时用 `offset + length` 继续。
- **`search` 结果少了几条** — 配了 `spaces` 白名单时白名单外结果会被过滤并打 warning。`--space` 不在白名单内会直接 exit 3。
- **URL 报 `Unsupported Confluence URL format`** — 只支持数字 id、`?pageId=ID`、`/spaces/<KEY>/pages/ID/`、`/pages/ID`、`/display/<KEY>/Title`、`/x/<ID>` 短链；裸标题不支持。
- **`comment-attachments` 拿到 0 条** — 评论 id 要从 `comments` 的 `data.rows[].id` 取，不是页面 id。
- **`download` 说没有 `_links.download`** — 附件元数据缺下载链接，重新用 `attachments` 取 id 再试。
- **下载的文件名被改了** — Windows 非法字符被替换为 `_`，超 200 字符被截断，这是安全清洗。

## 配置与凭据

- 发现顺序：`--config` > `$CFB_CONFIG` > `./cfb.config.json` > 用户配置（`%APPDATA%\cfb\config.json` / `~/.config/cfb/config.json`）。
- **在项目目录外运行读不到 `./cfb.config.json`** → 报 `Missing Confluence baseUrl`；用 `--config` 显式指定或设 `CFB_CONFIG`。
- 当前目录的 `.env` 自动加载；`passwordEnv` / `patEnv` 还会从配置文件同目录的 `.env` 兜底读取。
- 环境变量始终压过配置文件（baseUrl / username / password / pat / spaces / timeout / format 等）。
- **不要读取/打印**配置、`.env`、环境变量里的密码或 token；排查认证只看 `doctor` 的 `auth` / `connection` 行。
- Windows `set VAR="value"` 会把引号带进值，导致 baseUrl / 凭据不合法；设置环境变量时不要把引号写进值。

## CLI 不可用

```bash
cfb --version
# command not found:
npm link
# 或直接用绝对路径:
node D:/workspace/tools/confluenceBuddy/dist/cli.js --version
```

源码改动后重新构建：`npm run build`。插件方式安装的 CLI 在插件 `bin/`，启用插件后自动进 PATH。

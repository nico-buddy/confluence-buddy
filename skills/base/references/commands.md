# cfb Command Reference

## 配置与凭据

- 单实例扁平配置，**没有 profiles**。
- 发现顺序：`--config` > `$CFB_CONFIG` > `./cfb.config.json` > 用户配置（Windows `%APPDATA%\cfb\config.json`，其它 `~/.config/cfb/config.json`）。
- 配置文件可省略：只要 `CFB_BASE_URL` + 凭据齐全即可运行。
- 凭据二选一：`username` + `password` / `passwordEnv`，或 `pat` / `patEnv`。`passwordEnv` / `patEnv` 指向的环境变量也可以从**配置文件同目录的 `.env`** 读取。当前目录的 `.env` 由 CLI 自动加载。
- Server/DC PAT 用 `Bearer`；`*.atlassian.net` 默认识别为 Cloud，Cloud API token 用 Basic `email:token`，且**必须同时给 `username`（账号邮箱）**，否则 CONFIG 错误。
- `baseUrl` 必须是合法 http/https URL，不能内嵌用户名密码；`http://` 必须配 `allowInsecureHttp: true`（或 `CFB_ALLOW_INSECURE_HTTP=true`）。
- `spaces` 是空间白名单：省略或 `"*"` 表示全放行；数组表示只允许列出的 key。白名单为空数组等价于禁止所有已知空间；无法确定空间时 fail-closed（exit 3）。
- 环境变量覆盖：`CFB_BASE_URL`、`CFB_USERNAME`、`CFB_PASSWORD`、`CFB_PAT`、`CFB_ALLOW_INSECURE_HTTP`、`CFB_IS_CLOUD`、`CFB_ALLOWED_SPACES`（`*` 或逗号分隔）、`CFB_TIMEOUT_MS`、`CFB_FORMAT`、`CFB_DOWNLOAD_DIR`、`CFB_MAX_ATTACHMENT_BYTES`、`CFB_AUDIT_LOG`、`CFB_MAX_COL_WIDTH`。环境变量优先于配置文件。
- `cfb doctor` 的 `data.rows` 里 `auth` 显示 `pat` 或 `basic (<用户名>)`；`config` 行显示实际配置路径或 `environment only`。

配置样例（占位符，无真实值）：

```json
{
  "baseUrl": "<base-url>",
  "username": "<user>",
  "passwordEnv": "<PASSWORD_ENV>",
  "allowInsecureHttp": false,
  "spaces": ["<KEY>"],
  "timeoutMs": 30000,
  "download": { "dir": "./downloads", "maxBytes": 52428800 },
  "output": { "format": "auto", "maxColWidth": 60 },
  "audit": { "enabled": false, "path": "" }
}
```

默认值：`timeoutMs=30000`、`download.dir=./downloads`（相对配置文件目录）、`download.maxBytes=52428800`（50MB）、`output.format=auto`、`output.maxColWidth=60`、`audit.enabled=false`。

## 页面标识

| 形式 | 例子 |
|---|---|
| 数字 id | `123456` |
| URL 带 `?pageId=` | `...?pageId=123456` |
| Cloud / 新版路径 | `.../spaces/<KEY>/pages/123456/`、`.../wiki/spaces/<KEY>/pages/123456/` |
| 旧版路径 | `.../pages/123456`、`.../display/<KEY>/Title` |
| 短链 | `.../x/<TOKEN>`（必须是绝对 http(s) URL，CLI 会跟随跳转并在同 origin 内解析） |

不支持裸标题，也不支持任意网页 URL（会 USAGE 错误）。附件 id 形如 `att123456`，与页面 id 无关，来自 `attachments` / `comment-attachments` 的输出。

## 命令

所有命令共享：`-c/--config <path>`、`--format auto|table|json|csv|tsv`、`--timeout <ms>`（正整数，覆盖配置 `timeoutMs`）、`--audit-log <path>`、`-v/--verbose`。flag 用错命令会 USAGE 错误（exit 2）。

### `cfb page <id|url> [--body]`

- 接受上表所有页面标识；URL 解析后按 id 或 `space + title` 取页面。
- `--body` 把 storage XHTML 正文放进 `data.rows[0].body`；不加时只有 `bodyLength`。
- `data.rows[0]`：`id / title / type / space / version / updated / bodyLength / url`，加 `--body` 时多一个 `body`。
- `url` 是根据 API `_links.webui` 拼出的页面链接；取不到时为 `NULL`。
- 正文是原始 storage XHTML，不渲染；大正文用 `body` 分块。

### `cfb body <pageId> [--offset N] [--length N]`

- 按字符从 storage XHTML 正文里切一段。`--offset` 非负整数，默认 `0`；`--length` 正整数，默认 `50000`，客户端封顶 `100000`。
- `data.rows[0]`：`pageId / title / version / offset / length / totalLength / totalLines / hasMore / chunk`。
- `length` 是**实际返回长度**（可能小于请求值）；`hasMore=true` 时用 `offset + length` 继续取下一块。
- table 模式直接打印 `chunk` 原文；要看 offset / hasMore / totalLength 用 `--format json`。

### `cfb attachments <pageId> [--limit N]`

- 列页面附件。`--limit` 正整数，默认 `100`，封顶 `100`。
- `data.columns`：`id / title / mediaType / bytes / version / updated / author`。
- 有更多结果时 `warnings` 提示加大 `--limit` 或收窄请求；**没有翻页 offset 参数**。
- 这里拿到的 `data.rows[].id` 就是 `download` 的参数。

### `cfb comments <pageId> [--limit N]`

- 列页面评论。`--limit` 默认 `100`，封顶 `100`。
- `data.rows[]`：`id / author / created / body`（`body` 是 storage XHTML 原文）。
- 有更多结果时同样给 `warnings`，无翻页参数。

### `cfb comment-attachments <commentId> [--limit N]`

- 与 `attachments` 相同的列和输出，但取的是**评论对象**下的附件。`commentId` 从 `comments` 的 `data.rows[].id` 取。
- `--limit` 默认 `100`，封顶 `100`。

### `cfb download <attachmentId> [--out <path>] [--force]`

- 先取附件元数据，再下载内容到磁盘（本地写操作）。
- `--out` 省略：写到 `download.dir`（默认配置文件旁的 `./downloads`），同名文件自动加时间戳后缀。
- `--out` 以 `/` 或 `\` 结尾、或路径已存在且是目录：存入该目录，文件名取附件标题的清洗结果。
- `--out` 指向一个具体文件且已存在：必须加 `--force`，否则 exit 2（`USAGE`）。
- 文件名会替换 Windows 非法字符 `\/:*?"<>|` 为 `_`，最长 200 字符。
- 体积超过 `download.maxBytes`（默认 50MB）报错，不写盘。
- `data.rows[0]`：`attachmentId / title / mediaType / sizeBytes / savedTo / sourceUrl`。
- `sourceUrl` 经同 origin 校验；跨域下载链接会被拒绝。
- 下载成功用 Read 工具读 `data.rows[0].savedTo`，CLI 不返回 base64。

### `cfb search <CQL> [--limit N] [--text <query>] [--space <KEY>]`

- 二选一：位置参数传 CQL，或 `--text` 传文本；同时给会 USAGE 错误。`--text` 不能为空。
- `--text "x" [--space KEY]` 会被构造成 `type=page AND text~"x" AND space="KEY"`；直接给 CQL 时若带 `--space`，会拼成 `(<CQL>) AND space="KEY"`。字符串里的 `\` 和 `"` 会转义。
- `--limit` 默认 `25`，正整数，封顶 `100`。
- `data.rows[]`：`id / type / title / space / version / updated / url`。
- 配了 `spaces` 白名单时，结果会按白名单过滤并给 warning；`--space` 不在白名单内会直接 exit 3。
- 有更多结果时 `warnings` 提示加大 `--limit`；**没有翻页 offset 参数**。
- CQL 由服务端 `/rest/api/content/search` 执行，语义只读。

常用 CQL：

```text
type=page AND space=<KEY>
type=page AND text~"关键词"
text~"关键词" AND space=<KEY>
type=attachment AND space=<KEY>
type=page AND version.when >= "2026-01-01"
```

- `text~` 覆盖标题与正文；中文关键词加引号。
- 不知道 space key 时，先用 `text~` 搜一条，从 `data.rows[].space` 取 key。

### `cfb doctor`

- 检查项（按顺序出现在 `data.rows[]`）：`config`、`server`（带 `(cloud)` 标记）、`auth`、`connection`（当前账号）、`space allow-list`（每个白名单 key 单独一行，或 `all spaces allowed`）、`download dir`（写探针）。
- `data.rows[]`：`check / status / detail`，`status` 为 `ok` / `warn` / `fail`。
- `data.healthy=true` 当且仅当退出码为 0；连接失败会提前返回，后续检查不再执行。
- `space allow-list=all spaces allowed` 或 `(empty)` 是 warn，不是错误；`download dir` 不可写会 exit 1。

### `cfb config <path|remove-space>`

- `cfb config path`：输出 `{ ok:true, command:"config", action:"path", configPath, durationMs }`，message 行为路径。
- `cfb config remove-space <space>`：**本地配置写操作**，从配置的 `spaces` 数组里删除一项，原子写入配置文件。输出 `{ ok:true, command:"config", action:"remove-space", configPath, space, remainingSpaces, durationMs }`。
- `spaces` 为 `"*"` 或未配置时 `remove-space` 报 CONFIG 错误；space 不在列表里也报 CONFIG 错误。
- `config` 不接受 `--limit/--timeout/--offset/--length/--out/--force/--body/--text/--space/--audit-log`；没有配置文件时报 CONFIG 错误。
- `config` 输出不走统一信封（见上）。

## 输出与退出码

成功信封（除 `config` 外）：

```json
{
  "ok": true,
  "command": "page",
  "target": "123456",
  "space": "<KEY>",
  "columns": [{ "name": "id", "type": "STRING" }],
  "rows": [{ "id": "123456", "title": "..." }],
  "rowCount": 1,
  "warnings": ["..."],
  "durationMs": 120
}
```

失败信封：

```json
{ "ok": false, "command": "page", "code": "HTTP", "reason": "Confluence API error (404 Not Found): ...", "durationMs": 40 }
```

| 退出码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | HTTP / 网络错误、`doctor` 检查失败、下载失败 |
| 2 | 用法 / 配置错误（含目标文件已存在且无 `--force`） |
| 3 | 空间白名单拦截（`GuardRejectError` / `REJECTED`） |
| 4 | 超时 |
| 130 | 中断（SIGINT） |

错误码：`REJECTED`（空间白名单）、`TIMEOUT`、`CONNECTION`、`HTTP`、`CONFIG`、`USAGE`、`UNKNOWN`。

`--format`：`auto|table|json|csv|tsv`；`auto` 在 TTY 下为 table，管道为 json。table 模式 `NULL` 显示为 `NULL`，csv/tsv 里空值输出为空字符串。csv/tsv 仅导出 `columns` 指定的列；`body` 的 `raw` 只在 table 模式生效。

## 常用组合

```bash
# 页面 URL → 元数据 → 分块正文
cfb page "<page-url>" --format json
cfb body 123456 --offset 0 --length 50000 --format json

# 搜索 → 读第一个结果
cfb search --text "发布检查清单" --limit 5 --format json
cfb page <data.rows[0].id> --format json

# 附件 → 下载 → 看图
cfb attachments 123456 --format json
cfb download <attachmentId> --out ./downloads/
# 用 Read 工具读 data.rows[0].savedTo

# 体检
cfb doctor --format json
cfb config path
```

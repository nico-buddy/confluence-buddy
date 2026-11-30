---
name: confluence-query-playbook
description: "只读访问 Confluence Server / Data Center：按页面 id 或 URL 读页面元数据与正文、分块读 body、列评论、列页面/评论附件、下载附件到本地、用 CQL 搜索、体检配置与空间白名单。Use this skill when the user asks to read a Confluence page, 看 Confluence 文档/页面/正文, 打开/读取 Confluence 链接, list page comments/attachments, download a Confluence attachment, search Confluence with CQL, 查某个空间下的文档, or check Confluence config/doctor. 所有读取统一走 cfb CLI。Do NOT trigger for Jira, generic web pages, or Confluence write operations."
agent_created: true
---

# Confluence Read Playbook（通用基线）

`cfb` CLI 的**路由层**：决定用哪个命令、页面 URL 怎么解析、正文怎么分块、附件怎么交给 vision。本 skill 不实现 API；所有 Confluence 读取统一走 `cfb`。

> 这是随工具分发的通用说明书，不要在里面写自己的场景。各团队的 Confluence 地址、空间白名单、常用页面不同，写在同目录的 `scenarios/` 里（见文末「本地场景」）。

## ⚠️ 强制前置（gate）

**任何 Confluence 读取任务，先加载本 skill，再走决策树；不要直接抓网页 HTML。**

- 先确认 CLI 可用：`cfb --version`。插件方式安装时 `cfb` 随包分发在插件的 `bin/`，插件启用后自动进 PATH，无需 npm link。若命令丢失，说明插件未启用或 PATH 未刷新；从源码安装时才需要 `npm run build && npm link`。
- 首次使用或环境可疑：`cfb doctor --format json`，看 `data.rows` 里 config / server / auth / connection / space allow-list / download dir 各项状态；`healthy=true` 表示全通过。
- 凭据发现顺序：环境变量 > 配置文件（`passwordEnv` / `patEnv` 指向的环境变量或配置同目录 `.env`）> 配置文件明文。**不要读取或回显任何密码/token**；排查只跑 `doctor`。
- **远端只读**：没有创建/更新/删除页面的命令。但有两个本地写操作：`download` 写本地文件，`config remove-space` 改配置文件。执行前要意识到这两个副作用；不要把它们说成"完全只读"。
- `baseUrl` 为 `http://` 时必须显式允许明文（`allowInsecureHttp: true` / `CFB_ALLOW_INSECURE_HTTP=true`）；凭据会明文传输，不要把内容发到外部网络。

## cfb 调用约定

| 用途 | 命令 |
|---|---|
| 读页面元数据 | `cfb page <idOrUrl> --format json`；要正文加 `--body` |
| 分块读正文 | `cfb body <pageId> --offset 0 --length 20000 --format json` |
| 列页面附件 | `cfb attachments <pageId> --format json` |
| 列评论 | `cfb comments <pageId> --format json` |
| 列评论附件 | `cfb comment-attachments <commentId> --format json` |
| 下载附件 | `cfb download <attachmentId> --out ./downloads/ [--force]` |
| CQL 搜索 | `cfb search 'type=page AND space=<KEY>' --limit 10 --format json` |
| 文本搜索 | `cfb search --text "关键词" --space <KEY> --format json` |
| 环境检查 | `cfb doctor --format json` |
| 配置文件位置 | `cfb config path` |

通用 flag：`--format auto|table|json|csv|tsv`（管道默认 JSON，TTY 默认 table）、`--config <path>`、`--timeout <ms>`、`--audit-log <path>`、`--verbose`。命令专属 flag：`--body`（page）、`--offset/--length`（body）、`--limit`（attachments/comments/comment-attachments/search）、`--text/--space`（search）、`--out/--force`（download）。

`--limit` 会被静默封顶到 100 并打 warning；`--length` 在客户端封顶到 100000。**没有把配置写成文件的命令**；`config remove-space` 是唯一改配置的命令。

## 决策树

```
用户给的是什么?
├── Confluence 页面 URL → 直接 page <url>（支持 ?pageId=ID、/spaces/<KEY>/pages/ID/、
│   /pages/ID、/display/<KEY>/Title、/x/<ID> 短链；短链必须绝对 URL）
├── 数字页面 id → page <id>
│   ├── 只要标题/空间/版本/更新时间 → page（默认不含正文）
│   ├── 要正文 → page --body（小正文一次拿全）
│   ├── 正文太长/被截断 → body <id> --offset N --length N（看 data.rows[0].hasMore/totalLength）
│   ├── 要评论 → comments <id>
│   ├── 要附件 → attachments <id> → 需要文件时 download <attachmentId>
│   └── 评论里的附件 → comments <id> 取评论 id → comment-attachments <id>
├── 关键词/标题 → search --text "关键词" [--space <KEY>]
├── 明确 CQL → search '<CQL>' [--space <KEY>]
├── 列某空间文档 → search 'type=page AND space=<KEY>' --limit 100
├── 附件 id → download <attachmentId>（id 来自 attachments 的 data.rows[].id）
└── 环境/权限问题 → doctor
```

## 输出约定

- 成功 JSON：`{ ok:true, command, target?, space?, columns, rows, rowCount, healthy?, warnings?, durationMs }`。**数据在 `data.rows` 不是 `data`**；`columns` 给出列名与类型，`rowCount` 是本页行数。
- `config` 命令不走上面的信封：JSON 直接是 `{ ok:true, command:"config", action, configPath, ..., durationMs }`。
- 失败 JSON：`{ ok:false, command, code, reason, durationMs }`。
- 错误码：`REJECTED` / `TIMEOUT` / `CONNECTION` / `HTTP` / `CONFIG` / `USAGE` / `UNKNOWN`。
- 退出码：`0` 成功、`1` HTTP/网络、`2` 用法/配置、`3` 被空间白名单拦截、`4` 超时、`130` 中断。
- `warnings` 同时写 stderr 并出现在 JSON 中，属正常（如"还有更多结果"、"--limit 被封顶到 100"）。
- 错误输出位置：`--format json` 时错误 envelope 走 **stdout**；其它格式走 **stderr**。以退出码为准。
- `body` 在 table 模式直接打印原始文本块；要看 offset / hasMore / totalLength 用 `--format json`。

## Common Pitfalls

1. **远端只读，本地有写** — 没有页面/评论的写命令；`download` 会落盘、`config remove-space` 会改配置文件，用户要"删空间白名单"时明确这是配置写操作。
2. **结果在 `data.rows`，不在 `data`** — 与 jirab 的信封不同；不要写 `data.issues` / `data.results` 之类的读取路径。
3. **`--limit` 上限 100** — `attachments` / `comments` / `comment-attachments` 默认 100，`search` 默认 25；出现 `More results exist...` warning 说明有下一页，但没有 `--start` 翻页参数，只能收窄查询或调大 `--limit`（最多 100）。
4. **正文默认不返回** — `page` 不带 `--body` 时只给 `bodyLength`；`--body` 把 storage XHTML 放进 `data.rows[0].body`，可能很大，优先用 `body` 分块。
5. **`body` 的 offset/length 按字符切** — `totalLength` 是字符数，`totalLines` 是换行数；`hasMore=true` 时用 `offset + length` 继续。正文是 storage XHTML，CLI 不渲染。
6. **空间白名单 fail-closed** — 配了 `spaces` 且命令无法确定内容空间时直接 exit 3（`REJECTED`），这是安全设计，不要换方式绕过；`search` 会静默过滤掉白名单外结果并给 warning。
7. **URL 形式有限** — 数字 id、`?pageId=ID`、`/spaces/<KEY>/pages/ID/`、`/pages/ID`、`/display/<KEY>/Title`、`/x/<ID>` 短链；不支持裸标题，不支持任意 URL。短链必须是绝对 http(s) URL。
8. **附件 id 与页面 id 不同** — `download` 的参数来自 `attachments` / `comment-attachments` 输出的 `data.rows[].id`，不是 URL 里的数字。
9. **`--out` 目录 vs 文件** — 以 `/` 或 `\` 结尾、或路径已存在且是目录 → 存进目录并保留清洗后的原文件名；否则视为目标文件。显式文件已存在且无 `--force` → exit 2；默认目录里同名会自动加时间戳后缀。
10. **下载有 50MB 默认上限** — `download.maxBytes` / `CFB_MAX_ATTACHMENT_BYTES`；超限报错，不会写盘。
11. **凭据来源看 doctor** — `auth` 行显示 `pat` 或 `basic (<用户名>)`；不要打印配置文件或环境变量里的密钥。
12. **Cloud 与 Server/DC 都能连** — `*.atlassian.net` 默认走 Cloud `/wiki` 前缀；Cloud API token 需要 `username`（账号邮箱）做 Basic 认证，Server/DC PAT 走 Bearer。

## Examples

```bash
cfb doctor --format json
cfb page 123456 --format json
cfb page "http://<base-url>/display/<KEY>/Release+Notes" --body --format json
cfb body 123456 --offset 0 --length 20000 --format json
cfb body 123456 --offset 20000 --length 20000 --format json
cfb attachments 123456 --format json
cfb comments 123456 --format json
cfb comment-attachments 789012 --format json
cfb download att123456 --out ./downloads/
cfb download att123456 --out ./downloads/report.pdf --force
cfb search 'type=page AND space=<KEY>' --limit 100 --format json
cfb search --text "deployment checklist" --space <KEY> --format json
cfb config path
```

## Related

- 完整命令参数、CQL 速查与信封结构见同目录 `references/`。
- Jira issue 走对应的 jira-query playbook；实时 DB 查询走 db-query playbook。

## 本地场景（可选）

本 skill 的 `scenarios/` 目录用于存放使用者自己的场景，安装和更新都不会覆盖它。

处理请求前：

1. 若 `scenarios/INDEX.md` 存在，读取它并按「触发条件」匹配当前问题；
2. 读取匹配到的场景文件，按其中的约定执行；
3. 目录不存在、索引为空或无匹配时，忽略本节，按上面的通用流程处理。

场景文件与通用说明不一致时，以场景文件为准——它更贴近使用者的实际环境。

维护场景目录（不需要任何额外工具）：

在本 skill 所在目录新建 `scenarios/`，写 `INDEX.md` 登记触发条件与场景文件，再写对应场景文件即可。目录不存在时忽略本节。

注意：从官方 marketplace 安装的插件，其目录由工具托管，插件更新会整体替换。若需要定制内容跨更新保留，请将整个 skill 目录复制到你自己的位置，用 buddy-kit 管理（场景目录在 build/update 时原样保留）。

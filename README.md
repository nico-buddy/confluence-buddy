# confluence-buddy

Read-only Confluence Data Center / Server CLI for humans and AI agents. It talks directly to the Confluence REST API — no MCP gateway or long-running service required.

The command set mirrors the five read tools of `atlassian-confluence-mcp-server` plus the attachment download capability that upstream lacks:

| cfb command | MCP equivalent |
|---|---|
| `page <id\|url>` | `confluence_get_page_by_url` |
| `body <pageId>` | `confluence_get_page_body_chunk` |
| `attachments <pageId>` | `confluence_get_page_attachments` |
| `comments <pageId>` | `confluence_get_page_comments` |
| `comment-attachments <id>` | `confluence_get_comment_attachments` |
| `download <attachmentId>` | `confluence_download_attachment` (local injection) |
| `search <cql>` | `confluence_search` |

## Install

```bash
npm install
npm run build
npm link            # optional: puts `cfb` on PATH
```

## Configure

One Confluence instance, one flat config. Create `cfb.config.json` (see `cfb.config.example.json`):

```json
{
  "baseUrl": "http://confluence.example.com:8090",
  "username": "your.name",
  "passwordEnv": "CFB_PASSWORD",
  "allowInsecureHttp": true,
  "spaces": ["DEV", "DOCS"]
}
```

- `spaces` is an allow-list. Omit it to allow every space. When the allow-list is restricted and a command cannot determine the content's space, it fails closed (exit 3).
- `allowInsecureHttp` must be `true` for `http://` base URLs (credentials travel in plaintext).
- Auth: `username` + `password` / `passwordEnv`, or `pat` / `patEnv`. Server/DC PATs use `Bearer`; Cloud API tokens (`*.atlassian.net`) use Basic `email:token`.
- Config discovery: `--config` > `$CFB_CONFIG` > `./cfb.config.json` > `%APPDATA%\cfb\config.json` / `~/.config/cfb/config.json`. Only flags and environment variables are required — the file itself is optional if you set `CFB_BASE_URL` and credentials.

Environment overrides: `CFB_BASE_URL`, `CFB_USERNAME`, `CFB_PASSWORD`, `CFB_PAT`, `CFB_ALLOW_INSECURE_HTTP`, `CFB_IS_CLOUD`, `CFB_ALLOWED_SPACES` (`*` or CSV), `CFB_TIMEOUT_MS`, `CFB_FORMAT`, `CFB_DOWNLOAD_DIR`, `CFB_MAX_ATTACHMENT_BYTES`, `CFB_AUDIT_LOG`.

## Usage

```bash
cfb doctor

cfb page 123456
cfb page "http://confluence.example.com/display/DEV/Release+Notes" --body

cfb body 123456 --offset 0 --length 20000
cfb attachments 123456
cfb comments 123456
cfb comment-attachments 789012

cfb download att123456
cfb download att123456 --out ./downloads --force

cfb search 'type=page AND space=DEV' --limit 10
cfb search --text "deployment checklist" --space DEV
```

Output formats: `auto|table|json|csv|tsv` (`auto` = table on TTY, JSON when piped). `body` prints raw chunk text in table mode; use `--format json` for offsets/metadata.

Exit codes: `0` ok, `1` HTTP/network, `2` usage/config, `3` blocked by space allow-list, `4` timeout, `130` interrupted.

## Notes

- Read-only: no create/update/delete commands.
- Secrets are never printed.
- Page URLs are accepted as numeric ids, `?pageId=ID`, `/spaces/SPACE/pages/ID/`, `/display/SPACE/Title`, and `/x/ID` tiny links.
- List commands return at most 100 rows. When more results exist, a warning is printed; narrow the query to see the rest.
- Downloads are capped by `download.maxBytes` (default 50 MB) and written to `download.dir` (default `./downloads` next to the config file).

## Install as a Plugin (for AI agents)

The `undefined` CLI ships inside the plugin's root `bin/` directory and is added to PATH automatically when the plugin is enabled — no `npm link` needed. The `undefined` skill is bundled too, so the agent knows which command to use for each scenario.

Plugin packages are built by GitHub Actions (on `v*` tags or manual dispatch) in four formats:

| Target | Manifest |
|---|---|
| WorkBuddy / CodeBuddy | `.codebuddy-plugin/plugin.json` |
| Claude Code | `.claude-plugin/plugin.json` |
| Cursor | `.cursor-plugin/plugin.json` |
| Agent Plugins open standard | `plugin.json` at root |

CI only uploads build artifacts (`buddy-plugin-packages`); it does not push to a marketplace repo. To keep your own scenarios across updates, install via buddy-kit:

```bash
npm install -g github:nico-buddy/buddy-kit
buddy-kit catalog add gh https://github.com/nico-buddy --scan
buddy-kit install confluence-query@gh
buddy-kit scenario path confluence-query   # locate the writable scenarios directory
```

The skill's `scenarios/` directory belongs to you: add `xxx.md` files and register trigger conditions in `INDEX.md`. No need to edit `SKILL.md`, and installs/updates never overwrite it. Release packages only carry empty templates, so your local scenarios are never published.


# AppDimens MCP

**English** · [Português](README.pt-BR.md)

An [MCP](https://modelcontextprotocol.io) server for [AppDimens](https://github.com/bodenberg/appdimens). Any compatible agent (Claude, Codex, Cursor, VS Code, Gemini CLI and others) can discover its tools and use them: calculate responsive sizes, turn a design into code, check the code and read the guides, with nothing else installed.

The numbers come from the same source files as the libraries. The server passes the shared [conformance cases](https://github.com/bodenberg/appdimens/tree/main/conformance), each one through a real tool call.

## Install

It needs Node.js 20 or newer.

> **Not on npm yet.** Until the first release, use [From the source](#from-the-source). The `npx` lines below work after it.

**Claude Code**

```bash
claude mcp add appdimens -- npx -y appdimens-mcp
```

**Codex**

```bash
codex mcp add appdimens -- npx -y appdimens-mcp
```

**Cursor** (`.cursor/mcp.json`), **Claude Desktop** (`claude_desktop_config.json`), **Gemini CLI** (`.gemini/settings.json`), **Windsurf** (`mcp_config.json`) and most others:

```json
{
  "mcpServers": {
    "appdimens": { "command": "npx", "args": ["-y", "appdimens-mcp"] }
  }
}
```

**VS Code** (`.vscode/mcp.json`) is the same with `servers` in place of `mcpServers`.

**Claude Desktop without a terminal**: open the `.mcpb` file of a [release](https://github.com/bodenberg/appdimens-mcp/releases).

### From the source

```bash
git clone https://github.com/bodenberg/appdimens-mcp
cd appdimens-mcp && npm ci && npm run build
claude mcp add appdimens -- node "$PWD/dist/main.mjs"
```

In other clients, use `node` as the command and the full path of `dist/main.mjs` as its argument.

## Use

Ask in your own words:

- "Implement this design in Flutter with AppDimens. It was drawn on 412×917."
- "How large is `16.asdp` on an iPad Pro 11 and on a 1920×1080 TV?"
- "Which of our tablet sizes could we delete?"
- "Write a scaling rule that stops growing at 1.4 times on tablets, and show it on four screens."

| Tool | What it answers |
|---|---|
| `describe_appdimens` | strategies, names, screens, platforms and ready-made custom strategies |
| `calculate_sizes` | any size (`16sdp`, `14assp`, `50spaceW`, `16cdp-brand`) on any screens |
| `convert_design_sizes` | drawn sizes to the numbers and the code of 17 platforms |
| `convert_design_tokens` | token files (W3C/DTCG, Tokens Studio, Style Dictionary, Figma, CSS) to a theme file |
| `compare_tablet_override` | which separate tablet sizes AppDimens makes unnecessary |
| `convert_physical_units` | mm, cm, inches, dp, sp and pixels, and the radius of a circle |
| `fit_size` | the largest size of a range that fits |
| `check_custom_strategies` | custom strategies and formulas: mistakes, and results on screens |
| `check_config` | `appdimens.config.json` and layout intent sheets |
| `check_code` | code sent as text: raw sizes, wrong units, missing imports, obsolete names |
| `check_project_files` | the same on files of the project * |
| `inspect_project` | libraries, design files and likely base screen of a project * |
| `search_docs`, `read_doc` | the guides, the 21 platform and workflow skills, and the schemas |

\* Only when a folder is allowed, see below.

There are also four prompts (`implement_design`, `apply_to_existing_code`, `create_screen`, `create_custom_strategy`), and the guides, schemas and skills as resources.

## What it can read

Every tool only reads. The server writes nothing, sends nothing anywhere and needs no key.

`check_project_files` and `inspect_project` answer only about files inside the allowed folders, even when a link leads elsewhere. By default that is the folder the agent starts the server in, but never your home folder or the root of the disk. To choose, add folders at the end of the arguments:

```json
"args": ["-y", "appdimens-mcp", "/path/to/project"]
```

`--no-files` removes these two tools.

## Over HTTP

```bash
npx -y appdimens-mcp --http --port 3333
```

Serves `http://127.0.0.1:3333/mcp`, only to this computer and without the file tools unless you name folders. To serve others, put it behind a proxy with HTTPS and access control, and say the name they use: `--host 0.0.0.0 --allowed-host mcp.example.com`. The server itself has no login. `/health` answers whether it is up.

## Development

[CONTRIBUTING.md](CONTRIBUTING.md) explains the parts, the tests and how to update the formulas. Security problems: [SECURITY.md](SECURITY.md).

## License

[Apache 2.0](LICENSE)

# AppDimens MCP

[English](README.md) · **Português**

Um servidor [MCP](https://modelcontextprotocol.io) para o [AppDimens](https://github.com/bodenberg/appdimens). Qualquer agente compatível (Claude, Codex, Cursor, VS Code, Gemini CLI e outros) descobre as ferramentas e as usa: calcula tamanhos responsivos, transforma um design em código, confere o código e lê os guias, sem mais nada instalado.

Os números vêm dos mesmos arquivos-fonte das bibliotecas. O servidor passa nos [casos de conformidade](https://github.com/bodenberg/appdimens/tree/main/conformance) compartilhados, cada um por uma chamada de ferramenta real.

## Instalação

Precisa do Node.js 20 ou mais novo.

> **Ainda não está no npm.** Até a primeira versão ser publicada, use [Pelo código-fonte](#pelo-código-fonte). As linhas com `npx` abaixo funcionam depois disso.

**Claude Code**

```bash
claude mcp add appdimens -- npx -y appdimens-mcp
```

**Codex**

```bash
codex mcp add appdimens -- npx -y appdimens-mcp
```

**Cursor** (`.cursor/mcp.json`), **Claude Desktop** (`claude_desktop_config.json`), **Gemini CLI** (`.gemini/settings.json`), **Windsurf** (`mcp_config.json`) e a maioria dos outros:

```json
{
  "mcpServers": {
    "appdimens": { "command": "npx", "args": ["-y", "appdimens-mcp"] }
  }
}
```

No **VS Code** (`.vscode/mcp.json`) é igual, com `servers` no lugar de `mcpServers`.

**Claude Desktop sem terminal**: abra o arquivo `.mcpb` de uma [versão publicada](https://github.com/bodenberg/appdimens-mcp/releases).

### Pelo código-fonte

```bash
git clone https://github.com/bodenberg/appdimens-mcp
cd appdimens-mcp && npm ci && npm run build
claude mcp add appdimens -- node "$PWD/dist/main.mjs"
```

Em outros clientes, use `node` como comando e o caminho completo de `dist/main.mjs` como argumento.

## Uso

Peça com as suas palavras:

- "Implemente este design em Flutter com o AppDimens. Ele foi desenhado em 412×917."
- "Que tamanho tem `16.asdp` em um iPad Pro 11 e em uma TV 1920×1080?"
- "Quais dos nossos tamanhos de tablet podemos apagar?"
- "Escreva uma regra de escala que pare de crescer em 1,4 vez nos tablets e mostre em quatro telas."

| Ferramenta | O que responde |
|---|---|
| `describe_appdimens` | estratégias, nomes, telas, plataformas e estratégias personalizadas prontas |
| `calculate_sizes` | qualquer tamanho (`16sdp`, `14assp`, `50spaceW`, `16cdp-brand`) em quaisquer telas |
| `convert_design_sizes` | tamanhos desenhados para os números e o código de 17 plataformas |
| `convert_design_tokens` | arquivos de tokens (W3C/DTCG, Tokens Studio, Style Dictionary, Figma, CSS) para um arquivo de tema |
| `compare_tablet_override` | quais tamanhos separados para tablet o AppDimens torna desnecessários |
| `convert_physical_units` | mm, cm, polegadas, dp, sp e pixels, e o raio de um círculo |
| `fit_size` | o maior tamanho de um intervalo que cabe |
| `check_custom_strategies` | estratégias personalizadas e fórmulas: erros e resultados em telas |
| `check_config` | `appdimens.config.json` e fichas de intenção de layout |
| `check_code` | código enviado como texto: tamanhos fixos, unidades erradas, imports ausentes, nomes antigos |
| `check_project_files` | o mesmo em arquivos do projeto * |
| `inspect_project` | bibliotecas, arquivos de design e provável tela base de um projeto * |
| `search_docs`, `read_doc` | os guias, as 21 skills de plataformas e fluxos, e os esquemas |

\* Só quando há uma pasta permitida, veja abaixo.

Há também quatro prompts (`implement_design`, `apply_to_existing_code`, `create_screen`, `create_custom_strategy`), e os guias, esquemas e skills como recursos.

## O que ele pode ler

Todas as ferramentas só leem. O servidor não grava nada, não envia nada para lugar nenhum e não precisa de chave.

`check_project_files` e `inspect_project` só respondem sobre arquivos dentro das pastas permitidas, mesmo que um link leve a outro lugar. Por padrão, é a pasta em que o agente inicia o servidor, mas nunca a sua pasta pessoal nem a raiz do disco. Para escolher, coloque as pastas no fim dos argumentos:

```json
"args": ["-y", "appdimens-mcp", "/caminho/do/projeto"]
```

`--no-files` remove essas duas ferramentas.

## Por HTTP

```bash
npx -y appdimens-mcp --http --port 3333
```

Atende em `http://127.0.0.1:3333/mcp`, só para este computador e sem as ferramentas de arquivos, a menos que você indique pastas. Para atender outros, coloque atrás de um proxy com HTTPS e controle de acesso, e diga o nome que eles usam: `--host 0.0.0.0 --allowed-host mcp.example.com`. O servidor em si não tem login. `/health` responde se ele está no ar.

## Desenvolvimento

O [CONTRIBUTING.md](CONTRIBUTING.md) explica as partes, os testes e como atualizar as fórmulas. Problemas de segurança: [SECURITY.md](SECURITY.md).

## Licença

[Apache 2.0](LICENSE)

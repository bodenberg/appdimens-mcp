# Contributing

```bash
npm ci
npm run check         # types, build and tests, with real clients over stdio and HTTP
npm run conformance   # the shared AppDimens cases through tool calls (needs Python 3 and git)
npm run bundle        # build/appdimens-mcp-<version>.mcpb
npx @modelcontextprotocol/inspector node dist/main.mjs   # try the tools by hand
```

## Parts

| Path | What it is |
|---|---|
| `src/server.ts` | the tools, resources and prompts |
| `src/engine.ts`, `src/platforms.ts`, `src/screens.ts` | sizes, code of each platform, screens |
| `src/project.ts` | code checks and everything that touches files |
| `src/docs.ts` | list, search and reading of the guides |
| `src/main.ts`, `src/http.ts` | the command and the HTTP server |
| `vendor/` | copies from the other repositories, never edited here |

## Formulas, checks and guides

They belong to `appdimens-web`, `appdimens-plugin`, `appdimens-skills` and the `appdimens` hub. To update them, change the commits in `scripts/pins.mjs`, run `npm run sync`, then `npm run check` and `npm run conformance`. CI fails if `vendor/` is not exactly those commits.

Two of the 15 347 conformance cases are reported as not supported: they combine a side with an inverter of another side, which the reference ignores and no AppDimens name can write.

## Release

1. Set the version in `package.json` (`npm version --no-git-tag-version`), `server.json` (two places) and `CHANGELOG.md`, and merge.
2. Create the tag `v<version>` on `main`. `release.yml` checks everything again, publishes to npm and to the MCP Registry, and attaches the `.mcpb` to the GitHub release.

There is no key to keep: npm trusts the workflow, and the MCP Registry trusts the owner of the repository.

npm can only trust a workflow for a package that exists, so the owner publishes the first version once: `npm ci`, `npm login` and `npm publish --access public` in a checkout of `main`. Then, on npmjs.com, package `appdimens-mcp`, Settings, Trusted publishing: GitHub Actions, user `bodenberg`, repository `appdimens-mcp`, workflow `release.yml`, "npm publish" allowed. npm drops a configuration that is not used within two days, so add it right before the next release. The tag of the first version can be pushed after its manual publication: the workflow skips npm and does the rest.

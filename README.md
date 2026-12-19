# paseo-icode

Connect the locally installed `icode` CLI (iCode) to Paseo as an agent provider through ACP.

The plugin launches `icode acp` through Paseo's ACP adapter, registers the `icode` provider, and bridges iCode's sessions, models, approval modes, and tool output into Paseo.

## Features

- **Models** — Discovers available models from the iCode agent (`_profiles/models/list`), reads the active model from iCode settings (`_settings/options`), and switches models in a running session via `session/set_model`.
- **Approval modes** — Exposes iCode's `manual`, `auto`, and `bypass` modes with matching Paseo permission/color tiers:
  - `manual` — safe permissions
  - `auto` — moderate permissions
  - `bypass` — dangerous permissions, unattended
- **Reasoning and tool calls** — Maps iCode's ACP reasoning and tool calls; shell (`execute`) tool calls are parsed into structured `shell` details with command, cwd, output, and exit code (extracted from iCode's trailing `[exit_code: N]` marker).
- **Usage updates** — iCode's usage and token updates are surfaced through Paseo's ACP adapter.
- **Session restore** — Tracks native iCode session IDs from `_chrys/runtime_update` and `_chrys/session_restored` notifications and restores the saved model profile on resume.
- **Version reporting** — Provider settings report the installed CLI version by running `icode --version`, or show that the CLI is not installed.

## Requirements

- **Paseo `>= 0.22.0`** (declared in `paseo-plugin.json`).
- **iCode CLI** installed and available on `PATH` on the machine running the Paseo daemon (the plugin launches `icode acp`). Alternatively, configure a provider command override in Paseo settings.
- **Node.js and npm** are only needed for development and typechecking.

## Installation

Install the plugin from this GitHub repository:

```sh
paseo plugin install github:DawningW/paseo-icode --ref master
```

You can also pass the repository URL directly:

```sh
paseo plugin install https://github.com/DawningW/paseo-icode --ref master
```

After installation, select **iCode** as the provider when creating an agent session in Paseo. If the `icode` CLI is not on the daemon's `PATH`, set a command override in the provider settings.

## Usage

1. Make sure `icode` is installed on the daemon machine and runnable (`icode acp` starts the ACP server).
2. Install the plugin as shown above.
3. Create a workspace/agent in Paseo and choose **iCode** as the provider.
4. Pick a model and approval mode (`manual`, `auto`, or `bypass`) in the composer.
5. Existing iCode sessions resume with their model profile restored.

## Development

```sh
npm install
npm run typecheck
```

TypeScript sources are checked with `tsc --noEmit` using the configuration in `tsconfig.json`. The plugin itself is served from TypeScript source; there is no build step.

### Project structure

```text
paseo-icode/
├── paseo-plugin.json     # Plugin manifest (id, name, requirements: Paseo >= 0.22.0)
├── package.json          # Scripts and dev dependencies (@getpaseo/plugin, zod, typescript)
├── tsconfig.json         # TypeScript config (strict, noEmit)
├── OVERVIEW.md           # Short plugin overview
├── icon.svg              # Provider icon
├── index.server.ts       # Server entry point: registers the iCode provider
└── server/
    └── provider.ts       # iCode ACP provider definition and transformer
```

## License

[MIT](./LICENSE) © 2026 Chen Wu

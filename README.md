# paseo-icode

通过 ACP 将本机安装的 `icode` CLI（iCode）作为 agent provider 接入 Paseo。

本插件通过 Paseo 的 ACP 适配器启动 `icode acp`，注册 `icode` provider，并将 iCode 的会话、模型、审批模式和工具输出接入 Paseo。

## 功能特性

- **模型** — 从 iCode agent 发现可用模型（`_profiles/models/list`），从 iCode 设置读取当前模型（`_settings/options`），并通过 `session/set_model` 在运行中的会话里切换模型。
- **审批模式** — 暴露 iCode 的 `manual`、`auto`、`bypass` 模式，并映射到 Paseo 对应的权限/颜色等级：
  - `manual` — 安全权限
  - `auto` — 中等权限
  - `bypass` — 危险权限，无人值守
- **思考过程与工具调用** — 映射 iCode 的 ACP 思考过程和工具调用；shell（`execute`）工具调用会被解析为结构化的 `shell` 详情，包含命令、cwd、输出和退出码（从 iCode 末尾的 `[exit_code: N]` 标记提取）。
- **用量更新** — 通过 Paseo 的 ACP 适配器呈现 iCode 的用量和 token 更新。
- **会话恢复** — 跟踪 `_chrys/runtime_update` 和 `_chrys/session_restored` 通知中的原生 iCode 会话 ID，并在恢复会话时还原已保存的模型配置。
- **会话导入** — 在 Paseo 的导入会话界面中选择 iCode，即可导入已有的 iCode 会话：
  - workspace 内的导入列表通过 iCode 的 ACP `session/list` 按 cwd 获取；
  - 全局导入列表（未指定 cwd，例如开启“Show all”或从无 workspace 入口打开）由插件扫描 iCode 本地会话存储生成，只列出工作目录仍然存在的聊天会话；
  - 扫描路径默认为 iCode 配置目录下的 `sessions/`，支持通过 `CHRYS_SESSION_ROOT_DIR` 环境变量或 iCode `settings.yaml` 中的 `storage.session_root_dir` 覆盖；
  - 插件 provider handle 中若使用短 session ID，会自动匹配并归一化为完整 UUID，确保历史消息正常回放。
- **版本信息** — provider 设置中通过运行 `icode --version` 报告已安装的 CLI 版本，CLI 未安装时也会给出提示。

## 环境要求

- **Paseo `>= 0.22.0`**（已在 `paseo-plugin.json` 中声明）。
- **iCode CLI** 已安装，并且在运行 Paseo daemon 的机器上位于 `PATH` 中（插件会启动 `icode acp`）。也可以在 Paseo 设置中配置 provider 命令覆盖。
- **Node.js 和 npm** 仅在开发和类型检查时需要。

## 安装

从本 GitHub 仓库安装插件：

```sh
paseo plugin install github:DawningW/paseo-icode --ref master
```

也可以直接传入仓库 URL：

```sh
paseo plugin install https://github.com/DawningW/paseo-icode --ref master
```

安装完成后，在 Paseo 中创建 agent 会话时选择 **iCode** 作为 provider。如果 `icode` CLI 不在 daemon 的 `PATH` 中，请在 provider 设置中指定命令覆盖。

## 使用方法

1. 确保 daemon 所在机器已安装 `icode` 且可运行（`icode acp` 启动 ACP 服务）。
2. 按上面的方式安装插件。
3. 在 Paseo 中创建 workspace/agent，并选择 **iCode** 作为 provider。
4. 在输入框中挑选模型和审批模式（`manual`、`auto` 或 `bypass`）。
5. 已有的 iCode 会话恢复时会还原其模型配置。

## 导入已有 iCode 会话

Paseo `>= 0.22.0` 原生提供“导入会话”功能：

1. 在导入会话界面中选择 **iCode**。
2. 从列表中选择要导入的 iCode 会话；列表中会显示标题、工作目录和最近活动时间。
3. 导入后，Paseo 会回放该会话的历史消息，并继续使用对应的 iCode 会话。

说明：

- 通过导入界面或 daemon 导入接口传入的 provider handle 应为 `plugin:` 格式，例如：

  ```text
  plugin:{"version":1,"data":{"sessionId":"04367a1d-e9cc-4770-ac42-5793d21f679d"}}
  ```

- 插件会自动将 handle 中不完整的短 session ID 归一化为对应的完整 UUID。
- 由于 Paseo 宿主对插件 provider handle 的格式校验，CLI 命令 `paseo import <原始会话ID> --provider icode` 直接传入原始 ID 会被宿主拒绝；请使用导入界面，或传入上述 `plugin:` 格式的 handle。
- 全局导入列表只包含工作目录仍然存在的聊天会话；工作目录已不存在的旧会话不会出现，避免导入失败。

## 开发

```sh
npm install
npm run typecheck
```

TypeScript 源码通过 `tsconfig.json` 中的配置使用 `tsc --noEmit` 检查。插件直接以 TypeScript 源码运行，没有构建步骤。

### 项目结构

```text
paseo-icode/
├── paseo-plugin.json     # 插件清单（id、名称、要求：Paseo >= 0.22.0）
├── package.json          # 脚本和开发依赖（@getpaseo/plugin、zod、typescript）
├── tsconfig.json         # TypeScript 配置（strict、noEmit）
├── OVERVIEW.md           # 插件简要概述
├── icon.svg              # Provider 图标
├── index.server.ts       # 服务端入口：注册 iCode provider
└── server/
    ├── provider.ts       # iCode ACP provider 定义与 transformer
    └── sessions.ts       # 全局会话列表扫描与 provider 连接包装
```

## 许可证

[MIT](./LICENSE) © 2026 Chen Wu

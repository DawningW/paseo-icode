import { execCommand } from "@getpaseo/plugin/server";
import {
  runAcpProvider,
  type AcpToolCallSnapshot,
  type AcpTransformer,
} from "@getpaseo/plugin/server/acp";
import type {
  ProviderInstallation,
  ProviderLaunch,
  ProviderMode,
  ProviderModel,
  ProviderRegistration,
} from "@getpaseo/plugin/server/provider";
import { z } from "zod";
import { wrapIcodeConnection } from "./sessions";

const MODE_META: Record<
  string,
  Pick<ProviderMode, "permissionTier" | "colorTier" | "isUnattended">
> = {
  manual: { permissionTier: "safe", colorTier: "safe", isUnattended: false },
  auto: { permissionTier: "moderate", colorTier: "moderate", isUnattended: false },
  bypass: { permissionTier: "dangerous", colorTier: "dangerous", isUnattended: true },
};

const EXIT_CODE_RE = /\n*\[exit_code:\s*(-?\d+)\]\s*$/;

const modelListSchema = z.object({
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
    }),
  ),
});

const settingsOptionsSchema = z.object({
  options: z.array(
    z.object({
      key: z.string(),
      value: z.string().optional(),
      baseValue: z.string().optional(),
    }),
  ),
});

const runtimeUpdateSchema = z.object({
  sessionId: z.string(),
  runtime: z
    .object({
      modelProfileId: z.string().optional(),
    })
    .optional(),
});

const sessionRestoredSchema = z.object({
  sessionId: z.string(),
});

interface SessionState {
  nativeSessionId?: string;
  model?: string;
}

function enrichModes(modes: readonly ProviderMode[]): ProviderMode[] {
  return modes.map((mode) => {
    const meta = MODE_META[mode.id];
    return meta ? { ...mode, ...meta } : mode;
  });
}

function getBaseArgs(args: readonly string[]): string[] {
  return args[args.length - 1] === "acp" ? args.slice(0, -1) : [...args];
}

function parseShellOutput(call: AcpToolCallSnapshot): AcpToolCallSnapshot {
  if (call.kind !== "execute") return call;
  const input =
    typeof call.input === "object" && call.input !== null && !Array.isArray(call.input)
      ? (call.input as Record<string, unknown>)
      : {};
  const command = typeof input.command === "string" ? input.command : call.title;
  const rawText = typeof call.output === "string" ? call.output : undefined;
  if (rawText === undefined) return call;

  const match = EXIT_CODE_RE.exec(rawText);
  if (!match) return call;

  return {
    ...call,
    detail: {
      type: "shell",
      command,
      cwd: typeof input.cwd === "string" ? input.cwd : undefined,
      output: rawText.slice(0, match.index),
      exitCode: Number.parseInt(match[1], 10),
    },
  };
}

function createIcodeTransformer(): AcpTransformer {
  const sessions = new Map<string, SessionState>();
  let cachedModels: ProviderModel[] = [];

  function getSession(sessionId: string): SessionState {
    let state = sessions.get(sessionId);
    if (!state) {
      state = {};
      sessions.set(sessionId, state);
    }
    return state;
  }

  async function loadModels(
    request: (method: string, params: Record<string, never>) => Promise<unknown>,
  ): Promise<ProviderModel[]> {
    const raw = await request("_profiles/models/list", {});
    const parsed = modelListSchema.safeParse(raw);
    if (!parsed.success) return cachedModels;
    cachedModels = parsed.data.models.map((model) => ({ id: model.id, label: model.name }));
    return cachedModels;
  }

  return {
    async discover(catalog, context) {
      const models = await loadModels(context.request);
      let defaultModel = catalog.defaultModel;
      const settingsRaw = await context.request("_settings/options", {});
      const settings = settingsOptionsSchema.safeParse(settingsRaw);
      if (settings.success) {
        const entry = settings.data.options.find((opt) => opt.key === "model_profile");
        const active = entry?.value || entry?.baseValue;
        if (active) defaultModel = active;
      }
      return {
        ...catalog,
        models: models.length > 0 ? models : catalog.models,
        defaultModel,
        modes: enrichModes(catalog.modes),
      };
    },

    notification({ method, params }, context) {
      if (method === "_chrys/runtime_update") {
        const parsed = runtimeUpdateSchema.safeParse(params);
        if (parsed.success) {
          const state = getSession(context.sessionId);
          state.nativeSessionId = parsed.data.sessionId;
          if (parsed.data.runtime?.modelProfileId) {
            state.model = parsed.data.runtime.modelProfileId;
          }
        }
      } else if (method === "_chrys/session_restored") {
        const parsed = sessionRestoredSchema.safeParse(params);
        if (parsed.success) {
          getSession(context.sessionId).nativeSessionId = parsed.data.sessionId;
        }
      }
      return null;
    },

    async configure(change, context) {
      if (change.target !== "model") return "pass";
      if (!change.value) throw new Error("iCode model cannot be cleared");
      const state = getSession(context.sessionId);
      if (!state.nativeSessionId) {
        throw new Error("iCode session is not ready for model selection");
      }
      if (cachedModels.length === 0) {
        await loadModels(context.request);
      }
      await context.request("session/set_model", {
        sessionId: state.nativeSessionId,
        modelId: change.value,
      });
      state.model = change.value;
      return "handled";
    },

    config(state, context) {
      const session = sessions.get(context.sessionId);
      return {
        ...state,
        model: session?.model ?? state.model,
        models: cachedModels.length > 0 ? cachedModels : state.models,
        modes: enrichModes(state.modes),
      };
    },

    toolCall(toolCall) {
      return parseShellOutput(toolCall);
    },
  };
}

async function readVersion(launch: ProviderLaunch, signal?: AbortSignal) {
  const { stdout } = await execCommand(launch.command, [...getBaseArgs(launch.args), "--version"], {
    env: launch.env,
    timeout: 15_000,
    signal,
  });
  return stdout.trim();
}

const installation: ProviderInstallation = {
  async inspect({ launch, signal }) {
    if (!launch?.resolved) return { status: "not_installed" };
    return { status: "installed", version: await readVersion(launch, signal) };
  },
};

export function createIcodeProvider(): ProviderRegistration {
  const base = runAcpProvider({
    id: "icode",
    label: "iCode",
    description: "iCode ACP coding agent",
    icon: "icon.svg",
    command: ["icode", "acp"],
    acpOptions: {
      loadReplayEndsAtResponse: (agentInfo) => agentInfo?.name === "iCode",
    },
    transformers: [createIcodeTransformer()],
  });

  return {
    ...base,
    installation,
    connect(request) {
      return base.connect(request).then((connection) => wrapIcodeConnection(connection, request.launch));
    },
  };
}

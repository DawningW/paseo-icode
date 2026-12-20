import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type {
  ProviderConnection,
  ProviderEvent,
  ProviderInput,
  ProviderLaunch,
  ProviderPersistence,
  ProviderSessionSummary,
} from "@getpaseo/plugin/server/provider";

const FULL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const META_READ_BYTES = 256 * 1024;
const SESSION_SCAN_LIMIT = 500;

interface IcodeSessionEntry {
  sessionId: string;
  cwd: string;
  title?: string;
  updatedAt?: string;
  updatedAtMs: number;
}

function resolveConfigDir(env: NodeJS.ProcessEnv): string {
  if (process.platform === "win32") {
    const appData = env.APPDATA?.trim() || path.join(homedir(), "AppData", "Roaming");
    return path.join(appData, "chrys");
  }
  return path.join(homedir(), ".chrys");
}

/** Reads `storage.session_root_dir` from iCode's settings.yaml without a YAML dependency. */
async function readConfiguredSessionRoot(configDir: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(configDir, "settings.yaml"), "utf8");
  } catch {
    return undefined;
  }
  let inStorage = false;
  let storageIndent = -1;
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    if (inStorage && indent <= storageIndent) inStorage = false;
    if (!inStorage) {
      if (indent === 0 && /^storage:\s*$/.test(trimmed)) {
        inStorage = true;
        storageIndent = indent;
      }
      continue;
    }
    const match = /^session_root_dir\s*:\s*(.*)$/.exec(trimmed);
    if (match) {
      let value = match[1].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      return value.length > 0 ? value : undefined;
    }
  }
  return undefined;
}

async function resolveSessionsDir(env: NodeJS.ProcessEnv): Promise<string> {
  const configDir = resolveConfigDir(env);
  const candidates = [env.CHRYS_SESSION_ROOT_DIR?.trim(), await readConfiguredSessionRoot(configDir)];
  for (const candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate)) continue;
    const sessionsDir = path.join(candidate, "sessions");
    try {
      if ((await stat(sessionsDir)).isDirectory()) return sessionsDir;
    } catch {
      // Fall through to the next candidate.
    }
  }
  return path.join(configDir, "sessions");
}

function findMetaObject(text: string): Record<string, unknown> | undefined {
  const keyMatch = /"meta"\s*:/.exec(text);
  if (!keyMatch) return undefined;
  const start = text.indexOf("{", keyMatch.index + keyMatch[0].length);
  if (start < 0) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(text.slice(start, index + 1));
          return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : undefined;
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

/** Reads only the metadata prefix of session.json; the conversation state can be megabytes. */
async function readSessionMeta(filePath: string): Promise<Record<string, unknown> | undefined> {
  let handle;
  try {
    handle = await open(filePath, "r");
    const buffer = Buffer.alloc(META_READ_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, META_READ_BYTES, 0);
    return findMetaObject(buffer.subarray(0, bytesRead).toString("utf8"));
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

async function directoryExists(cwd: string): Promise<boolean> {
  try {
    return (await stat(cwd)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Lists iCode's saved chat sessions across every workspace. iCode's ACP `session/list`
 * requires a cwd, so the plugin answers cwd-less requests from the local session store
 * instead, which lets Paseo's global import dialog find iCode sessions.
 */
export async function listIcodeSessions(
  env: NodeJS.ProcessEnv,
  options: { requireExistingCwd?: boolean } = {},
): Promise<IcodeSessionEntry[]> {
  const sessionsDir = await resolveSessionsDir(env);
  let directories: string[];
  try {
    directories = (await readdir(sessionsDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(sessionsDir, entry.name, "session.json"));
  } catch {
    return [];
  }

  const requireExistingCwd = options.requireExistingCwd ?? true;
  const bySessionId = new Map<string, IcodeSessionEntry>();
  await Promise.all(
    directories.map(async (filePath) => {
      const meta = await readSessionMeta(filePath);
      if (!meta) return;
      if (typeof meta.kind === "string" && meta.kind !== "chat") return;
      const sessionId = nonEmptyString(meta.session_id);
      const cwd = nonEmptyString(meta.primary_cwd);
      if (!sessionId || !cwd) return;
      if (requireExistingCwd && !(await directoryExists(cwd))) return;
      const title =
        nonEmptyString(meta.custom_title) ??
        nonEmptyString(meta.generated_title) ??
        nonEmptyString(meta.title);
      const updatedAt = nonEmptyString(meta.updated_at);
      const updatedAtMs = updatedAt ? Date.parse(updatedAt) || 0 : 0;
      bySessionId.set(sessionId, {
        sessionId,
        cwd,
        ...(title ? { title } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        updatedAtMs,
      });
    }),
  );

  return [...bySessionId.values()].sort(
    (left, right) => right.updatedAtMs - left.updatedAtMs || left.sessionId.localeCompare(right.sessionId),
  );
}

/** Resolves a short iCode session ID (for example `04367a1d` or `04367a1de9cc`) to its canonical UUID. */
async function normalizeSessionPersistence(
  persistence: ProviderPersistence,
  env: NodeJS.ProcessEnv,
): Promise<ProviderPersistence> {
  const data = persistence.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return persistence;
  const record = data as Record<string, unknown>;
  const raw = nonEmptyString(record.sessionId)?.trim();
  if (!raw || FULL_UUID_RE.test(raw)) return persistence;

  const prefix = raw.replace(/-/g, "").toLowerCase();
  if (!prefix) return persistence;
  const matches = (await listIcodeSessions(env)).filter((session) =>
    session.sessionId.replace(/-/g, "").toLowerCase().startsWith(prefix),
  );
  if (matches.length !== 1) return persistence;

  return {
    ...persistence,
    data: { ...record, sessionId: matches[0].sessionId },
  };
}

export function wrapIcodeConnection(inner: ProviderConnection, launch?: ProviderLaunch): ProviderConnection {
  const listeners = new Set<(event: ProviderEvent) => void>();
  const localRequests = new Map<string, { cancelled: boolean }>();
  const env: NodeJS.ProcessEnv = { ...process.env, ...(launch?.env ?? {}) };
  const unsubscribe = inner.onEvent((event) => {
    for (const listener of [...listeners]) listener(event);
  });

  return {
    version: inner.version,
    capabilities: inner.capabilities,
    async send(input: ProviderInput) {
      if (input.type === "sessions" && !input.cwd) {
        const pending = { cancelled: false };
        localRequests.set(input.requestId, pending);
        try {
          const sessions = await listIcodeSessions(env);
          if (pending.cancelled) return;
          const wanted = Math.min(input.limit ?? SESSION_SCAN_LIMIT, SESSION_SCAN_LIMIT);
          const summaries: ProviderSessionSummary[] = sessions.slice(0, wanted).map((session) => ({
            persistence: { version: 1, data: { sessionId: session.sessionId } },
            cwd: session.cwd,
            ...(session.title ? { title: session.title } : {}),
            ...(session.updatedAt ? { updatedAt: session.updatedAt } : {}),
          }));
          const event: ProviderEvent = {
            type: "sessions",
            requestId: input.requestId,
            sessions: summaries,
          };
          for (const listener of [...listeners]) listener(event);
        } finally {
          localRequests.delete(input.requestId);
        }
        return;
      }
      if (input.type === "request.cancel") {
        const pending = localRequests.get(input.requestId);
        if (pending) {
          pending.cancelled = true;
          return;
        }
      }
      if (input.type === "session.open" && input.persistence) {
        const persistence = await normalizeSessionPersistence(input.persistence, env);
        if (persistence !== input.persistence) input = { ...input, persistence };
      }
      await inner.send(input);
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async close() {
      localRequests.clear();
      unsubscribe();
      listeners.clear();
      await inner.close();
    },
  };
}

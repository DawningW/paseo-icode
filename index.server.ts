import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createIcodeProvider } from "./server/provider";

export default function contribute(server: PluginServerContext) {
  server.registerProvider(createIcodeProvider());
  return () => {};
}

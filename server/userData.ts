import os from "node:os";
import path from "node:path";

/**
 * Where the web server (server.ts) and the MCP server (mcp.ts) keep Smrt's data. The former desktop app kept it in the
 * same place, so its libraries carry over.
 */
export function userData() {
  if (process.env.SMRT_USER_DATA) return path.resolve(process.env.SMRT_USER_DATA);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Smrt");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Smrt");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "Smrt");
}

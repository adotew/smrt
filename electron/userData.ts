import os from "node:os";
import path from "node:path";

/**
 * Where Electron keeps Smrt's data, as `app.getPath("userData")` gives it in main.ts, for the processes that run
 * without Electron: the MCP server (mcp.ts) and the web server (server.ts).
 */
export function userData() {
  if (process.env.SMRT_USER_DATA) return path.resolve(process.env.SMRT_USER_DATA);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Smrt");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Smrt");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "Smrt");
}

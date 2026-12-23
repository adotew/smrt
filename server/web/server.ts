import os from "node:os";
import path from "node:path";
import monoFont from "../../src/styles/fonts/jetbrains-mono-variable.ttf";
import pageStyle from "./page.css";
import { clearVersions, emptyTrash } from "../library/trash.ts";
import { userData } from "../userData.ts";
import visualShell from "./visual.html";
import { createWebServer } from "./webServer.ts";

const port = Number(process.env.PORT ?? 4310);
const data = userData();
const libraryPath = path.join(data, "Library");
const versionsPath = path.join(data, "Versions");
const trashPath = path.join(data, "Trash");

const { server } = createWebServer({
  libraryPath,
  versionsPath,
  trashPath,
  backupPath: process.env.SMRT_BACKUP_CONFIG ?? path.join(os.homedir(), ".config", "smrt-backup"),
  webPath: path.join(__dirname, "../dist"),
  pdfjsPath: path.join(__dirname, "../node_modules/pdfjs-dist"),
  pageStyle,
  visualShell,
  monoFont,
  hosts: (process.env.SMRT_HOST ?? "").split(",").map((host) => host.trim()).filter(Boolean),
});

function cleanUp() {
  Promise.all([emptyTrash(trashPath, 30), clearVersions(versionsPath, 7)]).catch((error) => console.error("Cleaning up failed:", error));
}
cleanUp();
setInterval(cleanUp, 24 * 60 * 60 * 1000).unref();

server.listen(port, "127.0.0.1", () => console.log(`Smrt's web app is at http://127.0.0.1:${port}, for the library in ${libraryPath}`));

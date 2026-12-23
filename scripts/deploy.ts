import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = ".local/share/smrt";
const target = path.join(os.homedir(), dir);
const bin = path.join(os.homedir(), ".local/bin");
const units = path.join(os.homedir(), ".config/systemd/user");
const run = (command: string, args: string[], cwd?: string) => execFileSync(command, args, { stdio: "inherit", cwd });

const service = `[Unit]
Description=Smrt web app

[Service]
WorkingDirectory=%h/${dir}
ExecStart=/usr/bin/env node build/server.cjs
Restart=always

[Install]
WantedBy=default.target
`;

run("npm", ["run", "build"]);
for (const folder of [target, bin, units]) fs.mkdirSync(folder, { recursive: true });
for (const name of ["build", "dist", "package.json", "package-lock.json"]) {
  fs.rmSync(path.join(target, name), { recursive: true, force: true });
  fs.cpSync(name, path.join(target, name), { recursive: true });
}
run("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error"], target);
fs.rmSync(path.join(bin, "smrt"), { force: true });
fs.symlinkSync("../share/smrt/build/cli.cjs", path.join(bin, "smrt"));
fs.writeFileSync(path.join(units, "smrt-web.service"), service);
run("systemctl", ["--user", "daemon-reload"]);
run("systemctl", ["--user", "enable", "smrt-web"]);
run("systemctl", ["--user", "restart", "smrt-web"]);

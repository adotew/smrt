// Builds the web app and installs it on a Linux server over SSH: `npm run deploy -- <host>`. It goes in ~/.local/share/smrt,
// with the MCP server and the runtime dependencies both need, and runs as the systemd user service smrt-web on
// 127.0.0.1:4310. The server needs Node 24 or later.
import { execFileSync, execSync } from "node:child_process";

const host = process.argv[2];
if (!host) {
  console.error("Usage: npm run deploy -- <ssh host>");
  process.exit(1);
}
const dir = ".local/share/smrt";
const run = (command: string, args: string[]) => execFileSync(command, args, { stdio: "inherit" });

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
// tar rather than rsync, which servers often lack; COPYFILE_DISABLE keeps macOS from adding ._ files. Earlier versions
// put the web app in dist-web/, so that goes too.
execSync(
  `COPYFILE_DISABLE=1 tar --no-xattrs -cz build dist package.json package-lock.json | ssh ${host} 'mkdir -p ${dir} && cd ${dir} && rm -rf build dist dist-web && tar -xz'`,
  { stdio: "inherit" },
);
run("ssh", [
  host,
  `mkdir -p .config/systemd/user && cd ${dir} && npm ci --omit=dev --no-audit --no-fund --loglevel=error && cat > ~/.config/systemd/user/smrt-web.service <<'EOF'
${service}EOF
systemctl --user daemon-reload && systemctl --user enable smrt-web && systemctl --user restart smrt-web`,
]);

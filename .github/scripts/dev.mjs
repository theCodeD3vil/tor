// `bun run desktop`: `tinyjs dev` with the patched launcher, as Tor Debug: an app of its own,
// with its own data, beside the installed Tor. tinyjs.json carries the debug name and id only
// while this runs.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { readConfig } from "./release-manifest.mjs";
import { prepareTinyjs } from "./tinyjs-tool.mjs";

const CONFIG = "tinyjs.json";
const IDENTITY = [
  ['"title": "Tor"', '"title": "Tor Debug"'],
  ['"id": "com.michael.tor"', '"id": "com.michael.tor.debug"'],
];

/** Anything else changed in the file meanwhile, a version bump say, is kept. */
function writeIdentity(debug) {
  let text = readFileSync(CONFIG, "utf8");
  for (const [release, development] of IDENTITY)
    text = debug ? text.replace(release, development) : text.replace(development, release);
  writeFileSync(CONFIG, text);
}

// tinyjs takes whatever answers at devUrl for Tor's page, another project's included
const { hostname, port } = new URL(readConfig().frontend.devUrl);
const taken = await new Promise((resolve) => {
  const socket = connect({ host: hostname, port: Number(port) });
  socket.on("connect", () => resolve(true)).on("error", () => resolve(false));
  socket.unref();
});
if (taken) throw new Error(`Port ${port} is in use: stop the other dev server first`);

const tinyjs = prepareTinyjs([process.arch === "arm64" ? "arm64" : "x86_64"]);
process.on("exit", tinyjs.dispose);
process.on("exit", () => writeIdentity(false));
writeIdentity(true);
if (readConfig().id !== "com.michael.tor.debug")
  throw new Error(`${CONFIG} no longer has the name and id this expects`);

const child = spawn(tinyjs.command, ["dev", ...process.argv.slice(2)], { stdio: "inherit" });
// Ctrl-C reaches tinyjs too, as it is in the same terminal: wait for it to end. The other
// signals come to this process alone, so pass them on.
process.on("SIGINT", () => {});
for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  throw error;
});
child.on("exit", (code) => process.exit(code ?? 1));

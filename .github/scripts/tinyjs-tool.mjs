// The TinyJS that Tor is run and built with: the installed, pinned release, copied to a
// temporary folder with its launcher and bridge patched (tinyjs-patch.mjs). The installed
// ~/.tinyjs is only read. Remove this when the pinned TinyJS no longer needs the patch.
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "./release-command.mjs";
import { patchBridge, patchLauncher } from "./tinyjs-patch.mjs";

const VERSION = "0.75.1";
const REVISION = "5749b8abe4ace5cc1a8f1fe472c39346ffaf69bb"; // the source of that release
const SOURCE_SHA256 = "c64cee66788a181911598b36824dc38f438b0de81e14a5a3a8141e90884fc822";

// as TinyJS's own setup.sh links it, without its optional Apple AI bridge: Tor has no use for it
const FRAMEWORKS = [
  "WebKit",
  "AppKit",
  "Carbon",
  "UserNotifications",
  "AVFoundation",
  "ServiceManagement",
  "IOKit",
  "Quartz",
  "Vision",
  "QuickLookThumbnailing",
  "Security",
  "LocalAuthentication",
  "MediaPlayer",
  "CoreMedia",
  "CoreWLAN",
  "CoreLocation",
  "CoreAudio",
  "AudioToolbox",
  "UniformTypeIdentifiers",
];

const show = { stdio: "inherit" };

function downloadSource(work) {
  const archive = join(work, "source.tar.gz");
  const url = `https://codeload.github.com/tarwin/tinyjsapp/tar.gz/${REVISION}`;
  run("/usr/bin/curl", ["--disable", "-fLsS", "--max-time", "60", "-o", archive, url]);
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
  if (sha256 !== SOURCE_SHA256)
    throw new Error("The TinyJS source archive does not match its pinned hash");
  run("/usr/bin/tar", ["-xzf", archive, "-C", work]);
  return join(work, `tinyjsapp-${REVISION}`);
}

function compileLauncher(native, arches, work, output) {
  run("/bin/sh", [join(native, "gen-client.sh")], show);
  const slices = arches.map((arch) => {
    const slice = join(work, `launcher-${arch}`);
    run(
      "/usr/bin/xcrun",
      [
        "clang++",
        "-std=c++17",
        "-x",
        "objective-c++",
        "-mmacosx-version-min=14.0",
        "-arch",
        arch,
        `-I${join(native, "include")}`,
        join(native, "launcher-macos.cc"),
        "-o",
        slice,
        ...FRAMEWORKS.flatMap((name) => ["-framework", name]),
        "-weak_framework",
        "ScreenCaptureKit",
        "-ldl",
      ],
      show,
    );
    return slice;
  });
  run("/usr/bin/lipo", ["-create", ...slices, "-output", output]);
  run("/usr/bin/codesign", ["--force", "--sign", "-", output], show);
}

/**
 * @param arches the CPUs the launcher is compiled for
 * @returns the patched tool's command, and how to delete it again
 */
export function prepareTinyjs(arches) {
  const installed = run("/usr/bin/which", ["tinyjs"]).trim();
  if (!run(installed, ["version"]).startsWith(`tinyjs v${VERSION} `))
    throw new Error(`Tor is built with TinyJS ${VERSION}: its launcher patch is for that source`);

  const work = mkdtempSync(join(tmpdir(), "tor-tinyjs-"));
  const dispose = () => rmSync(work, { recursive: true, force: true });
  try {
    const source = downloadSource(work);
    const native = join(source, "native");
    const tool = join(work, "tool");
    cpSync(dirname(realpathSync(installed)), tool, { recursive: true });
    for (const [file, patch] of [
      [join(native, "launcher-macos.cc"), patchLauncher],
      [join(tool, "runtime", "bridge.js"), patchBridge],
    ])
      writeFileSync(file, patch(readFileSync(file, "utf8")));
    compileLauncher(native, arches, work, join(tool, "native", "launcher-macos"));
    return { command: join(tool, "tinyjs"), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

const { existsSync } = require("node:fs");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const WINDOW = { width: 720, height: 440, x: 400, y: 160 };
const ICON_SIZE = 96;
const SECTORS_PER_MB = 2048;
/** LZFSE, readable on macOS 10.11 and later; about a tenth smaller than zlib UDZO for Pond. Matches dmg.format. */
const FORMAT = "ULFO";

/** Tries per DMG before it ships with the layout electron-builder gave it. */
const ATTEMPTS = 3;
/**
 * What a runner throws at random while the volume is fresh: Finder can't get the disk (-1728),
 * won't let it be written (-10006), times out (-1712) or isn't up yet (-600, -609), and hdiutil
 * finds no file system on a just-converted image or the device still busy.
 */
const TRANSIENT = [
  /\((-1728|-10006|-1712|-600|-609)\)/,
  /no mountable file systems/i,
  /resource (busy|temporarily unavailable)/i,
];

exports.default = async function fixDmgWindows(buildResult) {
  if (process.platform !== "darwin") return;
  for (const file of buildResult.artifactPaths) {
    if (file.endsWith(".dmg")) await styleDmg(file);
  }
};

/**
 * Every attempt starts again from the untouched DMG, so a transient failure is retried. Once the
 * tries run out, an unsigned reviewer build ships unstyled with a warning, since the layout is
 * cosmetic there. A signed build (CSC_LINK set, as in release.yml) fails instead, so a release
 * never goes out without its layout. Any other error fails the build at once.
 */
async function styleDmg(
  dmgPath,
  {
    bake = bakeFinderLayout,
    pause = (seconds) => execFileSync("sleep", [String(seconds)]),
    log = console,
    attempts = ATTEMPTS,
    signed = Boolean(process.env.CSC_LINK),
  } = {},
) {
  const name = path.basename(dmgPath);
  for (let attempt = 1; ; attempt++) {
    try {
      await bake(dmgPath);
      return true;
    } catch (error) {
      if (!isTransientDmgError(error)) throw error;
      const reason = describe(error);
      if (attempt >= attempts) {
        if (signed) {
          log.error(
            `[pond dmg] Finder layout not baked into ${name} after ${attempts} tries; failing the signed build. Last error: ${reason}`,
          );
          throw error;
        }
        const message = `Finder layout not baked into ${name} after ${attempts} tries; it ships with electron-builder's layout. Last error: ${reason}`;
        log.warn(`[pond dmg] WARNING: ${message}`);
        if (process.env.GITHUB_ACTIONS === "true") {
          log.warn(`::warning title=DMG layout skipped::${message}`);
        }
        return false;
      }
      log.warn(
        `[pond dmg] ${name}: try ${attempt} of ${attempts} failed, retrying: ${reason}`,
      );
      pause(attempt * 5);
    }
  }
}

function isTransientDmgError(error) {
  if (error?.transient === true) return true;
  const text = `${error?.message ?? ""}\n${error?.stderr ?? ""}`;
  return TRANSIENT.some((pattern) => pattern.test(text));
}

function describe(error) {
  const text = `${error?.stderr ?? ""}`.trim() || `${error?.message ?? error}`;
  return text.split("\n").filter(Boolean).at(-1) ?? "unknown error";
}

function transient(message) {
  return Object.assign(new Error(message), { transient: true });
}

exports.styleDmg = styleDmg;
exports.isTransientDmgError = isTransientDmgError;

async function bakeFinderLayout(dmgPath) {
  waitUntilUnmounted();
  const work = await mkdtemp(path.join(tmpdir(), "pond-dmg-"));
  const rw = path.join(work, "rw.dmg");
  const out = path.join(work, path.basename(dmgPath));
  try {
    execFileSync("hdiutil", ["convert", dmgPath, "-format", "UDRW", "-o", rw], {
      stdio: "pipe",
    });
    growScratchSpace(rw);
    const device = attachRw(rw);
    try {
      const volume = waitForVolume();
      waitForFinder();
      layoutVolume(volume);
    } finally {
      detach(device);
      waitUntilUnmounted();
    }
    execFileSync("hdiutil", ["convert", rw, "-format", FORMAT, "-o", out], {
      stdio: "pipe",
    });
    execFileSync("cp", [out, dmgPath]);
    console.log(
      `[pond dmg] baked Finder layout into ${path.basename(dmgPath)}`,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function growScratchSpace(image) {
  const limits = execFileSync("hdiutil", ["resize", "-limits", image], {
    encoding: "utf8",
  });
  const parts = limits.trim().split(/\s+/).map(Number);
  const current = parts[1];
  const max = parts[2];
  const wanted = current + 32 * SECTORS_PER_MB;
  const sectors = Math.min(wanted, max);
  execFileSync(
    "hdiutil",
    [
      "resize",
      "-size",
      `${Math.ceil((sectors * 512) / (1024 * 1024))}m`,
      image,
    ],
    { stdio: "pipe" },
  );
}

/**
 * macOS can eject the volume before hdiutil gets to it, which fails with "No such file or
 * directory", or hold it busy for a moment. A vanished device is already detached; a busy one
 * gets a few more tries.
 */
function detach(device) {
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("hdiutil", ["detach", device, "-force"], { stdio: "pipe" });
      return;
    } catch (error) {
      if (!existsSync(device)) return;
      if (attempt === 5) throw error;
      execFileSync("sleep", ["1"]);
    }
  }
}

function waitUntilUnmounted() {
  for (const mount of ["/Volumes/Pond", "/Volumes/Pond 1"]) {
    try {
      execFileSync("hdiutil", ["detach", mount, "-quiet"], { stdio: "pipe" });
    } catch {
      /** The volume is usually not mounted, so detach fails. */
    }
  }
  for (let i = 0; i < 20; i++) {
    if (!existsSync("/Volumes/Pond") && !existsSync("/Volumes/Pond 1")) return;
    execFileSync("sleep", ["0.25"]);
  }
}

function attachRw(image) {
  const stdout = execFileSync(
    "hdiutil",
    ["attach", "-readwrite", "-noverify", "-noautoopen", image],
    { encoding: "utf8" },
  );
  const match = stdout.match(/^(\/dev\/disk\d+)/m);
  if (!match) {
    throw new Error(`hdiutil attach produced no device:\n${stdout}`);
  }
  return match[1];
}

function waitForVolume() {
  for (let i = 0; i < 20; i++) {
    if (existsSync("/Volumes/Pond")) return "/Volumes/Pond";
    execFileSync("sleep", ["0.25"]);
  }
  throw transient("Pond volume did not appear after attach");
}

/** The volume can exist on disk before Finder knows the disk, which fails the layout with -1728. */
function waitForFinder() {
  for (let i = 0; i < 40; i++) {
    try {
      const seen = execFileSync(
        "osascript",
        ["-e", 'tell application "Finder" to return exists disk "Pond"'],
        { encoding: "utf8", stdio: "pipe" },
      );
      if (seen.trim() === "true") return;
    } catch {
      /** Finder may not answer Apple events yet. */
    }
    execFileSync("sleep", ["0.25"]);
  }
  throw transient("Finder did not see the Pond disk after it mounted");
}

function layoutVolume(volume) {
  const right = WINDOW.x + WINDOW.width;
  const bottom = WINDOW.y + WINDOW.height;
  const script = `
tell application "Finder"
  tell disk "Pond"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    try
      set pathbar visible of container window to false
    end try
    set sidebar width of container window to 0
    set the bounds of container window to {${WINDOW.x}, ${WINDOW.y}, ${right}, ${bottom}}
    set opts to icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to ${ICON_SIZE}
    try
      set background picture of opts to file ".background.png"
    end try
    update without registering applications
    delay 2
    set the bounds of container window to {${WINDOW.x}, ${WINDOW.y}, ${right}, ${bottom}}
    set statusbar visible of container window to false
    delay 3
    close
  end tell
end tell
`;
  execFileSync("osascript", ["-e", script], { stdio: "pipe" });
  execFileSync("sleep", ["2"]);
  execFileSync("sync", ["-f", volume]);
}

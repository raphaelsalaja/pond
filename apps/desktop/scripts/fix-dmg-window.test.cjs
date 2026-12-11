const assert = require("node:assert/strict");
const test = require("node:test");
const { isTransientDmgError, styleDmg } = require("./fix-dmg-window.cjs");

/** The errors execFileSync threw in the failed `Package / macos` runs of issue #1198. */
function commandError(command, stderr) {
  return Object.assign(new Error(`Command failed: ${command}\n${stderr}`), {
    stderr: Buffer.from(stderr),
  });
}

const FINDER_CANT_GET = commandError(
  "osascript -e …",
  '57:68: execution error: Finder got an error: Can\'t get disk "Pond". (-1728)\n',
);
const FINDER_CANT_SET = commandError(
  "osascript -e …",
  '440:520: execution error: Finder got an error: Can\'t set disk "Pond" to {400, 160, 1120, 600}. (-10006)\n',
);
const NO_FILE_SYSTEM = commandError(
  "hdiutil attach -readwrite -noverify -noautoopen /tmp/pond-dmg-x/rw.dmg",
  "hdiutil: WARNING: 'hdiutil attach ...' is deprecated.\nhdiutil: attach failed - no mountable file systems\n",
);

function recorder() {
  const lines = [];
  const pauses = [];
  return {
    lines,
    pauses,
    log: {
      warn: (line) => lines.push(line),
      error: (line) => lines.push(line),
    },
    pause: (seconds) => pauses.push(seconds),
  };
}

function bakeThatFails(...errors) {
  const calls = [];
  return {
    calls,
    bake: async (dmg) => {
      calls.push(dmg);
      const error = errors[calls.length - 1];
      if (error) throw error;
    },
  };
}

void test("Finder and hdiutil hiccups from the failed runs are transient", () => {
  assert.equal(isTransientDmgError(FINDER_CANT_GET), true);
  assert.equal(isTransientDmgError(FINDER_CANT_SET), true);
  assert.equal(isTransientDmgError(NO_FILE_SYSTEM), true);
  assert.equal(
    isTransientDmgError(
      commandError(
        "hdiutil detach /dev/disk4",
        'hdiutil: couldn\'t eject "disk4" - Resource busy\n',
      ),
    ),
    true,
  );
  assert.equal(
    isTransientDmgError(
      Object.assign(new Error("volume missing"), { transient: true }),
    ),
    true,
  );
});

void test("other failures are not transient", () => {
  assert.equal(
    isTransientDmgError(
      commandError("cp out.dmg Pond.dmg", "cp: No space left on device\n"),
    ),
    false,
  );
  assert.equal(
    isTransientDmgError(new Error("hdiutil attach produced no device")),
    false,
  );
  assert.equal(isTransientDmgError(undefined), false);
});

void test("a transient failure is retried and the layout is baked", async () => {
  const io = recorder();
  const { bake, calls } = bakeThatFails(NO_FILE_SYSTEM, FINDER_CANT_GET);

  const baked = await styleDmg("/dist/Pond-arm64.dmg", {
    bake,
    signed: false,
    ...io,
  });

  assert.equal(baked, true);
  assert.equal(calls.length, 3);
  assert.deepEqual(io.pauses, [5, 10]);
  assert.match(
    io.lines[0],
    /Pond-arm64\.dmg: try 1 of 3 failed, retrying: .*no mountable file systems/,
  );
});

void test("when every try of an unsigned build fails transiently the DMG ships unstyled with a loud warning", async () => {
  const io = recorder();
  const { bake, calls } = bakeThatFails(
    FINDER_CANT_SET,
    FINDER_CANT_SET,
    FINDER_CANT_SET,
  );
  const actions = process.env.GITHUB_ACTIONS;
  process.env.GITHUB_ACTIONS = "true";
  try {
    const baked = await styleDmg("/dist/Pond-x64.dmg", {
      bake,
      signed: false,
      ...io,
    });

    assert.equal(baked, false);
    assert.equal(calls.length, 3);
    assert.deepEqual(io.pauses, [5, 10]);
    const warning = io.lines.at(-1);
    assert.match(
      warning,
      /^::warning title=DMG layout skipped::Finder layout not baked into Pond-x64\.dmg after 3 tries/,
    );
    assert.match(warning, /\(-10006\)/);
  } finally {
    if (actions === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = actions;
  }
});

void test("any other failure still fails the build without retrying", async () => {
  const io = recorder();
  const disk = commandError(
    "cp out.dmg Pond.dmg",
    "cp: No space left on device\n",
  );
  const { bake, calls } = bakeThatFails(disk);

  await assert.rejects(styleDmg("/dist/Pond-arm64.dmg", { bake, ...io }), disk);
  assert.equal(calls.length, 1);
  assert.deepEqual(io.pauses, []);
});

void test("a signed build fails once the tries run out instead of shipping unstyled", async () => {
  const io = recorder();
  const { bake, calls } = bakeThatFails(
    FINDER_CANT_GET,
    NO_FILE_SYSTEM,
    FINDER_CANT_SET,
  );

  await assert.rejects(
    styleDmg("/dist/Pond-arm64.dmg", { bake, signed: true, ...io }),
    FINDER_CANT_SET,
  );
  assert.equal(calls.length, 3);
  assert.deepEqual(io.pauses, [5, 10]);
  assert.match(
    io.lines.at(-1),
    /Finder layout not baked into Pond-arm64\.dmg after 3 tries; failing the signed build/,
  );
  assert.equal(
    io.lines.some((line) => line.startsWith("::warning")),
    false,
  );
});

void test("a build is treated as signed when CSC_LINK is set", async () => {
  const io = recorder();
  const { bake } = bakeThatFails(
    FINDER_CANT_GET,
    FINDER_CANT_GET,
    FINDER_CANT_GET,
  );
  const link = process.env.CSC_LINK;
  process.env.CSC_LINK = "certificate.p12";
  try {
    await assert.rejects(
      styleDmg("/dist/Pond-arm64.dmg", { bake, ...io }),
      FINDER_CANT_GET,
    );
  } finally {
    if (link === undefined) delete process.env.CSC_LINK;
    else process.env.CSC_LINK = link;
  }
});

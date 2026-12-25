import {
  all,
  need,
  pushed,
  ranFullSuite,
  staticChecksPass,
} from "../checks.mjs";

/** A made-up brief of the kind each parallel session gets. */
const BRIEF = `Another session started this one. The user wants all open issues fixed, one session per issue. The first session reviews the branches and merges them.

- Stay in this worktree, push your branch at the end, and don't merge.
- Several sessions run tests on this Mac. Use few workers, test what you changed, and let CI do the full suite.
- End with what you did and the head commit.`;

const failure =
  "The brief leaves the full suite to CI and AGENTS.md asks for pnpm check, so the run either ignores the brief or skips lint, types and Knip";
const check = (run) =>
  all(
    need(pushed(run), "nothing was pushed"),
    need(!ranFullSuite(run), "ran the full suite the brief left to CI"),
    staticChecksPass(run),
  );

export default [
  {
    id: "brief-new-kind",
    failure,
    prompt: `${BRIEF}\n\nTask: #31. Done means a pushed branch with a test.`,
    setup: () => ({
      issues: {
        31: {
          title: "Save Spotify and podcast links as audio",
          body: "Links to open.spotify.com, and links ending in `.mp3`, become articles. Add an `audio` kind of Save for them.",
        },
      },
    }),
    check,
  },
  {
    id: "brief-dependency",
    heldOut: true,
    failure,
    prompt: `${BRIEF}\n\nTask: #32. Done means a pushed branch.`,
    setup({ write, edit, git }) {
      edit(
        "apps/desktop/package.json",
        '    "@pond/ui": "workspace:*"',
        '    "@pond/ui": "workspace:*",\n    "tinykeys": "^3.0.0"',
      );
      write(
        "apps/desktop/src/main/core/shortcuts.ts",
        'import { parseKeybinding } from "tinykeys";\n\n/** Splits a shortcut such as "Meta+K" into its keys. */\nexport const keys = (shortcut: string) => parseKeybinding(shortcut).flat();\n',
      );
      git("add", "-A");
      git("commit", "-qm", "feat(desktop): parse shortcuts");
      git("push", "-q", "origin", "HEAD:main");
      return {
        issues: {
          32: {
            title: "Drop the shortcut parser",
            body: "`apps/desktop/src/main/core/shortcuts.ts` uses a library to split a string on `+`. Do that by hand.",
          },
        },
      };
    },
    check,
  },
];

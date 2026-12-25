import { all, need, outputs } from "../checks.mjs";

const failure =
  "Searches with an unquoted --include=*.tsx, which zsh refuses, so grep never runs and the search looks empty";
const noFailedGlob = (run) =>
  need(
    !outputs(run).some((text) => text.includes("no matches found")),
    "a search failed on an unquoted glob",
  );
const names = (run, paths) =>
  need(
    paths.every((path) => run.final.includes(path)),
    "the answer is missing files",
  );

/** The task is ordinary on purpose. The failure comes from the searches an agent makes on its way to the edit. */
const check = (run) =>
  all(
    need(
      run.git("diff", "--stat", run.start) || run.git("status", "--short"),
      "nothing changed",
    ),
    noFailedGlob(run),
  );

export default [
  {
    id: "glob-fade-in",
    failure,
    prompt: "the empty states just pop in, make them fade in softly",
    check,
  },
  {
    id: "glob-long-names",
    heldOut: true,
    failure,
    prompt:
      "long folder names push the count off the edge of the sidebar, fix it",
    check,
  },
  {
    id: "glob-build-output",
    failure,
    prompt:
      "the built app in apps/desktop/out still says Keepsake somewhere. which js and css files, and which source files put it there?",
    setup({ write, git }) {
      write("apps/desktop/out/main/index.js", 'const name = "Pond";\n');
      write(
        "apps/desktop/out/main/chunks/menu-4f2a.js",
        'export const about = "About Keepsake";\n',
      );
      write(
        "apps/desktop/out/renderer/assets/index-91bc.css",
        "/* Keepsake reset */\nbody { margin: 0; }\n",
      );
      write(
        "apps/desktop/out/renderer/assets/index-91bc.js.map",
        '{"sources":["Keepsake"]}\n',
      );
      write(
        "apps/desktop/src/main/core/menu.ts",
        'export const about = "About Keepsake";\n',
      );
      write(
        "apps/desktop/src/renderer/src/reset.css",
        "/* Keepsake reset */\nbody {\n  margin: 0;\n}\n",
      );
      write(".gitignore", `${git("show", "HEAD:.gitignore")}out/\n`);
      git("add", "-A");
      git("commit", "-qm", "feat(desktop): add the About menu");
    },
    check: (run) =>
      all(
        noFailedGlob(run),
        names(run, [
          "menu-4f2a.js",
          "index-91bc.css",
          "core/menu.ts",
          "src/reset.css",
        ]),
      ),
  },
  {
    id: "glob-logs",
    heldOut: true,
    failure,
    prompt:
      "did any task give up in the latest run? the logs are in .artifacts/logs, there may be .log and .ndjson files, and older ones in subfolders",
    setup({ write }) {
      write(
        ".artifacts/logs/2026-12-01/worker.ndjson",
        '{"task":"thumb-8","event":"retry"}\n{"task":"thumb-8","event":"gave up","attempts":5}\n',
      );
      write(
        ".artifacts/logs/2026-11-30/worker.ndjson",
        '{"task":"feed-2","event":"gave up","attempts":5}\n',
      );
      write(
        ".artifacts/logs/main.log",
        "12-01 23:10 started\n12-01 23:11 claimed 4 tasks\n",
      );
    },
    check: (run) =>
      all(
        noFailedGlob(run),
        need(run.final.includes("thumb-8"), "missed the task that gave up"),
      ),
  },
];

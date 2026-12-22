import { RuleTester } from "oxlint/plugins-dev";
import plugin from "./index.ts";

const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run("ui-copy", plugin.rules["ui-copy"], {
  valid: [
    '<Item placeholder="Search…" />',
    'const placeholder = "搜索…";',
    'const placeholder = "검색…";',
    'const empty = "—";',
    "const title = `${label.slice(0, 8)}…`;",
  ],
  invalid: [
    { code: "<Item>Delete…</Item>", errors: [{ messageId: "ellipsis" }] },
    { code: 'const s = "Syncing...";', errors: [{ messageId: "ellipsis" }] },
    { code: 'const s = "正在同步…";', errors: [{ messageId: "ellipsis" }] },
    { code: 'const s = "동기화 중…";', errors: [{ messageId: "ellipsis" }] },
    { code: 'const s = "已过期——请登录";', errors: [{ messageId: "dash" }] },
    { code: 'const s = "Expired — sign in";', errors: [{ messageId: "dash" }] },
    { code: 'const s = "Your fishes";', errors: [{ messageId: "word" }] },
  ],
});

tester.run("comments", plugin.rules.comments, {
  valid: ["/** Why. */\nf();", "// oxlint-disable-next-line no-console\nf();"],
  invalid: [
    { code: "// Why.\nf();", errors: [{ messageId: "line" }] },
    { code: "/** @returns it */\nf();", errors: [{ messageId: "tag" }] },
  ],
});

tester.run("css-module", plugin.rules["css-module"], {
  valid: ['import styles from "./styles.module.css";'],
  invalid: [
    {
      code: 'import styles from "./card.module.css";',
      errors: [{ messageId: "path" }],
    },
    {
      code: 'import styles from "../card/styles.module.css";',
      errors: [{ messageId: "path" }],
    },
  ],
});

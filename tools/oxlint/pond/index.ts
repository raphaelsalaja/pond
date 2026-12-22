import { definePlugin, defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const ELLIPSIS = /(?:…|\.{3})$/;
/** A search field's placeholder is the one place text trails off, in each interface language. */
const SEARCH_PLACEHOLDERS = new Set(["Search…", "搜索…", "검색…"]);
const BANNED_WORDS = /\b(?:fishes|magical|powerful|seamless(?:ly)?|simply)\b/i;

function isText(node: ESTree.Expression): node is ESTree.StringLiteral {
  return node.type === "Literal" && typeof node.value === "string";
}

/** Reports interface text that breaks Pond's copy rules. */
const uiCopy = defineRule({
  meta: {
    type: "problem",
    messages: {
      dash: "Interface text has no em dashes. Use a period, comma, or colon.",
      ellipsis:
        'Interface text has no trailing ellipsis. Only "Search…" (搜索…, 검색…) placeholders and truncated content keep one.',
      word: 'Interface text avoids "{{word}}". Say what happens instead.',
    },
  },
  createOnce(context) {
    const check = (node: ESTree.Node, value: string) => {
      const text = value.trim();
      if (text.length > 1 && text.includes("—")) {
        context.report({ node, messageId: "dash" });
      }
      if (
        text.length > 1 &&
        ELLIPSIS.test(text) &&
        !SEARCH_PLACEHOLDERS.has(text)
      ) {
        context.report({ node, messageId: "ellipsis" });
      }
      const word = BANNED_WORDS.exec(text)?.[0];
      if (word) context.report({ node, messageId: "word", data: { word } });
    };
    return {
      JSXText(node) {
        check(node, node.value);
      },
      Literal(node) {
        if (isText(node)) check(node, node.value);
      },
    };
  },
});

const DIRECTIVE =
  /^\s*(?:@ts-|@vite-|@vitest-|@license|eslint|oxlint|oxfmt|prettier|biome|v8 ignore|c8 ignore|istanbul|stryker|knip|webpack|turbopack|#region|#endregion|#__|\/)/i;

/** Keeps comments to JSDoc blocks without tags the types already carry. */
const comments = defineRule({
  meta: {
    type: "suggestion",
    messages: {
      line: "Write comments as JSDoc: /** One sentence saying why. */",
      tag: "Types already carry @param and @returns. Say it in the summary.",
    },
  },
  createOnce(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === "Line" && !DIRECTIVE.test(comment.value)) {
            context.report({ node: comment, messageId: "line" });
          }
          if (
            comment.type === "Block" &&
            /^\s*\*?\s*@(?:param|returns?)\b/m.test(comment.value)
          ) {
            context.report({ node: comment, messageId: "tag" });
          }
        }
      },
    };
  },
});

/** Keeps each styled component in its own folder, beside its own styles. */
const cssModule = defineRule({
  meta: {
    type: "problem",
    messages: {
      path: "Import ./styles.module.css from the component's own folder.",
    },
  },
  createOnce(context) {
    return {
      ImportDeclaration(node) {
        const source = node.source.value;
        if (
          source.endsWith(".module.css") &&
          source !== "./styles.module.css"
        ) {
          context.report({ node: node.source, messageId: "path" });
        }
      },
    };
  },
});

export default definePlugin({
  meta: { name: "pond" },
  rules: { comments, "css-module": cssModule, "ui-copy": uiCopy },
});

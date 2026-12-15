/** Matches a literal length that a token already names, outside calc() and var(). */
const literal = (...values) =>
  new RegExp(
    String.raw`^(?!.*\().*(?<![\w.-])(?:${values.join("|")})(?![\w.%])`,
  );

const lengths = {
  "/^(?:(?:row-|column-)?gap|padding|margin)/": [
    literal("2px", "4px", "6px", "8px", "12px", "16px", "24px"),
  ],
  "border-radius": [
    literal("4px", "6px", "8px", "10px", "12px", "16px", "999px"),
  ],
};

/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-recommended", "stylelint-config-recess-order"],
  reportNeedlessDisables: true,
  reportInvalidScopeDisables: true,
  ignoreFiles: [
    "**/dist/**",
    "**/build/**",
    "**/out/**",
    "**/.next/**",
    "**/.output/**",
    "**/.wxt/**",
    "**/coverage/**",
    "branding/**",
    ".mobbin/**",
    "packages/icons/next/**",
    "packages/icons/seed/**",
    "packages/theme/src/colors/palette.css",
    "packages/theme/src/colors/scale.css",
  ],
  overrides: [
    {
      files: [
        "apps/{desktop,extension}/**/*.css",
        "packages/{ui,share-page}/**/*.css",
      ],
      rules: {
        "color-no-hex": true,
        "declaration-property-value-disallowed-list": [
          lengths,
          { message: "Use the --ds-* token for this value." },
        ],
        "property-disallowed-list": [
          ["letter-spacing"],
          { message: "Allo's optical sizing already sets letter spacing." },
        ],
        "selector-class-pattern": [
          "^(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*|react-flow__.+)$",
          { message: "Name CSS Module classes in kebab-case." },
        ],
      },
    },
    {
      files: ["apps/{desktop,extension}/**/*.css", "packages/ui/**/*.css"],
      rules: {
        "declaration-property-value-disallowed-list": [
          {
            ...lengths,
            "font-size": [
              literal("10px", "11px", "12px", "13px", "14px", "16px", "20px"),
            ],
            "font-weight": ["400", "450", "500", "550", "600"],
          },
          { message: "Use the --ds-* token for this value." },
        ],
      },
    },
    {
      /** Cards that copy a platform's look, and previews of other documents. */
      files: [
        "apps/desktop/quick-look/preview.css",
        "apps/desktop/src/renderer/src/features/captures/**/*.css",
        "apps/desktop/src/renderer/src/features/saves/components/{card/rich-file-preview,viewers}/**/*.css",
      ],
      rules: {
        "color-no-hex": null,
        "declaration-property-value-disallowed-list": null,
      },
    },
    {
      /** `var()` is invalid inside `@font-face`, which is most of this file. */
      files: ["apps/desktop/src/renderer/src/styles.css"],
      rules: { "declaration-property-value-disallowed-list": null },
    },
    {
      /** Share Pages don't load Allo. */
      files: ["packages/share-page/**/*.css"],
      rules: { "property-disallowed-list": null },
    },
  ],
  rules: {
    "at-rule-no-unknown": [true, { ignoreAtRules: ["typography"] }],
    "declaration-no-important": true,
    "declaration-property-value-keyword-no-deprecated": null,
    "no-descending-specificity": null,
    "no-duplicate-selectors": null,
    "order/order": ["custom-properties", "declarations"],
    "property-no-deprecated": null,
    "property-no-unknown": [true, { ignoreProperties: ["composes"] }],
    /** Chrome restyles every descendant of any list that gains or loses a row when such a rule exists anywhere on the page. */
    "selector-disallowed-list": [
      [
        /(?:^|[\s>+~])\*\s*[+~]\s*\*/,
        /:(?:first|last|nth|only)-[\w-]+(?:\([^)]*\))?\s*[+~]\s*\*/,
        /(?:^|[\s>+~])([a-z][a-z0-9]*)\s*[+~]\s*[a-z][a-z0-9]*(?![\w-]*[.#[])/,
      ],
      {
        message:
          "Sibling selectors made only of `*` or tags restyle whole lists as they scroll. Use :not(:first-child) or :nth-child().",
      },
    ],
    "selector-pseudo-class-no-unknown": [
      true,
      { ignorePseudoClasses: ["global"] },
    ],
  },
};

# Repository instructions

- Run `pnpm check` before you finish. If you were told to leave the test suite to CI, run `pnpm check:static` and only the tests for what you changed. Lint, types and tests enforce the code, UI and copy rules.
- Never start `pnpm dev` or another watch process. The user runs one shared dev runtime.
- Write PR bodies and capture proof as [pull requests](.github/PULL_REQUESTS.md) describes.
- Before you read or change a Figma file, read [Figma](packages/theme/FIGMA.md).

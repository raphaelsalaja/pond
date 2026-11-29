# @pond/website

Pond's promotional site. A Next.js app that reuses `@pond/ui` tokens and
`@pond/icons` brand glyphs.

The site is the homepage plus the Privacy and Responsible Use pages, which the desktop app and
browser extension link to. The docs live on the GitHub wiki and the release notes on GitHub
Releases.

## Scripts

| Script           | What it does                         |
| ---------------- | ------------------------------------ |
| `pnpm dev`       | Run the Next dev server on port 3000 |
| `pnpm build`     | Build the site into `.next/`         |
| `pnpm start`     | Serve the production build           |
| `pnpm typecheck` | Run `tsc --noEmit`                   |

## Deploy

Vercel. A static homepage. No database, no analytics, no environment variables.

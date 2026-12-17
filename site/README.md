# reelseasy.com

The one-page website for ReelsEasy. Astro 7, static output, no framework on the page, no analytics.

## Run it

You need [bun](https://bun.sh).

```bash
bun install
```

```bash
bun run dev
```

Then open http://localhost:4321. `bun run build` writes the finished site to `dist/`.

## Where things are

| What | File |
| --- | --- |
| Page order | `src/pages/index.astro` |
| Each section | `src/components/` (Nav, Hero, HowItWorks, Features, Faq, Why, Close, Footer) |
| All styles | `src/styles/site.css` (colours and sizes are CSS variables at the top) |
| Motion: entrances, scroll tilt, hover tilt, marquee | `src/scripts/motion.js`, keyframes in `site.css` |
| Hero background (animated mesh gradient) | `.mesh` in `site.css`, markup at the top of `Hero.astro` |
| Head tags, font, social preview | `src/layouts/Base.astro` |
| Pictures | `src/assets/` (Astro converts them to WebP in several sizes) |
| Files served as they are (video, favicons, robots.txt, llms.txt) | `public/` |
| Headers and caching | `vercel.json` |

The font is Inter, downloaded at build time and served from the site (`astro.config.mjs`).

## Please keep

- The two ownership tags in `Base.astro` (`google-site-verification`, `msvalidate.01`). Removing one un-verifies the site in Google Search Console or Bing.
- The structured data in `index.astro` and the FAQ answers in `Faq.astro` must stay true. The app is an early developer preview: no download yet, no reviews or user numbers to claim.
- The reduced-motion fallbacks in `site.css`: everything must still show, without movement, for people who turn motion off.
- The Content-Security-Policy in `vercel.json` allows only files from the site itself. A new outside font, script or embed needs an entry there, or it will be blocked.

## Deploying

Alex deploys to Vercel. A change that builds with `bun run build` is ready to hand back.

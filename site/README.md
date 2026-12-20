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
| Each section | `src/components/`: Nav (header), Hero, HowItWorks, Features, Why (founder), Faq, Waitlist, Footer. `Caption.astro` draws a reel caption. |
| The words on the "notify me" buttons | `src/cta.ts`. On launch day, change them to "Download for Mac" there. |
| All styles | `src/styles/site.css` (colours and sizes are CSS variables at the top) |
| Motion: entrances, header states, hero tilt, the scrolling steps in "How it works" | `src/scripts/motion.js`, keyframes in `site.css` |
| Hero picture: a real screenshot of the app's editor (`hero-app.webp`, 2400x1570, captions switched off) with a playing layer on top: caption, punch-in, progress knob, glow on Ask Claude. The layer's positions in `site.css` are measured on that screenshot, so a new screenshot needs them measured again | `src/components/Hero.astro`, `.play` and `.live-*` in `site.css` |
| The waiting list form, and the "notify me" links that lead to it | `src/scripts/waitlist.js` |
| The server part of the form (a Vercel function) | `api/waitlist.ts`, served at `/api/waitlist` |
| Privacy policy (a draft with marked gaps) | `src/pages/privacy.astro` |
| Hero background (animated mesh gradient) | `.mesh` in `site.css`, markup at the top of `Hero.astro` |
| Head tags, font, social preview | `src/layouts/Base.astro` |
| Pictures | `src/assets/` (Astro converts them to WebP in several sizes) |
| Files served as they are (favicons, link preview, robots.txt, llms.txt, sitemap) | `public/` |
| Headers and caching | `vercel.json` |

The fonts are Inter, and Montserrat 900 for the captions. Both are downloaded at build time and served from the site (`astro.config.mjs`).

## The waiting list

The form posts `{ "email": "...", "website": "" }` to `/api/waitlist`. That function (`api/waitlist.ts`) hands the address to the email service, Buttondown, which sends a confirmation email. `website` is a hidden trap for bots.

- It needs one environment variable in Vercel: `BUTTONDOWN_API_KEY`. It is never in the code or in git.
- Nothing is stored by the site itself: no database, no addresses in logs, no analytics.
- `bun run dev` does not run files in `api/`, so locally the form always ends on "That didn't work". Test the real form on a Vercel preview, with a real address, including the click in the confirmation email.

### Before the form goes live (for Alex)

1. Make a Buttondown account in your own name. Check that the free plan covers the list you expect, and accept Buttondown's data processing agreement (DPA) in its settings.
2. In Buttondown, keep double opt-in on (people must click the link in the confirmation email). Turn off the welcome email and any automatic newsletter, so a sign-up only gets the confirmation. The function only adds subscribers; it never sends an email of type `regular`, and must not.
3. Make an API key in Buttondown and add it in Vercel (Project settings > Environment Variables) as `BUTTONDOWN_API_KEY`, for Preview and Production. Never put it in the code, a commit or a chat.
4. Buttondown allows about 100 new subscribers a day through the API. Before a big announcement, ask Buttondown to raise it.
5. Deploy a Vercel preview, sign up with your own address, click the confirmation link, and check you appear in Buttondown as confirmed. Try a wrong address too: it should say the address is incomplete.
6. The privacy page (`src/pages/privacy.astro`) has gaps marked in yellow: date, your name and address, a contact email, and lines marked "TO CHECK". Fill them in, or have them checked, before going live. Whether the site needs an Impressum (a legal notice, required for many sites run from Germany or Austria) is your call; there is none yet.

## Please keep

- The two ownership tags in `Base.astro` (`google-site-verification`, `msvalidate.01`). Removing one un-verifies the site in Google Search Console or Bing.
- The structured data in `index.astro` and the FAQ answers in `Faq.astro` must stay true. The app is an early developer preview: no download yet, no reviews or user numbers to claim.
- The reduced-motion fallbacks in `site.css`: everything must still show, without movement, for people who turn motion off.
- The Content-Security-Policy in `vercel.json` allows only files from the site itself. A new outside font, script or embed needs an entry there, or it will be blocked.

## Deploying

Alex deploys to Vercel. A change that builds with `bun run build` is ready to hand back.

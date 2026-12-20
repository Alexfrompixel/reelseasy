import { defineConfig, fontProviders } from "astro/config";

// A static site: one page, built to plain files. No adapter is needed for Vercel.
export default defineConfig({
  site: "https://reelseasy.com",
  devToolbar: { enabled: false },
  // Inter is downloaded when the site is built and served from our own domain,
  // so a visit does not contact Google. The optical-size axis keeps the tight
  // display cut the big headline uses.
  fonts: [
    {
      provider: fontProviders.google(),
      name: "Inter",
      cssVariable: "--font-inter",
      weights: ["400 800"],
      styles: ["normal"],
      subsets: ["latin"],
      fallbacks: ["-apple-system", "Helvetica Neue", "Arial", "sans-serif"],
      options: { experimental: { variableAxis: { opsz: [["14", "32"]] } } },
    },
    // The heavy caption type in "How it works" and the feature cards, served the same way.
    {
      provider: fontProviders.google(),
      name: "Montserrat",
      cssVariable: "--font-caption",
      weights: [900],
      styles: ["normal"],
      subsets: ["latin"],
      fallbacks: ["Arial Black", "Helvetica Neue", "Arial", "sans-serif"],
    },
  ],
});

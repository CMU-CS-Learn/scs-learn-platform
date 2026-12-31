import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import path from "path";

// The Griffin School Computing Education Innovation Fund's giving form, fund
// preselected, with advancement's source tracking (Danielle Hoffman,
// 2026-10-27): one tracked link for the site's Give buttons and one for the
// QR code on every video's closing card.
const GIVING_FORM_WEBSITE =
  "https://givenow.cmu.edu/campaigns/42968/donations/new?a=14504178&designation=griffinschoolcomputingeducationinnovationfund";
const GIVING_FORM_YOUTUBE =
  "https://givenow.cmu.edu/campaigns/42968/donations/new?a=14504181&designation=griffinschoolcomputingeducationinnovationfund";

// learn.cs.cmu.edu sends everyone to the Griffin School's CS Learn page on the
// university CMS until our own site is ready there. Temporary (307), so
// browsers don't cache it and we can take the domain back by deleting the rule.
const LEARN_DOMAIN = "learn.cs.cmu.edu";
const LEARN_LANDING_PAGE = "https://www.cs.cmu.edu/learn";

// Link-preview crawlers. They skip the /give redirect and read app/give's
// preview card instead; a card can't come from a redirect, and the giving
// form's own card is a cropped university wordmark. iMessage previews announce
// themselves as facebookexternalhit and Twitterbot.
const PREVIEW_CRAWLERS =
  ".*(LinkedInBot|facebookexternalhit|Facebot|Twitterbot|Slackbot|Discordbot|WhatsApp|TelegramBot|Pinterest|redditbot|Embedly).*";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  // Which deploy an error came from, for Sentry (lib/sentry/options.ts). Vercel
  // sets both at build time; inlining them here lets the browser bundle read
  // them too. Empty off Vercel.
  env: {
    NEXT_PUBLIC_VERCEL_ENV: process.env.VERCEL_ENV ?? "",
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
  },
  images: {
    // Next 16 only serves qualities on this list. 75 is the default; 90 is for
    // the landing page photography, where 75 visibly softens fine detail.
    qualities: [75, 90],
    // AVIF first (smaller), WebP as the fallback.
    formats: ["image/avif", "image/webp"],
    // Default widths plus 1536: a 760px-wide card on a 2x screen, so the
    // landing cards don't jump to the 1920 file.
    deviceSizes: [640, 750, 828, 1080, 1200, 1536, 1920, 2048, 3840],
    // YouTube video thumbnails, for the landing page's click-to-play previews.
    remotePatterns: [new URL("https://i.ytimg.com/vi/**")],
  },
  // Our own giving addresses. The QR code on every video's closing card points
  // at /give/youtube, and a published video can't be re-rendered, so these
  // stay temporary (307) redirects: browsers don't cache them, and changing a
  // destination here moves every video and button at once. A new permanent
  // placement (trailer, flyer) gets its own path and tracked link from
  // advancement.
  async redirects() {
    return [
      {
        source: "/give",
        missing: [{ type: "header", key: "user-agent", value: PREVIEW_CRAWLERS }],
        destination: GIVING_FORM_WEBSITE,
        permanent: false,
      },
      { source: "/give/youtube", destination: GIVING_FORM_YOUTUBE, permanent: false },
      // After the giving rules, so learn.cs.cmu.edu/give and /give/youtube keep
      // reaching the giving form (the first matching rule wins). /privacy, /terms (and
      // the /_next assets it loads) stay on learn.cs.cmu.edu: Google's OAuth
      // consent screen and the YouTube API audit need a privacy policy and terms there.
      // /give and /og/ stay too: /give only gets this far for a preview crawler,
      // which needs the card page and its image.
      {
        source: "/:path((?!privacy$|terms$|give$|og/|_next/).*)",
        has: [{ type: "host", value: LEARN_DOMAIN }],
        destination: LEARN_LANDING_PAGE,
        permanent: false,
      },
    ];
  },
};

// Sentry's build step (docs/SENTRY.md). Source maps are uploaded only when
// SENTRY_AUTH_TOKEN is set at build time, along with SENTRY_ORG and
// SENTRY_PROJECT. Without the token the build output is left alone and nothing
// is printed, so a build never fails or warns for lack of it.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { upload: uploadSourceMaps, injectDebugIds: uploadSourceMaps },
  silent: !uploadSourceMaps,
  // A failed upload (an expired token, Sentry being down) must not fail a deploy.
  errorHandler: (error) => console.warn(`Sentry source map upload failed: ${error.message}`),
  // The build plugin reports its own usage to Sentry unless told not to.
  telemetry: false,
  // Tracing is off. So leave Sentry's tracing code out of the bundles, do not
  // rewrite the server's dependencies (the Anthropic SDK is one) to trace them,
  // and keep the list of routes out of the browser bundle. All three lines
  // would have to go before tracing is turned on.
  bundleSizeOptimizations: { excludeTracing: true },
  buildTimeInstrumentation: false,
  routeManifestInjection: false,
});

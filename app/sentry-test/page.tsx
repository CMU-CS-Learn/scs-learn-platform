import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ThrowButton } from "./throw-button";

// Throws on purpose, so a preview deploy can show that errors reach Sentry
// (docs/SENTRY.md). Exists only on Vercel preview deploys and under `next dev`;
// everywhere else, production included, it answers 404.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sentry test", robots: { index: false } };

export default function SentryTestPage() {
  if (process.env.VERCEL_ENV !== "preview" && process.env.NODE_ENV !== "development") notFound();

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-8">
      <h1 className="text-xl font-semibold">Sentry test</h1>
      <p>Each of these throws an error on purpose. This page does not exist in production.</p>
      <ThrowButton />
      <a className="underline" href="/api/sentry-test">
        Throw on the server
      </a>
    </main>
  );
}

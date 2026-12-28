"use client";

import * as Sentry from "@sentry/nextjs";
import DefaultGlobalError from "next/dist/client/components/builtin/global-error";
import { useEffect } from "react";

// Catches an error that nothing else caught and reports it to Sentry
// (docs/SENTRY.md). It then shows the page Next.js shows when this file does not
// exist, so visitors see what they saw before. The import reaches into Next.js
// internals; if an upgrade moves it, render any <html><body> page here instead.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return <DefaultGlobalError error={error} />;
}

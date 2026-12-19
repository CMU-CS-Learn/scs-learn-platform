import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

// Tracked links for personal outreach email (the alumni smoke tests). Each
// recipient gets their own code, so a click here tells us who clicked which
// link without Google Analytics, which CMU accounts can't open. We log the
// click to outreach_clicks and send the reader on with a 307. Logging never
// blocks the redirect: a failed insert still forwards.
const LANDING_PAGE = "https://www.cs.cmu.edu/learn";
const DESTINATIONS: Record<string, string> = {
  site: `${LANDING_PAGE}?utm_source=alumni_email&utm_medium=email&utm_campaign=alumni_smoke_test_3_2026_12&utm_content=site`,
  join: `${LANDING_PAGE}?utm_source=alumni_email&utm_medium=email&utm_campaign=alumni_smoke_test_3_2026_12&utm_content=join`,
  youtube: "https://www.youtube.com/@CMULearn",
};

const CODE_PATTERN = /^[a-z0-9]{4,16}$/;

async function track(request: Request, params: Promise<{ code: string; link: string }>) {
  const { code, link } = await params;
  const destination = DESTINATIONS[link] ?? LANDING_PAGE;

  if (CODE_PATTERN.test(code)) {
    try {
      await createServiceClient()
        .from("outreach_clicks")
        .insert({
          code,
          link,
          method: request.method,
          user_agent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
        });
    } catch (error) {
      console.error("outreach click not logged", error);
    }
  }

  return NextResponse.redirect(destination, { status: 307, headers: { "Cache-Control": "no-store" } });
}

// Link scanners often send HEAD; we log those too and tell them apart by method.
export const GET = track;
export const HEAD = track;

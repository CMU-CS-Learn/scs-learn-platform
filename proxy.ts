import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Two jobs, both from @supabase/ssr's Next.js recipe:
 *
 * 1. Refresh the learner's Supabase session cookie. Server Components can't
 *    write cookies, so without this an expired access token is never
 *    rotated and the learner gets silently signed out mid-course.
 * 2. Require a signed-in user on every app route. Learner-keyed rows
 *    (lesson_completions, quiz_submissions, lti_results, autolab_scores) are
 *    keyed by the user's id - the same id Cogniterra creates its account
 *    against - so there is no anonymous fallback. Instructor routes need a
 *    session too; whether that session is an *instructor* is checked one level
 *    down by requireInstructor() (lib/instructor/data/current-instructor.ts),
 *    which every instructor page and server action calls.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  // getUser() (not getSession()) revalidates the token with Supabase Auth,
  // so a forged or revoked cookie can't pass the gate.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const { pathname, search } = request.nextUrl;
    // A course's lesson page opens signed out as a free preview: the page
    // itself withholds everything but the first lesson (getPreviewCourse).
    if (/^\/student\/[^/]+\/learn\/?$/.test(pathname)) {
      return response;
    }
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/student/:path*",
    "/instructor/:path*",
    "/instructor-access",
    "/account/:path*",
    "/dashboard",
    "/admin/:path*",
    "/api/lti/launch/:path*",
    "/api/autolab/sync",
  ],
};

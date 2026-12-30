import Link from "next/link";
import { ROUTES } from "./links";

/**
 * CMU brand rule: the official Griffin School logo sits top left on every page, never redrawn.
 * At the top of the page the full mark hangs out of the bar. On scroll every word fades, the red block
 * shrinks into the bar, then "CMU" and the school name fade in together, so the small CMU box never shows
 * on its own. The header sets `is-top` / `is-s`; the steps are in v5.css (c-header).
 */
export default function HeaderLogo() {
  return (
    <Link className="lk" href={ROUTES.home} aria-label="CS Learn home, Carnegie Mellon University Kenneth C. Griffin School of Computer Science">
      <span className="lk-panel">
        <img src="/v5/mark-name-black.svg" alt="" />
      </span>
      <span className="lk-red">
        <img className="lk-word" src="/v5/mark-wordmark-white.svg" alt="" />
        <img className="lk-cmu" src="/v5/mark-cmu-white.svg" alt="" />
      </span>
      <span className="lk-name">
        <img src="/v5/mark-name-white.svg" alt="" />
      </span>
    </Link>
  );
}

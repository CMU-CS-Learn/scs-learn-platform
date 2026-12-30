import Link from "next/link";
import type { ReactNode } from "react";

/** The arrow inside every red button. */
export function ArrowUpRight() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" aria-hidden="true">
      <path d="M6.5 17.5L17 7M8.5 7H17v8.5" />
    </svg>
  );
}

export function ArrowRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function ExtArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M7 17L17 7M8 7h9v9" />
    </svg>
  );
}

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="tip">
      <button className="tipbtn" type="button" aria-label={label}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
      </button>
      <span className="tipbox" role="tooltip">{children}</span>
    </span>
  );
}

type BtnRedProps = {
  href: string;
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
  icon?: ReactNode;
};

/** Primary CTA: square, Carnegie Red, the fill slides across on hover. */
export function BtnRed({ href, children, className = "", style, icon }: BtnRedProps) {
  const inner = (
    <>
      <span className="bi">{icon ?? <ArrowUpRight />}</span>
      <span className="bt">{children}</span>
    </>
  );
  const cls = `btn-red ${className}`.trim();
  if (href.startsWith("/") && !href.startsWith("//")) {
    return (
      <Link className={cls} href={href} style={style}>
        {inner}
      </Link>
    );
  }
  return (
    <a className={cls} href={href} style={style}>
      {inner}
    </a>
  );
}

/** Second choice next to a red button: outlined on dark, plain grey on light. Keeps one red button per section. */
export function BtnSecondary({ href, children, onLight = false }: { href: string; children: ReactNode; onLight?: boolean }) {
  const cls = onLight ? "btn-quiet" : "btn-sec";
  return href.startsWith("/") && !href.startsWith("//") ? (
    <Link className={cls} href={href}>
      {children}
    </Link>
  ) : (
    <a className={cls} href={href}>
      {children}
    </a>
  );
}

/** "More courses are on the way": a full screen above the footer on catalog and course pages. */
export function MoreCoursesBand() {
  return (
    <section style={{ position: "relative", minHeight: "var(--screen)", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", color: "var(--white)", overflow: "hidden" }}>
      <img src="/v5/support-students.jpg" alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "center 12%" }} />
      <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.66)" }} />
      <div style={{ position: "relative", padding: "72px 24px" }}>
        <h2 className="serif" style={{ margin: 0, fontSize: "var(--fs-h1)", fontWeight: 700, lineHeight: 1.1 }}>
          More courses are on the way
        </h2>
        <BtnRed href="/#early-access" style={{ marginTop: 32 }}>
          Get Early Access
        </BtnRed>
      </div>
    </section>
  );
}

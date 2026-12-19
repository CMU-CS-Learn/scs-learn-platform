import Link from "next/link";
import Header from "./Header";
import Footer from "./Footer";
import { ArrowRight, ExtArrow } from "./ui";
import { ROUTES } from "./links";

const hic = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "square" as const, "aria-hidden": true, className: "hic" };

export default function InstructorPage() {
  return (
    <div className="v5 p-instructor">
      <div style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="courses" />
        <main id="main-content">
          <section className="vx" aria-labelledby="vx-title">
            <video className="vxv" autoPlay muted loop playsInline preload="auto" poster="/v5/prof-poster.jpg" aria-hidden="true">
              <source src="/v5/prof-loop.mp4" type="video/mp4" />
            </video>
            <div className="wrap vxin">
              <div className="on-dark vxcr">
                <nav aria-label="Breadcrumb">
                  <ol className="crumbs">
                    <li>
                      <Link href={ROUTES.home}>Home</Link>
                    </li>
                    <li>
                      <Link href={ROUTES.courses}>Find a course</Link>
                    </li>
                    <li>
                      <Link href={ROUTES.course15110}>Principles of Computing</Link>
                    </li>
                    <li>
                      <span aria-current="page">Franceska Xhakaj</span>
                    </li>
                  </ol>
                </nav>
              </div>
              <div className="vxtext">
                <h1 id="vx-title" className="vxh">
                  Franceska Xhakaj
                </h1>
                <p className="vxsub">Assistant Teaching Professor</p>
                <p className="vxsub2">Computer Science Department and Human-Computer Interaction Institute</p>
                <div className="ilinks">
                  <a className="ext" href="https://www.franceskaxhakaj.com">
                    Personal website <ExtArrow />
                  </a>
                  <a className="ext" href="https://scholar.google.com/citations?user=Pat5Ji0AAAAJ">
                    Google Scholar <ExtArrow />
                  </a>
                </div>
              </div>
            </div>
            {/* Welcome video not ready yet: the play mark is decorative until it is. */}
            <span className="vxplay" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 4.5v15l13-7.5z" fill="currentColor" />
              </svg>
            </span>
          </section>

          <section className="wrap" style={{ paddingTop: 88, paddingBottom: 88 }}>
            <div className="ibody">
              <div>
                <h2 className="h2">About Franceska</h2>
                <div style={{ maxWidth: "62ch", fontSize: "var(--fs-body-l)", lineHeight: 1.7 }}>
                  <p style={{ margin: 0 }}>
                    Franceska Xhakaj is an Assistant Teaching Professor in the Computer Science Department and the Human-Computer Interaction Institute at Carnegie Mellon. She teaches 15-110 Principles of Computing, the course many students take as their first step into programming.
                  </p>
                  <p style={{ margin: "18px 0 0" }}>
                    Her research looks at how data and technology can help teachers improve their practice. She worked on EduSense, a classroom sensing system that gives instructors feedback on their teaching, and Luna, a teacher dashboard for intelligent tutoring systems.
                  </p>
                  <p style={{ margin: "18px 0 0" }}>
                    She earned her Ph.D. and M.S. in Human-Computer Interaction at Carnegie Mellon and her B.S. in Computer Science at Lafayette College. In 2019 she received the School of Computer Science’s Alan J. Perlis Graduate Student Teaching Award.
                  </p>
                </div>
              </div>
              <div className="iside">
                <h3 className="ihead">
                  <svg {...hic}>
                    <circle cx="11" cy="11" r="6" />
                    <path d="M20 20l-4.5-4.5" />
                  </svg>
                  Research
                </h3>
                <ul className="ilist">
                  <li>Learning technologies</li>
                  <li>Classroom sensing and teacher feedback</li>
                  <li>Computer science education</li>
                </ul>
                <h3 className="ihead">
                  <svg {...hic}>
                    <path d="M6 3h9l4 4v14H6z" />
                    <path d="M9 11h7M9 15h7" />
                  </svg>
                  Selected publications
                </h3>
                <ul className="ilist pubs">
                  <li>
                    <strong>EduSense: Practical Classroom Sensing at Scale</strong>
                    <span>ACM IMWUT, 2019</span>
                  </li>
                  <li>
                    <strong>Classroom Digital Twins with Instrumentation-Free Gaze Tracking</strong>
                    <span>CHI, 2021</span>
                  </li>
                </ul>
                <h3 className="ihead">
                  <svg {...hic}>
                    <path d="M3 9l9-5 9 5-9 5z" />
                    <path d="M7 11.5V16c3 2 7 2 10 0v-4.5" />
                  </svg>
                  Teaches at CMU
                </h3>
                <ul className="ilist">
                  <li>15-110 Principles of Computing</li>
                  <li>15-121 Introduction to Data Structures</li>
                  <li>15-890 CS Pedagogy</li>
                </ul>
              </div>
            </div>
          </section>

          <section className="wrap" style={{ paddingBottom: 104 }}>
            <h2 className="h2">On CS Learn</h2>
            <article className="gcard">
              <img src="/v5/cov-15110.jpg" alt="" style={{ width: "100%", aspectRatio: "760 / 424", objectFit: "cover", display: "block" }} />
              <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "22px 24px 24px" }}>
                <Link className="serif" href={ROUTES.course15110} style={{ color: "var(--black)", textDecoration: "none", fontSize: "var(--fs-h3)", fontWeight: 700, lineHeight: 1.15 }}>
                  Principles of Computing
                </Link>
                <p style={{ margin: "14px 0 0", fontSize: "var(--fs-body)", lineHeight: 1.55 }}>Start programming in Python, with no experience needed.</p>
                <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <span className="chip">Undergraduate level</span>
                </div>
                <Link className="more" href={ROUTES.course15110} style={{ marginTop: 20, alignSelf: "flex-start" }}>
                  View Course <ArrowRight />
                </Link>
              </div>
            </article>
          </section>
        </main>
        <Footer />
      </div>
    </div>
  );
}

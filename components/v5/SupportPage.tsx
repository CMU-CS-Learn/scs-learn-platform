import Link from "next/link";
import Header from "./Header";
import Footer from "./Footer";
import Supporters from "./Supporters";
import { BtnRed } from "./ui";
import { EXTERNAL, ROUTES } from "./links";
import { SCS_LEARN_YOUTUBE_SUBSCRIBE_URL } from "@/components/landing/links";

// What it takes to keep a course free, in the order the work happens.
const WORK: { title: string; text: string }[] = [
  { title: "Record real classes.", text: "We record full semesters of lectures in Carnegie Mellon classrooms, so you see the course the way our students do." },
  { title: "Protect students’ privacy.", text: "Before a lecture goes public, a reviewer watches all of it, and we remove the faces, voices and names of students in the room." },
  { title: "Make every lecture easy to follow.", text: "We edit each lecture and correct its captions, so you can follow along wherever you are." },
  { title: "Build what comes next.", text: "Carnegie Mellon students are building hands-on lessons, practice problems and an AI tutor, so you can do more than watch." },
];

export default function SupportPage() {
  return (
    <div className="v5 p-home p-support">
      <div className="v41" style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="support" />
        <main id="main-content">
          <section className="sup41 sup-hero" aria-labelledby="support-h">
            <img src="/v5/support-students.jpg" alt="" />
            <div className="ov" aria-hidden="true" />
            <div style={{ position: "relative", padding: "80px 24px", display: "flex", flexDirection: "column", alignItems: "center" }}>
              <h1 id="support-h" className="sup-h1">
                Support CS Learn
              </h1>
              <p className="sup-lead">Every CS Learn course is free. Your gift helps keep it that way.</p>
              <div style={{ display: "flex", gap: 20, flexWrap: "wrap", justifyContent: "center", marginTop: 36 }}>
                <BtnRed href={ROUTES.give} className="eq">
                  Give as an individual
                </BtnRed>
                <BtnRed href={EXTERNAL.partnerships} className="eq">
                  Become a corporate sponsor
                </BtnRed>
              </div>
            </div>
          </section>

          <section className="wrap sup-work" aria-labelledby="work-h">
            <h2 id="work-h" className="h2">
              Where your gift goes
            </h2>
            <p className="sup-sub">Free to watch doesn’t mean free to make. Here is what goes into every course.</p>
            <ol>
              {WORK.map((w) => (
                <li key={w.title}>
                  <h3>{w.title}</h3>
                  <p>{w.text}</p>
                </li>
              ))}
            </ol>
            <p className="sup-note">CS Learn is built by a team of Carnegie Mellon students, and gifts help us hire them.</p>
          </section>

          <section className="wrap sup-ways" aria-labelledby="ways-h">
            <h2 id="ways-h" className="h2">
              Ways to give
            </h2>
            <div className="sup-cards">
              <div className="sup-card">
                <h3>As an individual</h3>
                <p>Gifts of any size go to the Griffin School’s Computing Education Innovation Fund, which supports CS Learn. You give through Carnegie Mellon’s secure giving site.</p>
                <BtnRed href={ROUTES.give} className="on-light">Give to CS Learn</BtnRed>
              </div>
              <div className="sup-card">
                <h3>As a company</h3>
                <p>Companies can sponsor CS Learn through the Griffin School’s corporate partnerships program, with cash or in-kind support such as computing.</p>
                <BtnRed href={EXTERNAL.partnerships} className="on-light">Become a corporate sponsor</BtnRed>
              </div>
            </div>
          </section>

          <section className="wrap sup-other" aria-labelledby="other-h">
            <h2 id="other-h" className="h2">
              Other ways to help
            </h2>
            <ul>
              <li>
                <a href={SCS_LEARN_YOUTUBE_SUBSCRIBE_URL}>Subscribe on YouTube</a> so you hear when new courses arrive.
              </li>
              <li>Share a lecture with someone who would enjoy it.</li>
              <li>
                <Link href="/about#contact">Tell us</Link> what would make CS Learn better for you.
              </li>
            </ul>
          </section>

          <Supporters />
        </main>
        <Footer />
      </div>
    </div>
  );
}

import Header from "./Header";
import Footer from "./Footer";
import Contact from "./Contact";
import WhyCards from "./WhyCards";
import { BtnRed } from "./ui";
import { TEAM, THANKS } from "./data";
import { ROUTES } from "./links";

export default function AboutPage() {
  return (
    <div className="v5 p-about">
      <div style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="about" />
        <main id="main-content">
          <section className="vhero" style={{ position: "relative", display: "flex", alignItems: "flex-end", justifyContent: "center", textAlign: "center", color: "var(--white)", overflow: "hidden" }}>
            <video autoPlay muted loop playsInline preload="auto" poster="/v5/about-hero-poster.jpg" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "center top" }}>
              <source src="/v5/about-hero.mp4" type="video/mp4" />
            </video>
            <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(0,0,0,0.25) 0%, rgba(0,0,0,0.35) 38%, rgba(0,0,0,0.78) 62%, rgba(0,0,0,0.88) 100%)" }} />
            <div style={{ position: "relative", maxWidth: 1120, padding: "0 32px 88px" }}>
              <p className="rise" style={{ margin: "0 0 20px", fontSize: "var(--fs-small)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--white)", display: "inline-block", background: "var(--cmu-red)", padding: "6px 12px" }}>
                Our mission
              </p>
              <h1 className="serif rise d1" style={{ margin: "0 auto", fontSize: "clamp(36px, 4vw, var(--fs-display))", fontWeight: 400, lineHeight: 1.12, letterSpacing: "-0.02em" }}>
                <span style={{ display: "block" }}>To enable anyone, anywhere, to learn</span>
                <span style={{ display: "block" }}>computer science the CMU way.</span>
              </h1>
              <p className="rise d2" style={{ margin: "24px auto 0", maxWidth: "28em", fontSize: "var(--fs-body-l)", fontWeight: 500, lineHeight: 1.45, color: "var(--steel)" }}>
                Watch free lectures from CMU faculty today. CMU students are building a platform for self-paced learning.
              </p>
            </div>
          </section>

          <section id="why" className="why5" aria-labelledby="why-h">
            <div className="wrap">
              <div className="whyhead">
                <h2 id="why-h" className="h2" style={{ margin: 0 }}>
                  Our philosophy
                </h2>
                <span className="sbar" aria-hidden="true" />
              </div>
              <WhyCards />
              <div className="whycta">
                <BtnRed href={ROUTES.earlyAccess} className="on-light">
                  Get Early Access
                </BtnRed>
              </div>
            </div>
          </section>

          <section id="team" className="wrap asec ctr" style={{ paddingTop: 104, paddingBottom: 112 }}>
            <h2 className="h2">Meet our team</h2>
            <ul className="team" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {TEAM.map((p) => (
                <li key={p.name} className="tcard">
                  <div className="tph">
                    <img src={p.img} alt={p.img.endsWith("carnegie.jpg") ? `Andrew Carnegie, standing in until ${p.name}'s photo arrives` : p.name} loading="lazy" />
                  </div>
                  <span className="tname">{p.name}</span>
                  <span className="trole">{p.role}</span>
                </li>
              ))}
            </ul>
            <div className="tthanks">
              <h3>Special thanks</h3>
              <ul>
                {THANKS.map((t) => (
                  <li key={t.who}>
                    <span className="twho">{t.who}</span>
                    <span className="twhat">{t.what}</span>
                  </li>
                ))}
              </ul>
              <p className="tfac">And every faculty member who let us record their course.</p>
            </div>
          </section>

          <Contact />
        </main>
        <Footer />
      </div>
    </div>
  );
}

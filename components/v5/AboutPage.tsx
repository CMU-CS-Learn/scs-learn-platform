import Header from "./Header";
import Footer from "./Footer";
import Contact from "./Contact";
import PromiseCards from "./PromiseCards";
import { BtnRed } from "./ui";
import { TEAM, THANKS } from "./data";
import { ROUTES } from "./links";
import { MISSION, OPENING, OPENINGS, PRINCIPLES } from "./charter";

export default function AboutPage() {
  const opening = OPENINGS[OPENING];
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
              <h1 className="serif rise d1 amission">{MISSION}</h1>
            </div>
          </section>

          <section id="story" className="aopen" aria-labelledby="story-h">
            <div className="wrap aopen-in">
              <div>
                <h2 id="story-h" className="h2">
                  {opening.tagline}
                </h2>
                <span className="sbar" aria-hidden="true" />
              </div>
              <div className="aopen-body">
                {opening.paras.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
            </div>
          </section>

          <section id="promise" className="why5" aria-labelledby="promise-h">
            <div className="wrap">
              <div className="whyhead">
                <h2 id="promise-h" className="h2" style={{ margin: 0 }}>
                  The CS Learn Promise
                </h2>
                <span className="sbar" aria-hidden="true" />
                <p className="plead">What anyone who comes to CS Learn can count on.</p>
              </div>
              <PromiseCards />
              <div className="whycta">
                <BtnRed href={ROUTES.earlyAccess} className="on-light">
                  Get Early Access
                </BtnRed>
              </div>
            </div>
          </section>

          <section id="how" className="wrap ahow" aria-labelledby="how-h">
            <h2 id="how-h" className="h2">
              How we build
            </h2>
            <ol>
              {PRINCIPLES.map((x) => (
                <li key={x.title}>
                  <h3>{x.title}</h3>
                  <p>{x.text}</p>
                </li>
              ))}
            </ol>
          </section>

          <section id="team" className="wrap asec ctr" style={{ paddingTop: 40, paddingBottom: 112 }}>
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

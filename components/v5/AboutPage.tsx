import Header from "./Header";
import Footer from "./Footer";
import Contact from "./Contact";
import PromiseCards from "./PromiseCards";
import { TEAM, THANKS } from "./data";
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
            <div style={{ position: "relative", maxWidth: 1120, padding: "0 32px 112px" }}>
              <h1 className="serif rise d1 amission">{MISSION}</h1>
            </div>
          </section>

          <section id="story" className="s6 wh" aria-labelledby="story-h">
            <div className="wrap aopen-in">
              <h2 id="story-h" className="h6h">
                {opening.tagline}
              </h2>
              <div className="aopen-body">
                {opening.paras.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
            </div>
          </section>

          <section id="promise" className="s6 gr" aria-labelledby="promise-h">
            <div className="wrap">
              <h2 id="promise-h" className="h6h">
                The CS Learn Promise
              </h2>
              <PromiseCards />
            </div>
          </section>

          <section id="how" className="s6 bk" aria-labelledby="how-h">
            <div className="wrap">
              <h2 id="how-h" className="h6h">
                How we build
              </h2>
              <ol className="cards">
                {PRINCIPLES.map((x, i) => (
                  <li className="kc" key={x.title}>
                    <span className="kn" aria-hidden="true">
                      {i + 1}
                    </span>
                    <h3>{x.title}</h3>
                    <p>{x.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          <section id="team" className="s6 wh tsec" aria-labelledby="team-h">
            <div className="wrap">
              <h2 id="team-h" className="h6h">
                Meet our team
              </h2>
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
            </div>
          </section>

          <section id="thanks" className="s6 gr" aria-labelledby="thanks-h">
            <div className="wrap">
              <h2 id="thanks-h" className="h6h">
                Special thanks
              </h2>
              <ul className="cards thx">
                <li className="kc big">
                  <h3>Every faculty member</h3>
                  <p>who let us record their course</p>
                </li>
                {THANKS.map((t) => (
                  <li className="kc" key={t.who}>
                    <h3>{t.who}</h3>
                    <p>{t.what}</p>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <Contact />
        </main>
        <Footer />
      </div>
    </div>
  );
}

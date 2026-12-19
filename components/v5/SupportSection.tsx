import Supporters from "./Supporters";
import { BtnRed } from "./ui";
import { EXTERNAL, ROUTES } from "./links";

/** "Support CS Learn": giving options plus the supporter wall. Shared by the homepage and /support. */
export default function SupportSection() {
  return (
    <section id="support" aria-labelledby="support-h">
      <div className="sup41">
        <img src="/v5/support-students.jpg" alt="" />
        <div className="ov" aria-hidden="true" />
        <div style={{ position: "relative", padding: "80px 24px", display: "flex", flexDirection: "column", alignItems: "center" }}>
          <h2 id="support-h" style={{ margin: 0, fontFamily: "var(--font-serif)", fontWeight: 700, fontSize: "clamp(40px, 5vw, 68px)", lineHeight: 1.06 }}>
            Support CS Learn
          </h2>
          <p style={{ margin: "18px auto 0", maxWidth: "34em", fontSize: "var(--fs-body-l)", lineHeight: 1.55 }}>Keep the real CMU courses free for anyone, anywhere.</p>
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap", justifyContent: "center", marginTop: 36 }}>
            <BtnRed href={ROUTES.give} className="eq">
              Give as an individual
            </BtnRed>
            <BtnRed href={EXTERNAL.partnerships} className="eq">
              Become a corporate sponsor
            </BtnRed>
          </div>
        </div>
      </div>
      <Supporters />
    </section>
  );
}

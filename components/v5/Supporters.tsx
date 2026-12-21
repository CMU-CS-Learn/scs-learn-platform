export default function Supporters() {
  return (
    <section
      id="supporters"
      className="wrap"
      style={{ fontFamily: "var(--font-sans)", color: "var(--black)", display: "flex", alignItems: "center", justifyContent: "center", gap: 48, flexWrap: "wrap", paddingTop: 40, paddingBottom: 40 }}
    >
      <p style={{ margin: 0, fontSize: "var(--fs-small)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--iron)" }}>Supported by</p>
      <img src="/v5/supporter-modal.png" alt="Modal" style={{ height: 28, width: "auto", display: "block" }} />
      <span style={{ display: "block", fontWeight: 700, fontSize: 30, lineHeight: "28px", letterSpacing: "-0.5px" }}>NSF ACCESS</span>
    </section>
  );
}

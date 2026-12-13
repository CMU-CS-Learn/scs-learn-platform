"use client";

import { useState } from "react";
import { ArrowUpRight } from "./ui";
import { CONTACT_EMAIL } from "./links";

/** "Get in touch": collapsed by default; the form opens below the button. */
export default function Contact() {
  const [open, setOpen] = useState(false);

  // No backend for messages yet: open the visitor's mail app with the message filled in.
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const subject = `CS Learn: message from ${f.get("name") || "a visitor"} (${f.get("role")})`;
    const body = `${f.get("message") ?? ""}\n\n${f.get("name") ?? ""}\n${f.get("email") ?? ""}`;
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  return (
    <div className="c-contact">
      <section id="contact" className="git" aria-labelledby="git-h">
        <img src="/v5/hero-cmu-learner.jpg" alt="" />
        <div className="ov" aria-hidden="true" />
        <div className="wrap gin">
          <div className="gcol">
            <h2 id="git-h">Get in touch</h2>
            <p className="glead">
              Questions about a course, teaching or partnering? Email{" "}
              <a className="gmail" href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>
            </p>
            <button className="gtog" type="button" aria-expanded={open} aria-controls="git-form" onClick={() => setOpen(!open)}>
              <span>Write us an email</span>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : "none" }}>
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            {open && (
              <form id="git-form" className="gform" aria-label="Write us an email" onSubmit={onSubmit}>
                <div className="grow">
                  <label className="fld">
                    <span>Name</span>
                    <input type="text" name="name" autoComplete="name" required />
                  </label>
                  <label className="fld">
                    <span>Email</span>
                    <input type="email" name="email" autoComplete="email" required />
                  </label>
                </div>
                <label className="fld">
                  <span>Your role</span>
                  <select name="role">
                    <option>Learner</option>
                    <option>Faculty member</option>
                    <option>Partner or sponsor</option>
                    <option>Press</option>
                    <option>Other</option>
                  </select>
                </label>
                <label className="fld">
                  <span>Message</span>
                  <textarea name="message" rows={7} required />
                </label>
                <p>Review and send your message in your email app.</p>
                <div className="gact">
                  <button className="btn-red gsend" type="submit">
                    <span className="bi">
                      <ArrowUpRight />
                    </span>
                    <span className="bt">Open email draft</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

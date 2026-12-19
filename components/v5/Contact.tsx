"use client";

import { useActionState, useState } from "react";
import { ArrowUpRight } from "./ui";
import { sendContactMessage, type ContactMessageState } from "@/lib/landing/contact-message";

const INITIAL: ContactMessageState = { status: "idle" };

/** "Get in touch": collapsed by default; the form opens below the button.
    Messages go to the contact_messages table, so no email address is published here. */
export default function Contact() {
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);
  const [state, formAction, pending] = useActionState(sendContactMessage, INITIAL);

  function toggle() {
    if (!open) setOpenedAt(Date.now());
    setOpen(!open);
  }

  return (
    <div className="c-contact">
      <section id="contact" className="git" aria-labelledby="git-h">
        <img src="/v5/hero-cmu-learner.jpg" alt="" />
        <div className="ov" aria-hidden="true" />
        <div className="wrap gin">
          <div className="gcol">
            <h2 id="git-h">Get in touch</h2>
            <p className="glead">Questions about a course, teaching or partnering? Send us a message and we’ll get back to you.</p>
            <button className="gtog" type="button" aria-expanded={open} aria-controls="git-form" onClick={toggle}>
              <span>Send us a message</span>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" aria-hidden="true" style={{ transform: open ? "rotate(180deg)" : "none" }}>
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            {open && state.status === "done" && (
              <div id="git-form" className="gform" role="status">
                <p style={{ margin: 0, fontSize: "var(--fs-body-l)", fontWeight: 700 }}>Thanks. Your message is on its way to the CS Learn team.</p>
              </div>
            )}
            {open && state.status !== "done" && (
              <form id="git-form" className="gform" aria-label="Send us a message" action={formAction}>
                <input type="hidden" name="rendered_at" value={openedAt} />
                {/* Hidden from people; bots that fill it in are dropped quietly. */}
                <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
                  <label>
                    Website
                    <input type="text" name="website" tabIndex={-1} autoComplete="off" />
                  </label>
                </div>
                <div className="grow">
                  <label className="fld">
                    <span>Name</span>
                    <input type="text" name="name" autoComplete="name" maxLength={120} required />
                  </label>
                  <label className="fld">
                    <span>Email</span>
                    <input type="email" name="email" autoComplete="email" maxLength={254} required />
                  </label>
                </div>
                <label className="fld">
                  <span>I am a</span>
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
                  <textarea name="message" rows={7} maxLength={5000} required />
                </label>
                {state.status === "error" && (
                  <p role="alert" style={{ margin: 0, color: "var(--cmu-red)", fontWeight: 700 }}>
                    {state.message}
                  </p>
                )}
                <div className="gact">
                  <button className="btn-red gsend" type="submit" disabled={pending}>
                    <span className="bi">
                      <ArrowUpRight />
                    </span>
                    <span className="bt">{pending ? "Sending…" : "Send message"}</span>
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

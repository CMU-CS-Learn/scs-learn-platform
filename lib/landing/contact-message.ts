"use server";

import { createAdminClient } from "@/lib/supabase/admin";

export type ContactMessageState =
  | { status: "idle" }
  | { status: "done" }
  | { status: "error"; message: string };

const ROLES = ["Learner", "Faculty member", "Partner or sponsor", "Press", "Other"];
const MAX_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;
const MAX_MESSAGE_LENGTH = 5000;
// A person takes longer than this to fill in the form; a bot usually doesn't.
const MIN_FILL_MS = 3000;

/**
 * About-page "Get in touch". Stores the message in contact_messages (see
 * supabase/migrations/20261219170618_add_contact_messages.sql). Two quiet spam checks: a
 * hidden "website" field that people never see but bots fill in, and a
 * minimum time between the form rendering and the submit. Either one trips
 * a fake success, so a bot learns nothing.
 */
export async function sendContactMessage(_prev: ContactMessageState, formData: FormData): Promise<ContactMessageState> {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const roleInput = String(formData.get("role") ?? "");
  const message = String(formData.get("message") ?? "").trim();
  const honeypot = String(formData.get("website") ?? "");
  const renderedAt = Number(formData.get("rendered_at") ?? 0);

  if (honeypot !== "" || !renderedAt || Date.now() - renderedAt < MIN_FILL_MS) {
    return { status: "done" };
  }
  if (name === "" || name.length > MAX_NAME_LENGTH) {
    return { status: "error", message: "Enter your name." };
  }
  if (email.length > MAX_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: "error", message: "Enter a valid email address." };
  }
  if (message === "" || message.length > MAX_MESSAGE_LENGTH) {
    return { status: "error", message: `Write a message of up to ${MAX_MESSAGE_LENGTH} characters.` };
  }
  const role = ROLES.includes(roleInput) ? roleInput : "Other";

  const admin = createAdminClient();
  if (!admin) {
    console.error("sendContactMessage: SUPABASE_SERVICE_ROLE_KEY is not configured");
    return { status: "error", message: "Messages are unavailable right now. Please try again later." };
  }

  const { error } = await admin.from("contact_messages").insert({ name, email, role, message });
  if (error) {
    // Most likely the migration hasn't been run yet.
    console.error("sendContactMessage:", error.message);
    return { status: "error", message: "Messages are unavailable right now. Please try again later." };
  }

  return { status: "done" };
}

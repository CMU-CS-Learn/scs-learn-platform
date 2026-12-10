// Every URL the v5 pages use, in one place.
export { SCS_LEARN_YOUTUBE_URL } from "@/components/landing/links";

export const ROUTES = {
  home: "/",
  courses: "/courses",
  about: "/about",
  course15110: "/courses/15-110",
  franceska: "/instructors/franceska-xhakaj",
  earlyAccess: "/#early-access",
  support: "/#support",
  give: "/give",
} as const;

export const EXTERNAL = {
  scs: "https://www.cs.cmu.edu/",
  scsResearch: "https://www.cs.cmu.edu/research/index",
  cmuOnline: "https://www.cmu.edu/online/",
  scsExecEd: "https://exec.cs.cmu.edu/",
  scsEducation: "https://www.cs.cmu.edu/education/index",
  partnerships: "https://www.cs.cmu.edu/partnerships/index",
} as const;

// Same contact address the Terms and Privacy pages use.
// TODO(design): the v5 mockups show learn@andrew.cmu.edu; switch once that list exists.
export const CONTACT_EMAIL = "pcompeau@andrew.cmu.edu";

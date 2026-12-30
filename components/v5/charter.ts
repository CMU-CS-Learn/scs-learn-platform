// Copy from the CS Learn charter ("What should CS Learn stand for?", draft for the 12/21/2026 team meeting).
// The mission is the same in both openings; the team picks an opening by 12/23. Flip OPENING to switch.

export const MISSION = "We help people everywhere learn computer science from Carnegie Mellon faculty, for free.";

type Opening = { tagline: string; paras: string[] };

export const OPENINGS: Record<1 | 2, Opening> = {
  1: {
    tagline: "Curiosity is the starting point.",
    paras: [
      "Whatever made you curious about computing, there is a Carnegie Mellon class that takes the question seriously. You don’t need to know where it leads yet.",
      "Follow your curiosity into a Carnegie Mellon classroom. Watch full lectures from current courses for free, hear how faculty answer students’ questions, and learn at your own pace.",
      "CMU students are building hands-on lessons and an AI tutor so you can try out what you’ve learned, get feedback, and build something of your own.",
    ],
  },
  2: {
    tagline: "Built by CMU students for learners everywhere",
    paras: [
      "Some of the best moments in class happen when a classmate raises a hand and asks exactly what you were wondering. We wanted you to hear the answer, too.",
      "We’re building hands-on lessons and an AI tutor so you can try out what you’ve learned.",
    ],
  },
};

export const OPENING: 1 | 2 = 2;

// v6 (12/24, less text): one short line per card. The full charter wording is in this file's git history.
export const PROMISE: { title: string; text: string }[] = [
  { title: "Free to learn", text: "No cost to watch, practice or learn" },
  { title: "From the real classroom", text: "CMU courses on YouTube now" },
  { title: "Curiosity first", text: "Computing reaches every field" },
  { title: "You belong here", text: "Most of our mailing list lives outside the U.S. and Canada" },
  { title: "Learn by building", text: "Hands-on lessons are in the works" },
];

// The public subset of the charter's "How we build" principles; the rest are internal.
export const PRINCIPLES: { title: string; text: string }[] = [
  { title: "Students lead", text: "Each of us takes an idea all the way to a working version" },
  { title: "AI first", text: "Every project starts by asking what AI could make possible" },
  { title: "Take responsibility for quality", text: "We check every explanation and test every exercise" },
  { title: "Give learners room to think", text: "A good AI tutor asks the next question instead of handing over the answer" },
];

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
    tagline: "Built by CMU students for learners everywhere.",
    paras: [
      "Some of the best moments in class happen when a classmate raises a hand and asks exactly what you were wondering. We wanted you to hear the answer, too.",
      "We’re students from different disciplines at Carnegie Mellon. We built tools that let you watch full lectures from current courses for free, right down to the questions our classmates ask and the answers our professors give.",
      "We’re building hands-on lessons and an AI tutor so you can try out what you’ve learned, get feedback, and build something of your own.",
    ],
  },
};

export const OPENING: 1 | 2 = 2;

export const PROMISE: { title: string; text: string }[] = [
  {
    title: "Free to learn.",
    text: "Every CS Learn course stays free. As we find ways to sustain the project, we’ll keep the full learning experience free, including the practice that makes the ideas stick.",
  },
  {
    title: "From the real classroom.",
    text: "Learn from the faculty teaching Principles of Computing, AI Agents, and other Carnegie Mellon courses. Explore the foundations of computer science and follow a fast-changing field with the people helping to shape it.",
  },
  {
    title: "Curiosity first.",
    text: "How can an algorithm tell us how life evolved? How does a robot learn to work alongside a person? You should be able to follow a question across disciplines, even if you’ve never heard of computational biology or human-robot interaction.",
  },
  {
    title: "You belong here.",
    text: "A beginner and a working engineer might arrive with the same question. We’ll help you find a place to start, understand what a course assumes, and figure out how to fill any gaps.",
  },
  {
    title: "Learn by building.",
    text: "Watching a lecture is a start. You should be able to try the ideas yourself, get feedback, and then build something of your own that we never thought of.",
  },
];

// The public subset of the charter's "How we build" principles; the rest are internal.
export const PRINCIPLES: { title: string; text: string }[] = [
  {
    title: "Students lead.",
    text: "Each of us owns a lane. If we see a better way to teach something, we take it from an idea to a working version and stay with it long enough to see what a learner does with it.",
  },
  {
    title: "AI first.",
    text: "At the start of every project, we ask what AI could make possible for a team our size, try it on a real problem, and check whether it helped.",
  },
  {
    title: "Take responsibility for quality.",
    text: "We’re putting Carnegie Mellon’s name on what we make. We check explanations against the lecture, test every exercise, protect learners’ privacy, and fix errors.",
  },
  {
    title: "Give learners room to think.",
    text: "When you’re stuck, a good AI tutor asks the question that helps you find the answer yourself instead of handing it over. Then we check that you can solve the next problem on your own.",
  },
];

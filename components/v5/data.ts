// Course list for the v5 catalog. Mirrors the design prototype; will move to Supabase later.

export type Course = {
  num: string;
  title: string;
  dept: string;
  teacher: string;
  academic: "Undergraduate" | "Master’s" | "PhD";
  before: string;
  lectures: number;
  now: boolean;
  date: string;
  img: string;
  desc: string;
};

const ROWS: [string, string, string, string, Course["academic"], string, string, string, number, boolean, string, string, string][] = [
  ["07-280", "AI and Machine Learning I", "School of Computer Science", "Nihar Shah", "Undergraduate", "Intermediate", "AI and machine learning", "Programming, probability and statistics", 26, false, "Jan 2027", "", "How machines learn from data: supervised learning, neural networks and the math behind them, with hands-on Python labs."],
  ["10-605", "Machine Learning with Large Datasets", "Machine Learning Department", "William Cohen", "Master’s", "Expert", "AI and machine learning", "Programming, machine learning", 28, true, "", "/v5/cov-10605.jpg", "Scale learning algorithms to data that does not fit on one machine, using MapReduce, Spark and parameter servers."],
  ["11-768", "AI Agents", "Language Technologies Institute", "Daniel Fried and Graham Neubig", "PhD", "Expert", "AI and machine learning", "Programming, machine learning", 24, true, "", "", "Build language-model agents that plan, use tools and write code, and learn to evaluate them honestly."],
  ["11-777", "Multimodal Machine Learning", "Language Technologies Institute", "Louis-Philippe Morency", "PhD", "Expert", "AI and machine learning", "Machine learning, probability and statistics", 26, false, "Jan 2027", "", "Models that combine language, vision and sound: representation, alignment, fusion and the open research problems."],
  ["15-110", "Principles of Computing", "Computer Science Department", "Franceska Xhakaj", "Undergraduate", "Beginner", "Programming basics", "No experience needed", 30, true, "", "/v5/card-15110-bw.jpg", "A first course in programming and computational thinking in Python."],
  ["15-259", "Probability and Computing", "Computer Science Department", "Mor Harchol-Balter, Weina Wang and Feras Saad", "Undergraduate", "Intermediate", "Math for computer science", "Programming, discrete math", 28, false, "Jan 2027", "", "Probability as computer scientists use it: randomized algorithms, Markov chains and the analysis of real systems."],
  ["15-442", "Machine Learning Systems", "Computer Science Department", "Tianqi Chen and Zhihao Jia", "Undergraduate", "Intermediate", "AI and machine learning", "Programming, machine learning", 26, true, "", "", "How deep learning frameworks, compilers and GPU runtimes work, and how to make models train and serve faster."],
  ["17-214", "Principles of Software Construction", "Software and Societal Systems", "Hammad Ahmad", "Undergraduate", "Intermediate", "Software engineering", "Programming", 27, true, "", "/v5/cov-17214.jpg", "Design, test and build software that lasts: object-oriented design, design patterns, concurrency and APIs."],
  ["17-619", "Product Management Essentials", "Software and Societal Systems", "Jim Berardone", "Master’s", "Beginner", "Product", "No experience needed", 14, false, "Jan 2027", "", "Decide what to build and why: customer discovery, roadmaps, metrics and working with engineering teams."],
  ["17-627", "Requirements for Embedded Systems", "Software and Societal Systems", "Scott Pavetti", "Master’s", "Expert", "Software engineering", "Software engineering", 24, false, "Jan 2027", "", "Specify, model and validate requirements for software that runs inside cars, devices and machines."],
  ["17-635", "Software Architectures", "Software and Societal Systems", "Swarnalatha Ashok and Scott Pavetti", "Master’s", "Expert", "Software engineering", "Software engineering", 24, true, "", "/v5/cov-17635.jpg", "Reason about system structure and quality attributes, and document architectures that teams can follow."],
  ["17-643", "Quality Management", "Software and Societal Systems", "Jeffrey Gennari and Christopher Timperley", "Master’s", "Expert", "Software engineering", "Software engineering", 14, true, "", "/v5/cov-17643.jpg", "Plan and measure software quality with reviews, testing strategy, static analysis and process improvement."],
  ["17-645", "Machine Learning in Production", "Software and Societal Systems", "Christian Kästner and Bogdan Vasilescu", "Master’s", "Expert", "AI and machine learning", "Programming, machine learning", 26, true, "", "", "Turn a model into a product: deployment, monitoring, data quality, fairness and the teams that keep ML systems running."],
];

const INTRO: Record<string, string> = {
  "10-605": "Explore how machine learning scales beyond a single machine.",
  "15-110": "Start programming in Python, with no experience needed.",
  "17-214": "Learn to design and build software that lasts.",
  "17-635": "Learn how to structure systems that teams can build on.",
  "17-643": "Learn how teams plan, test and measure software quality.",
};

/** Hover image (color) for cards that have one. */
export const COLOR_IMG: Record<string, string> = { "15-110": "/v5/card-15110-color.jpg" };

/** Courses with a detail page on the site so far. */
export const COURSE_PAGES: Record<string, string> = { "15-110": "/courses/15-110" };

export const COURSES: (Course & { intro: string })[] = ROWS.map((r) => ({
  num: r[0],
  title: r[1],
  dept: r[2],
  teacher: r[3],
  academic: r[4],
  before: r[7],
  lectures: r[8],
  now: r[9],
  date: r[10],
  img: r[11],
  desc: r[12],
  intro: INTRO[r[0]] || r[12],
}))
  // Available courses show only once their cover art exists.
  .filter((c) => !c.now || !!c.img);

// Headshots come from the "Team headshots" folder in the CS Learn shared drive, cropped to 4:5.
// Anyone without a headshot yet gets Andrew Carnegie (public domain, Library of Congress) until theirs arrives.
export const TEAM: { name: string; role: string; img: string }[] = [
  { name: "Phillip Compeau", role: "Project Lead", img: "/v5/team-phillip.jpg" },
  { name: "Ying Xu", role: "Operations Manager", img: "/v5/team-ying.jpg" },
  { name: "Uttansh Teckchandani", role: "Platform Engineer", img: "/v5/team-uttansh.jpg" },
  { name: "Raymond Chen", role: "Platform Engineer", img: "/v5/team-raymond.jpg" },
  { name: "Aymeric Foyer", role: "Platform Engineer", img: "/v5/team-aymeric.jpg" },
  { name: "Gustavo Grancieiro Ramalho", role: "Platform Engineer", img: "/v5/team-carnegie.jpg" },
  { name: "Spandan Chandra", role: "AI Tutor Engineer", img: "/v5/team-spandan.jpg" },
  { name: "Gamma Zheng", role: "Platform Designer", img: "/v5/team-gamma.jpg" },
  { name: "Arush Khare", role: "Video Pipeline Engineer", img: "/v5/team-arush.jpg" },
  { name: "Adam Zhu", role: "Video Pipeline Engineer", img: "/v5/team-adam.jpg" },
  { name: "Daisy Zeng", role: "YouTube Channel Manager", img: "/v5/team-carnegie.jpg" },
  { name: "Justin Wang", role: "YouTube Growth Strategist", img: "/v5/team-justin.jpg" },
  { name: "Noveen Fatima", role: "Lecture QA Reviewer", img: "/v5/team-carnegie.jpg" },
  { name: "Vivian Min", role: "Lecture QA Reviewer", img: "/v5/team-carnegie.jpg" },
  { name: "Waniya Mustafa", role: "Lecture QA Reviewer", img: "/v5/team-carnegie.jpg" },
  { name: "Sanjana Ramesh", role: "Lecture QA Reviewer", img: "/v5/team-carnegie.jpg" },
];

// "Special thanks" under the team grid: people who helped but aren't on the current team. Text only, no photos.
export const THANKS: string[] = [
  "The faculty who let us record their courses.",
  "Jim Tobin, Buck Caldwell and the Software and Societal Systems Department videography team, who record our lectures.",
  "Matt Wein, for helping launch CS Learn across the Griffin School’s channels.",
  "ScottyLabs, for supporting CS Learn.",
  "Katherine Geng and Kaveh Fayyazi, who contributed to an early version of our lecture video pipeline.",
];

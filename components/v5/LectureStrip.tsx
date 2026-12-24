import Link from "next/link";
import { ROUTES } from "./links";
import { COLOR_IMG, COURSES } from "./data";

const STRIP = ["10-605", "15-110", "17-214", "17-635", "17-643"].map((num) => COURSES.find((c) => c.num === num)!);

/** Slowly moving strip of courses under the hero. Black and white, color on hover; pauses on hover and focus. */
export default function LectureStrip() {
  const items = [...STRIP.map((c) => ({ c, dup: false })), ...STRIP.map((c) => ({ c, dup: true }))];
  return (
    <section className="lec6" aria-label="Lectures, scrolling slowly. Hover to pause.">
      <div className="track">
        {items.map(({ c, dup }) => {
          const page = c.num === "15-110";
          return (
            <Link
              key={c.num + dup}
              className="cover"
              href={page ? ROUTES.course15110 : ROUTES.courses}
              aria-label={`${c.num} ${c.title}, ${c.teacher}. ${page ? "View course" : "Browse the course catalog"}`}
              aria-hidden={dup || undefined}
              tabIndex={dup ? -1 : 0}
            >
              <img src={c.img} alt="" />
              <img className="col" src={COLOR_IMG[c.num]} alt="" loading="lazy" />
              <span className="ct" aria-hidden="true">
                <span className="cn">{c.num}</span>
                <span className="cb" />
                <span className="cl">{c.title}</span>
                <span className="cy">{c.teacher}</span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

import {
  fetchChannelVideos,
  fetchPlaylistVideos,
  looksLikePlaylistReference,
  youtubeWatchUrl,
  type YoutubeVideo,
} from "@/lib/google/youtube";
import { structuredCall } from "@/lib/ingest/ai";
import type { CoursePlan, ImportContext, PlanContentLesson, PlanUnit } from "@/lib/ingest/types";

// Video placement (AI, checked by code): lecture videos from a YouTube
// playlist or channel go into the plan's units and lessons - filling a lesson
// that has no video, or adding new lessons/units for lectures that exist only
// on YouTube. With only a playlist as input, this builds the whole course.

/**
 * Videos per call. A single call asked to place 100+ videos invents the same
 * unit twice under different keys; at this size it stays consistent.
 */
const GROUP_SIZE = 20;

type ExistingTopic = { id: string; title: string; hasVideo: boolean };
type ExistingUnit = { id: string; title: string; topics: ExistingTopic[] };
type NewUnit = { key: string; title: string; insertAfterUnitId: string | null };
type Placement = {
  videoId: string;
  /** An existing unit's id, or a newUnits key. */
  unitRef: string;
  /** An existing topic (with no video yet), or null for a new topic. */
  existingTopicId: string | null;
  newTopicTitle: string | null;
  /** For a new topic in an existing unit: the topic it follows, or null to lead. */
  insertAfterTopicId: string | null;
};
type PlacementResult = { newUnits: NewUnit[]; placements: Placement[] };

const PLACEMENT_SCHEMA = {
  type: "object",
  properties: {
    newUnits: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, title: { type: "string" }, insertAfterUnitId: { type: "string" } },
        required: ["key", "title", "insertAfterUnitId"],
        additionalProperties: false,
      },
    },
    placements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          videoId: { type: "string" },
          unitRef: { type: "string" },
          existingTopicId: { type: "string" },
          newTopicTitle: { type: "string" },
          insertAfterTopicId: { type: "string" },
        },
        required: ["videoId", "unitRef", "existingTopicId", "newTopicTitle", "insertAfterTopicId"],
        additionalProperties: false,
      },
    },
  },
  required: ["newUnits", "placements"],
  additionalProperties: false,
};

function placementPrompt(groupLabel: string | null, lockUnits: boolean): string {
  const groupHint = groupLabel
    ? `\n\nAll of the videos below come from the same YouTube playlist, titled "${groupLabel}". Treat this as a strong — usually decisive — signal that they belong together in ONE course unit (professors commonly use one playlist per unit). Only split them across more than one unit if their content clearly spans genuinely distinct, unrelated topics despite being grouped together.`
    : "";
  const lockHint = lockUnits
    ? `\n\nIMPORTANT: The instructor has fixed this course's unit list. "newUnits" MUST be empty. Place each video only into one of the existing unit ids given (as a new or existing topic), or leave it out if it fits none of them.`
    : "";

  return `You are placing lecture videos from YouTube into a course's structure of units and topics (individual lectures within a unit). The goal is a course where videos are interleaved with the readings/slides/homework that already exist on the same topic, not a course with a handful of long, video-only units bolted on separately.

The existing course structure below gives every unit and topic a stable "id". You must reference an existing unit or topic ONLY by copying its id verbatim — never by retyping its title. If you need a unit or topic that doesn't already exist, declare it EXACTLY ONCE and reference that same declaration for every video that belongs there. Never re-describe or re-declare something that already exists (existing or freshly declared in this same response) — that creates a duplicate, which is the single most important mistake to avoid.${groupHint}

Step 1 — declare new units, only for units that don't already exist among the given ids. For each one, add ONE entry to "newUnits":
- key: a short id you invent (e.g. "n1", "n2", ...), unique among your own newUnits and never equal to an existing unit id.
- title: the unit's title.
- insertAfterUnitId: the id of the EXISTING unit (copied verbatim from the ids given) that this new unit's content comes right after in the course's overall sequence — or "" if it belongs before every existing unit. Never reference another new unit's key here, only an existing unit's id.
If two or more videos belong in the same new unit, declare it ONCE and have every one of those videos' placements use the same key.

Step 2 — for each video that is clearly a lecture recording belonging in this course, add ONE entry to "placements":
- videoId: copied verbatim from the video list.
- unitRef: the id of an EXISTING unit (copied verbatim), OR the key of one of your own newUnits entries from Step 1.
- existingTopicId: the id of an EXISTING topic within that unit that does NOT already have a video (copied verbatim) — or "" if no existing topic fits and this video needs a new one.
- newTopicTitle: required (non-empty) when existingTopicId is "" — a short title for the new topic, based on the video's own title. Leave "" when existingTopicId is set.
- insertAfterTopicId: only relevant when existingTopicId is "" AND the chosen unit already has other topics — the id of the EXISTING topic (within that same unit) this new one's content comes right after, so it slots in near related material instead of at the very end. Leave "" to place it before all existing topics, or when the unit has no existing topics at all.

Rules:
- NEVER reference an existing topic whose hasVideo is true.
- Prefer an existing unit/topic whenever a reasonable one exists. Judge fit by actual subject matter, not literal wording — a video's own title rarely matches an existing unit/topic title verbatim, so infer the underlying topic from lecture numbering, keyword overlap, and general subject-matter closeness rather than requiring a near-exact match. Treat inventing a new unit as a last resort, not a default: a video that's merely titled differently from an existing unit still belongs there if it's genuinely about the same subject.
- Do NOT invent one new unit as a generic catch-all for several videos just because none of them matched an existing unit perfectly. Judge each video's placement independently; only reuse the same newUnits key for multiple videos when they are really the same specific new topic that belongs together (e.g. consecutive lectures on one topic the existing course material never covered at all).
- A cumulative/final course review, final-exam review, or end-of-course wrap-up video — one that revisits material across the whole course rather than one specific topic — almost never fits an existing topical unit or topic. Give it its own new unit and set that unit's insertAfterUnitId to the LAST id among the existing units given below, so it lands at the very end of the course. Do not place it by topic keyword overlap the way you would a normal lecture video.
- Use lecture numbering and title/keyword overlap to judge fit within the chosen unit.
- Skip videos that are not lecture content for this course (trailers, welcome/intro messages, administrative announcements, office hours, unrelated playlists on the same channel, etc.), or that you aren't confident about — do not guess.
- Each existing topic receives at most one video; each video is placed at most once.
- Empty "placements" (and "newUnits") is correct if nothing here belongs in this course.${lockHint}`;
}

/** One call for one small group of videos; validates everything it returns. */
async function placeVideoGroup(
  course: ImportContext["course"],
  videos: YoutubeVideo[],
  groupLabel: string | null,
  existingUnits: ExistingUnit[],
  lockUnits: boolean
): Promise<PlacementResult> {
  const payload = videos.map((v) => ({ videoId: v.videoId, title: v.title, description: v.description.slice(0, 300) }));
  const raw = await structuredCall<{
    newUnits?: { key: string; title: string; insertAfterUnitId: string }[];
    placements?: { videoId: string; unitRef: string; existingTopicId: string; newTopicTitle: string; insertAfterTopicId: string }[];
  }>({
    label: "youtube-placement",
    maxTokens: 8000,
    timeoutMs: 3 * 60 * 1000,
    schema: PLACEMENT_SCHEMA,
    content: `${placementPrompt(groupLabel, lockUnits)}\n\nCourse: "${course.title}" (${course.department})\n\nExisting course structure (JSON):\n${JSON.stringify(existingUnits, null, 2)}\n\nVideos to place (JSON):\n${JSON.stringify(payload, null, 2)}`,
  });

  const existingUnitIds = new Set(existingUnits.map((u) => u.id));
  const topicOwner = new Map<string, string>();
  const topicById = new Map<string, ExistingTopic>();
  for (const unit of existingUnits) {
    for (const topic of unit.topics) {
      topicOwner.set(topic.id, unit.id);
      topicById.set(topic.id, topic);
    }
  }

  const newUnits: NewUnit[] = [];
  for (const nu of lockUnits ? [] : raw.newUnits ?? []) {
    if (!nu?.key || !nu.title?.trim() || existingUnitIds.has(nu.key) || newUnits.some((u) => u.key === nu.key)) continue;
    const anchor = nu.insertAfterUnitId?.trim() ?? "";
    newUnits.push({ key: nu.key, title: nu.title.trim(), insertAfterUnitId: existingUnitIds.has(anchor) ? anchor : null });
  }
  const validUnitRefs = new Set([...existingUnitIds, ...newUnits.map((u) => u.key)]);

  const videoIds = new Set(videos.map((v) => v.videoId));
  const usedVideos = new Set<string>();
  const usedTopics = new Set<string>();
  const usedNewTopics = new Set<string>();
  const placements: Placement[] = [];

  for (const p of raw.placements ?? []) {
    if (!p || !videoIds.has(p.videoId) || usedVideos.has(p.videoId) || !validUnitRefs.has(p.unitRef)) continue;

    const existingTopicId = p.existingTopicId?.trim() ?? "";
    if (existingTopicId) {
      if (topicOwner.get(existingTopicId) !== p.unitRef || topicById.get(existingTopicId)?.hasVideo) continue;
      if (usedTopics.has(existingTopicId)) continue;
      usedTopics.add(existingTopicId);
      usedVideos.add(p.videoId);
      placements.push({ videoId: p.videoId, unitRef: p.unitRef, existingTopicId, newTopicTitle: null, insertAfterTopicId: null });
      continue;
    }

    const newTopicTitle = p.newTopicTitle?.trim() ?? "";
    const dedupeKey = `${p.unitRef} ${newTopicTitle.toLowerCase()}`;
    if (!newTopicTitle || usedNewTopics.has(dedupeKey)) continue;
    usedNewTopics.add(dedupeKey);
    usedVideos.add(p.videoId);
    const anchor = p.insertAfterTopicId?.trim() ?? "";
    placements.push({
      videoId: p.videoId,
      unitRef: p.unitRef,
      existingTopicId: null,
      newTopicTitle,
      insertAfterTopicId: anchor && topicOwner.get(anchor) === p.unitRef ? anchor : null,
    });
  }

  return { newUnits, placements };
}

/** One group per source playlist when known (it IS the unit), else fixed-size chunks. */
function groupVideos(videos: YoutubeVideo[]): { label: string | null; videos: YoutubeVideo[] }[] {
  const byPlaylist = new Map<string, YoutubeVideo[]>();
  const unlabeled: YoutubeVideo[] = [];
  for (const video of videos) {
    if (video.playlistTitle) byPlaylist.set(video.playlistTitle, [...(byPlaylist.get(video.playlistTitle) ?? []), video]);
    else unlabeled.push(video);
  }
  const byPosition = (a: YoutubeVideo, b: YoutubeVideo) => a.position - b.position;
  const groups: { label: string | null; videos: YoutubeVideo[] }[] = [...byPlaylist.entries()].map(([label, vids]) => ({ label, videos: [...vids].sort(byPosition) }));
  const sorted = [...unlabeled].sort(byPosition);
  for (let i = 0; i < sorted.length; i += GROUP_SIZE) groups.push({ label: null, videos: sorted.slice(i, i + GROUP_SIZE) });
  return groups;
}

/**
 * Places every video, one group at a time. Each group's results feed into the
 * next as "existing", so a later group reuses a unit an earlier one created.
 */
async function placeVideos(
  course: ImportContext["course"],
  videos: YoutubeVideo[],
  existingUnits: ExistingUnit[],
  lockUnits: boolean
): Promise<PlacementResult> {
  const working = existingUnits.map((u) => ({ ...u, topics: u.topics.map((t) => ({ ...t })) }));
  const newUnits: NewUnit[] = [];
  const placements: Placement[] = [];
  let newTopicCounter = 0;

  for (const group of groupVideos(videos)) {
    let result: PlacementResult;
    try {
      result = await placeVideoGroup(course, group.videos, group.label, working, lockUnits);
    } catch (error) {
      console.error(
        `placeVideos: group "${group.label ?? "(ungrouped chunk)"}" (${group.videos.length} video(s)) failed, skipping it:`,
        error instanceof Error ? error.message : error
      );
      continue;
    }

    const keyRemap = new Map<string, string>();
    for (const nu of result.newUnits) {
      const stableKey = `n${newUnits.length}`;
      keyRemap.set(nu.key, stableKey);
      newUnits.push({ ...nu, key: stableKey });
      working.push({ id: stableKey, title: nu.title, topics: [] });
    }
    for (const p of result.placements) {
      const unitRef = keyRemap.get(p.unitRef) ?? p.unitRef;
      const unit = working.find((u) => u.id === unitRef);
      if (!unit) continue;
      if (p.existingTopicId) {
        const topic = unit.topics.find((t) => t.id === p.existingTopicId);
        if (topic) topic.hasVideo = true;
      } else {
        unit.topics.push({ id: `nt${newTopicCounter++}`, title: p.newTopicTitle ?? "", hasVideo: true });
      }
      placements.push({ ...p, unitRef });
    }
  }
  return { newUnits, placements };
}

/** Inserts at an anchor; items sharing an anchor stack in arrival order. */
function makeAnchoredInserter<T>(list: T[], indexOfAnchor: (anchorId: string) => number) {
  const lastIndexByAnchor = new Map<string, number>();
  return (item: T, anchorId: string) => {
    const index = lastIndexByAnchor.has(anchorId)
      ? lastIndexByAnchor.get(anchorId)! + 1
      : anchorId === ""
        ? 0
        : (() => {
            const anchorIndex = indexOfAnchor(anchorId);
            return anchorIndex >= 0 ? anchorIndex + 1 : list.length;
          })();
    list.splice(index, 0, item);
    lastIndexByAnchor.set(anchorId, index);
  };
}

async function fetchVideos(url: string): Promise<{ videos: YoutubeVideo[]; note: string | null }> {
  if (looksLikePlaylistReference(url)) return { videos: await fetchPlaylistVideos(url), note: null };
  const { videos, truncated } = await fetchChannelVideos(url);
  return {
    videos,
    note: truncated ? "That channel has more playlists than could be scanned — only the first 20 were checked." : null,
  };
}

/**
 * Adds a playlist's or channel's lecture videos to the plan, in place.
 * Best-effort: returns a warning instead of throwing, so a bad link never
 * blocks the rest of the import.
 */
export async function addYoutubeVideosToPlan(
  ctx: ImportContext,
  plan: CoursePlan,
  url: string,
  options: { alreadyPlacedVideoIds: Set<string>; skipAi: boolean }
): Promise<string | null> {
  let fetched: { videos: YoutubeVideo[]; note: string | null };
  try {
    fetched = await fetchVideos(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that YouTube playlist or channel.";
    console.error("addYoutubeVideosToPlan: failed to read playlist/channel:", message);
    return message;
  }

  // A video this course already has a lesson for is never placed again.
  const videos = fetched.videos.filter((v) => !options.alreadyPlacedVideoIds.has(v.videoId));
  const skipped = fetched.videos.length - videos.length;
  if (videos.length === 0) return skipped > 0 ? null : "That YouTube playlist/channel has no videos.";
  if (options.skipAi) return "DRIVE_IMPORT_SKIP_AI is set - playlist videos were not placed into the courseware.";

  // Ids, never titles: a reworded title used to spawn near-duplicate units.
  const existingUnits: ExistingUnit[] = plan.units.map((unit, ui) => ({
    id: `u${ui}`,
    title: unit.title,
    topics: unit.lessons.map((lesson, li) => ({ id: `u${ui}t${li}`, title: lesson.title, hasVideo: lesson.videoFiles.length > 0 })),
  }));
  const unitById = new Map(existingUnits.map((eu, ui) => [eu.id, plan.units[ui]!]));
  const lessonById = new Map<string, PlanContentLesson>();
  existingUnits.forEach((eu, ui) => eu.topics.forEach((t, li) => lessonById.set(t.id, plan.units[ui]!.lessons[li]!)));

  let result: PlacementResult;
  try {
    result = await placeVideos(ctx.course, videos, existingUnits, plan.scaffolded);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not place playlist videos into the courseware.";
    console.error("addYoutubeVideosToPlan: placement failed:", message);
    return message;
  }
  console.log(`addYoutubeVideosToPlan: ${result.newUnits.length} new unit(s), placed ${result.placements.length}/${videos.length} video(s)`);

  const newUnits = new Map<string, PlanUnit>(result.newUnits.map((nu) => [nu.key, { title: nu.title, lessons: [], assessments: [] }]));
  const insertersByUnit = new Map<PlanUnit, ReturnType<typeof makeAnchoredInserter<PlanContentLesson>>>();
  const videoById = new Map(videos.map((v) => [v.videoId, v]));

  for (const placement of result.placements) {
    const video = videoById.get(placement.videoId);
    const unit = unitById.get(placement.unitRef) ?? newUnits.get(placement.unitRef);
    if (!video || !unit) continue;

    let lesson: PlanContentLesson | undefined;
    if (placement.existingTopicId) {
      lesson = lessonById.get(placement.existingTopicId);
      if (!lesson || lesson.videoFiles.length > 0 || lesson.externalVideo) continue;
    } else {
      lesson = {
        title: placement.newTopicTitle ?? video.title,
        order: video.position, // real playlist position, not a model guess
        videoFiles: [],
        slideFiles: [],
        notesFiles: [],
        externalVideo: null,
      };
      if (newUnits.has(placement.unitRef)) {
        unit.lessons.push(lesson); // sorted by playlist position below
      } else {
        // Slot it next to the material it was anchored to, not at the end.
        let insert = insertersByUnit.get(unit);
        if (!insert) {
          insert = makeAnchoredInserter(unit.lessons, (id) => unit.lessons.indexOf(lessonById.get(id)!));
          insertersByUnit.set(unit, insert);
        }
        insert(lesson, placement.insertAfterTopicId ?? "");
      }
    }
    lesson.externalVideo = { url: youtubeWatchUrl(video.videoId), title: video.title };
  }

  // New units go right after the existing unit they anchored to; an unknown
  // anchor appends, which is safer than guessing a position.
  const insertUnit = makeAnchoredInserter(plan.units, (id) => plan.units.indexOf(unitById.get(id)!));
  for (const nu of result.newUnits) {
    const unit = newUnits.get(nu.key)!;
    if (unit.lessons.length === 0) continue;
    unit.lessons.sort((a, b) => a.order - b.order);
    insertUnit(unit, nu.insertAfterUnitId ?? "");
  }

  const placementNote = result.placements.length === 0 ? "None of the videos could be placed into the courseware." : null;
  return [fetched.note, placementNote].filter(Boolean).join(" ") || null;
}

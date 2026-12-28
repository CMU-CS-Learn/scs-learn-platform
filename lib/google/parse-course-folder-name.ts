/** CMU-style course codes, e.g. 02-251, 15-122, 10-601, 67-262A */
const CMU_COURSE_CODE = /\d{2}-\d{3}[A-Za-z]?/;

function cleanTitle(title: string): string {
  return title.replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Derives course code and title from a Google Drive folder name.
 * Expects names like "02-251 Introduction to Bioinformatics" or "02-251 - Intro to Bio".
 */
export function parseCourseFolderName(folderName: string): { code: string; title: string } {
  const trimmed = folderName.trim();
  if (!trimmed) {
    throw new Error("That Drive folder has no name.");
  }

  const leadingMatch = trimmed.match(
    new RegExp(`^(${CMU_COURSE_CODE.source})\\s*(?:[-_:–—|,]\\s*|\\s+)(.+)$`)
  );
  if (leadingMatch) {
    return { code: leadingMatch[1], title: cleanTitle(leadingMatch[2]) };
  }

  if (new RegExp(`^${CMU_COURSE_CODE.source}$`).test(trimmed)) {
    return { code: trimmed, title: trimmed };
  }

  const anywhereMatch = trimmed.match(CMU_COURSE_CODE);
  if (anywhereMatch) {
    const code = anywhereMatch[0];
    const title = cleanTitle(
      trimmed
        .replace(code, "")
        .replace(/^[\s\-_:–—|,]+|[\s\-_:–—|,]+$/g, "")
    );
    if (title) return { code, title };
    return { code, title: trimmed };
  }

  throw new Error(
    `Couldn't find a courseware code in the folder name "${trimmed}". Name your Drive folder like "02-251 Introduction to Bioinformatics".`
  );
}

/**
 * Best guess at a course code and title from a source's names (a folder name,
 * a repository's name and description, a site's page title), first match
 * wins. code is "" when none of them carries a CMU-style code; the
 * instructor fills it in.
 */
export function guessCourseCodeAndTitle(names: (string | null | undefined)[]): { code: string; title: string } {
  const candidates = names.map((n) => n?.trim()).filter((n): n is string => Boolean(n));
  for (const name of candidates) {
    if (!CMU_COURSE_CODE.test(name)) continue;
    const { code, title } = parseCourseFolderName(name);
    return { code, title: title.replace(/^[/\d\s]+(?=\D)/, "").trim() || title };
  }
  return { code: "", title: cleanTitle((candidates[0] ?? "").replace(/[-_]+/g, " ")) };
}

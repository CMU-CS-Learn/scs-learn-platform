# Page check

One function that reports what a visitor would notice on the page that is open, at the width the browser is set to. Pass the function below, exactly as written, to your browser tool's evaluate call after the page has loaded (Playwright MCP: `browser_evaluate`, in the `function` field). It scrolls the page top to bottom so lazy images load, then returns one object.

```js
async () => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let y = 0; y < document.documentElement.scrollHeight; y += 600) {
    window.scrollTo(0, y);
    await pause(150);
  }
  window.scrollTo(0, 0);
  await pause(300);

  const page = document.documentElement;
  const images = Array.from(document.images);
  const links = Array.from(document.querySelectorAll("a"));
  const tooWide = Array.from(document.querySelectorAll("body *"))
    .filter((el) => el.getBoundingClientRect().right > page.clientWidth + 1)
    .slice(0, 5)
    .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`);

  return {
    title: document.title,
    h1: document.querySelector("h1")?.innerText.trim() ?? null,
    width: window.innerWidth,
    sideScroll: page.scrollWidth > page.clientWidth,
    tooWide: page.scrollWidth > page.clientWidth ? tooWide : [],
    images: images.length,
    brokenImages: images.filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.currentSrc || img.src),
    links: links.length,
    emptyLinks: links
      .filter((a) => !a.getAttribute("href") || a.getAttribute("href") === "#")
      .map((a) => a.innerText.trim().slice(0, 40)),
  };
}
```

## Reading the result

| Field | Passing | When it fails |
|---|---|---|
| `title`, `h1` | The ones you expect for that page | The wrong page rendered, or an error page did |
| `width` | The width you set (1280 or 390) | The resize did not take; set it and reload |
| `sideScroll` | `false` | Something is wider than the screen; `tooWide` names up to five such elements |
| `brokenImages` | `[]` | Each entry is an image address that did not load: wrong path, or the file is missing from `public/` |
| `emptyLinks` | `[]` | Each entry is the text of a link that goes nowhere (`href` missing or `#`) |

What a clean result looked like on `/courses` at 390 wide on 2026-12-27: `{ title: "Find a course | CS Learn", h1: "Find a course", width: 390, sideScroll: false, tooWide: [], images: 18, brokenImages: [], links: 33, emptyLinks: [] }`.

The check was also run against a page with three defects added on purpose (an image with a wrong path, a 900px wide block at 390 wide, a link to `#`). It reported all three: `sideScroll: true`, `tooWide: ["div.probe-wide"]`, the image address in `brokenImages`, and the link text in `emptyLinks`.

Not run here: Claude in Chrome. Its script tool may expect a statement, not a function; if the bare function returns nothing, wrap it as `(FUNCTION)()` and read the returned object.

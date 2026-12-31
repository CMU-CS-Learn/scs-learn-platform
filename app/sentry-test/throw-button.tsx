"use client";

export function ThrowButton() {
  return (
    <button
      type="button"
      className="rounded border px-3 py-2 text-left"
      onClick={() => {
        throw new Error("Sentry test error (browser)");
      }}
    >
      Throw in the browser
    </button>
  );
}

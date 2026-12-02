import { expect, test } from "@playwright/test";
import { makeBassWav } from "./wav";

// A1 C2 E2 G2: open A, then the hand stays low (A 3rd, D 2nd, open G)
const LINE = [33, 36, 40, 43];

test("transcribes a file track's bass line into a tab that follows the playhead", async ({
  page,
}) => {
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', {
    name: "bass.wav",
    mimeType: "audio/wav",
    buffer: makeBassWav(LINE),
  });

  const toggle = page.getByTestId("bass-tab-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("bass-tab")).toHaveCount(0); // folded: nothing decoded

  await toggle.click();
  await expect(page.getByTestId("tab-instrument")).toHaveValue("bass");
  const notes = page.getByTestId("bass-note");
  await expect(notes).toHaveCount(4, { timeout: 10_000 });
  expect(await notes.evaluateAll((els) => els.map((e) => Number(e.dataset.midi)))).toEqual(LINE);
  await expect(notes).toHaveText(["0", "3", "2", "0"]);
  expect(await notes.evaluateAll((els) => els.map((e) => Number(e.dataset.string)))).toEqual([
    1, 1, 2, 3,
  ]);

  // the pitch shift moves the tab with it: +2 st, A1 becomes B1
  await page.getByRole("button", { name: "Raise pitch a semitone" }).click();
  await page.getByRole("button", { name: "Raise pitch a semitone" }).click();
  await expect(notes.first()).toHaveAttribute("data-midi", "35");

  // clicking 240 px (a second) right of the playhead seeks there
  const tab = page.getByTestId("bass-tab");
  const box = (await tab.boundingBox())!;
  const head = (await page.getByTestId("bass-playhead").boundingBox())!;
  await tab.click({ position: { x: head.x - box.x + 1 + 240, y: box.height / 2 } });
  await expect(page.getByTestId("time")).toHaveText(/^0:0(0\.9[5-9]|1\.0[0-4])/);

  // folding hides it again
  await toggle.click();
  await expect(tab).toHaveCount(0);
});

test("a driving eighth-note riff keeps every repeated pluck and stays on one string", async ({
  page,
}) => {
  // 150 BPM eighths: Bb1 x8, C#2 x8, C2 x8, Bb1 x8 (A string 1, 4, 3, 1)
  const riff = [34, 37, 36, 34].flatMap((m) => Array<number>(8).fill(m));
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', {
    name: "riff.wav",
    mimeType: "audio/wav",
    buffer: makeBassWav(riff, 0.17, 0.03),
  });
  await page.getByTestId("bass-tab-toggle").click();
  const notes = page.getByTestId("bass-note");
  await expect(notes).toHaveCount(32, { timeout: 10_000 });
  expect(await notes.evaluateAll((els) => els.map((e) => Number(e.dataset.midi)))).toEqual(riff);
  expect(new Set(await notes.evaluateAll((els) => els.map((e) => e.dataset.string)))).toEqual(
    new Set(["1"]),
  );

  // rhythm under the strings: every note an eighth, beamed four to a half bar,
  // and a bar line every eight notes (the riff changes note on the downbeat)
  const rhythm = page.getByTestId("bass-rhythm");
  await expect(rhythm).toHaveAttribute("data-beams", "1".repeat(32));
  await expect(rhythm).toHaveAttribute("data-groups", "8");
  expect(Number(await rhythm.getAttribute("data-bars"))).toBeGreaterThanOrEqual(4);

  // paged, not scrolled: a seek past the turn point brings the playhead back
  // near the left, on a fresh page starting at its bar
  const tab = page.getByTestId("bass-tab");
  const box = (await tab.boundingBox())!;
  await tab.click({ position: { x: box.width * 0.9, y: 10 } });
  await expect
    .poll(async () => (await page.getByTestId("bass-playhead").boundingBox())!.x - box.x)
    .toBeLessThan(box.width * 0.5);
  await expect(page.getByTestId("time")).not.toHaveText(/^0:00\.0/);
});

test("a short clip with no tempo gets a tab without rhythm notation", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', {
    name: "short.wav",
    mimeType: "audio/wav",
    buffer: makeBassWav([33, 36]),
  });
  await page.getByTestId("bass-tab-toggle").click();
  await expect(page.getByTestId("bass-note")).toHaveCount(2, { timeout: 10_000 });
  await expect(page.getByTestId("bass-rhythm")).toHaveCount(0);
});

test("YouTube tracks have no tab section", async ({ page }) => {
  await page.route(/youtube\.com|ytimg\.com|youtube-nocookie/, (r) => r.abort());
  await page.goto("/");
  const url = page.getByPlaceholder("youtube.com/watch?v=…");
  await url.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await url.press("Enter");
  await expect(page.getByTestId("waveform")).toBeVisible();
  await expect(page.getByTestId("bass-tab-toggle")).toHaveCount(0);
  await expect(page.getByTestId("tab-instrument")).toHaveCount(0);
});

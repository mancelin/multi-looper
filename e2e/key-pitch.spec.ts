import { expect, test } from "@playwright/test";
import { e2eEmail, PB_URL, pbAvailable, signIn, verifyUser } from "./pb";
import { makeChordWav } from "./wav";

// Record every AudioWorkletNode the page creates, to see the pitch shifter
// actually join the media element's audio path.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const created: string[] = [];
    (window as unknown as { __worklets: string[] }).__worklets = created;
    const Orig = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Orig {
      constructor(ctx: BaseAudioContext, name: string, opts?: AudioWorkletNodeOptions) {
        super(ctx, name, opts);
        created.push(name);
      }
    } as typeof AudioWorkletNode;
  });
});

test("detects the key, shifts it by semitones, persists, and resets", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', {
    name: "chords.wav",
    mimeType: "audio/wav",
    buffer: makeChordWav(),
  });

  const key = page.getByTestId("pitch-key");
  const value = page.getByTestId("pitch-value");
  const slider = page.getByTestId("pitch-slider");
  const reset = page.getByRole("button", { name: "Reset" });

  await expect(key).toHaveText("C major", { timeout: 10_000 });
  await expect(value).toHaveText("0 st");
  await expect(reset).toBeDisabled();

  // up two semitones: the readout follows the slider, centered on C major
  await slider.fill("2");
  await expect(key).toHaveText("D major");
  await expect(value).toHaveText("+2 st");
  await expect(reset).toBeEnabled();

  // the shifted track plays through the pitch-shifter worklet
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByTestId("time")).not.toHaveText("0:00.000", { timeout: 5000 });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __worklets: string[] }).__worklets))
    .toContain("pitch-shifter");
  await page.getByRole("button", { name: "Pause" }).click();

  // detected key and shift are saved with the track
  await page.reload();
  await expect(key).toHaveText("D major");
  await expect(value).toHaveText("+2 st");
  await expect(slider).toHaveValue("2");

  await slider.fill("-3");
  await expect(key).toHaveText("A major");
  await expect(value).toHaveText("-3 st");

  await reset.click();
  await expect(key).toHaveText("C major");
  await expect(value).toHaveText("0 st");
  await expect(slider).toHaveValue("0");
  await expect(reset).toBeDisabled();
});

test("an unshifted track never builds the audio graph", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles('input[type="file"]', {
    name: "chords.wav",
    mimeType: "audio/wav",
    buffer: makeChordWav(),
  });
  await expect(page.getByTestId("pitch-key")).toHaveText("C major", { timeout: 10_000 });
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByTestId("time")).not.toHaveText("0:00.000", { timeout: 5000 });
  await page.getByRole("button", { name: "Pause" }).click();
  expect(await page.evaluate(() => (window as unknown as { __worklets: string[] }).__worklets)).toEqual([]);
  // element volume is still the native path
  await expect(page.locator("video")).toHaveJSProperty("volume", 1);
});

test("YouTube tracks show the key control disabled", async ({ page }) => {
  await page.route(/youtube\.com|ytimg\.com|youtube-nocookie/, (r) => r.abort());
  await page.goto("/");
  const url = page.getByPlaceholder("youtube.com/watch?v=…");
  await url.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await url.press("Enter");
  await expect(page.getByTestId("pitch-key")).toHaveText("Not for YouTube");
  await expect(page.getByTestId("pitch-slider")).toBeDisabled();
});

test("the key and shift sync to the account and the synced media plays shifted", async ({
  page,
}) => {
  test.skip(!(await pbAvailable()), "PocketBase not running (just pb-up)");

  await page.goto("/");
  const email = e2eEmail("pitch");
  await page.getByTitle("Sign in").click();
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Password").fill("password123");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByText(`Verification email sent to ${email}.`, { exact: false })).toBeVisible();
  verifyUser(email);
  await signIn(page, email, "password123");
  await expect(page.getByText("SYNCED")).toBeVisible();

  await page.setInputFiles('input[type="file"]', {
    name: "chords.wav",
    mimeType: "audio/wav",
    buffer: makeChordWav(),
  });
  await expect(page.getByTestId("pitch-key")).toHaveText("C major", { timeout: 10_000 });
  await page.getByTestId("pitch-slider").fill("5");
  await expect(page.getByTestId("pitch-key")).toHaveText("F major");

  // the record carries both the detected key and the shift
  await expect
    .poll(() =>
      page.evaluate(async (pbUrl) => {
        const { token } = JSON.parse(localStorage.getItem("pocketbase_auth")!);
        const res = await fetch(`${pbUrl}/api/collections/tracks/records`, {
          headers: { Authorization: token },
        });
        const item = (await res.json()).items[0];
        return item ? { songKey: item.songKey, pitch: item.pitch } : null;
      }, PB_URL),
    )
    .toEqual({ songKey: { tonic: 0, minor: false }, pitch: 5 });

  // a fresh load comes from PocketBase: the media is cross-origin now, and
  // must still play through the shifter (a non-CORS element would be silent)
  await page.reload();
  await expect(page.getByTestId("pitch-key")).toHaveText("F major");
  await expect(page.getByTestId("pitch-slider")).toHaveValue("5");
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByTestId("time")).not.toHaveText("0:00.000", { timeout: 5000 });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __worklets: string[] }).__worklets))
    .toContain("pitch-shifter");
  await page.getByRole("button", { name: "Pause" }).click();
});

// deno test winvideo_test.ts
import { randomWinVideo, WIN_VIDEOS, withWinVideo } from "./winvideo.ts";

function assert(ok: boolean, msg: string) {
  if (!ok) throw new Error(msg);
}

Deno.test("the list holds only direct, unique TikTok video links", () => {
  for (const u of WIN_VIDEOS) assert(/^https:\/\/www\.tiktok\.com\/@[\w.]+\/video\/\d+$/.test(u), `bad link ${u}`);
  assert(new Set(WIN_VIDEOS).size === WIN_VIDEOS.length, "duplicate link");
});

Deno.test("every video comes up and none repeats right away", () => {
  const seen = new Set<string>();
  let prev = "";
  for (let i = 0; i < 2000; i++) {
    const v = randomWinVideo();
    assert(v !== prev, "same video twice in a row");
    seen.add(prev = v);
  }
  assert(seen.size === WIN_VIDEOS.length, "some video never came up");
});

Deno.test("the message keeps its text and previews the video it links to", () => {
  const m = withWinVideo("<b>+1000 ₴</b>");
  assert(m.text.startsWith("<b>+1000 ₴</b>\n\n"), "text lost");
  assert(m.text.includes(`href="${m.options.link_preview_options.url}"`), "preview and link differ");
});

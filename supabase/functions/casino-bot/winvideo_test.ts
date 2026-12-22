// deno test --allow-env --allow-read winvideo_test.ts
import type { Api } from "grammy";
import { FALLBACK, parseVideos, sendWinVideo } from "./winvideo.ts";

function eq(got: unknown, want: unknown) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) throw new Error(`got ${a}, want ${b}`);
}

const FILE = "https://v16m.tiktokcdn-us.com/abc/video.mp4";
const good = { id: "123", authorUniqueId: "user.name_1", desc: "#додеп", playAddr: FILE, privateItem: false, width: "576", height: "1024" };
const page = (...videoList: unknown[]) =>
  `<html><script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify({
    source: { data: { "/embed/music/1": { videoList }, strategy: { wrappers: [] } } },
  })}</script></html>`;

/** Runs sendWinVideo with fake TikTok answers and records what would go to Telegram. */
async function run(answer: (url: string) => Response, videoFails = false) {
  const sent: string[] = [];
  const api = {
    sendVideo: (_c: number, _f: unknown, o: { caption: string }) => {
      if (videoFails) return Promise.reject(new Error("telegram"));
      sent.push(`video ${o.caption}`);
      return Promise.resolve();
    },
    sendMessage: (_c: number, text: string) => { sent.push(`link ${text}`); return Promise.resolve(); },
  } as unknown as Api;
  const real = globalThis.fetch, log = console.error;
  globalThis.fetch = ((u: string) => Promise.resolve(answer(String(u)))) as typeof fetch;
  console.error = () => {};
  try { await sendWinVideo(api, -1, 5); } finally { globalThis.fetch = real; console.error = log; }
  return sent;
}
const mp4 = () => new Response(new Uint8Array(10), { headers: { "content-type": "video/mp4" } });

Deno.test("a playable video is read from the page", () => {
  eq(parseVideos(page(good)), [{ url: "https://www.tiktok.com/@user.name_1/video/123", author: "user.name_1", file: FILE, width: 576, height: 1024 }]);
});

Deno.test("photo posts, private videos, casino ads and foreign files are left out", () => {
  eq(parseVideos(page(
    { ...good, playAddr: "" }, { ...good, privateItem: true }, { ...good, desc: "#депай #1win" },
    { ...good, playAddr: "https://evil.example/tiktok.com" }, { ...good, playAddr: "https://eviltiktok.com/x" },
    { ...good, authorUniqueId: '"><b>' },
  )), []);
  eq(parseVideos("<html>captcha</html>"), []);
});

Deno.test("the video goes out as a file with its author", async () => {
  const sent = await run((u) => u.includes("/embed/music/") ? new Response(page(good)) : mp4());
  eq(sent, ['video 🎬 <a href="https://www.tiktok.com/@user.name_1/video/123">TikTok @user.name_1</a>']);
});

Deno.test("if the file can't be sent, the same video goes out as a link", async () => {
  const want = ['link 🎬 <a href="https://www.tiktok.com/@user.name_1/video/123">Пісня про додеп</a>'];
  eq(await run((u) => u.includes("/embed/music/") ? new Response(page(good)) : new Response("no", { status: 403 })), want);
  eq(await run((u) => u.includes("/embed/music/") ? new Response(page(good)) : mp4(), true), want);
});

Deno.test("if TikTok is down, a known video goes out as a link", async () => {
  const sent = await run(() => new Response("no", { status: 500 }));
  eq(sent.length, 1);
  eq(FALLBACK.some((u) => sent[0].includes(u)), true);
});

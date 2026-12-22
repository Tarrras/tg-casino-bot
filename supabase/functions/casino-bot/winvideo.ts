// 🎬 A random TikTok song about "додеп" that goes to the chat together with a bonus, a deposit or a jackpot.
// TikTok gives bots no search API, so the bot picks from this list instead of searching live.
// To add a video, put its link here (any https://www.tiktok.com/@user/video/<id>).
export const WIN_VIDEOS: readonly string[] = [
  "https://www.tiktok.com/@mdseventysix/video/7506743042032798998", // Я делаю деп, я делаю два
  "https://www.tiktok.com/@mdseventysix/video/7508201524254739734", // Гимн додепа, full version
  "https://www.tiktok.com/@mdseventysix/video/7505534345164115222", // Если хочешь депнуть мне, давай скорей
  "https://www.tiktok.com/@mdseventysix/video/7510215434487057686", // Я депну, и опять все свои деньги
  "https://www.tiktok.com/@podrin92/video/7523621300183518471", // Если хочешь депнуть в каз
];

let last = -1;

/** A random video, never the same one twice in a row while this instance is alive. */
export function randomWinVideo(): string {
  let i: number;
  do i = Math.floor(Math.random() * WIN_VIDEOS.length); while (i === last && WIN_VIDEOS.length > 1);
  last = i;
  return WIN_VIDEOS[i];
}

/** Adds a random video to a message: a link under the text (HTML) and a big preview of it. */
export function withWinVideo(html: string) {
  const url = randomWinVideo();
  return {
    text: `${html}\n\n🎬 <a href="${url}">Пісня про додеп</a>`,
    options: { parse_mode: "HTML" as const, link_preview_options: { url, prefer_large_media: true } },
  };
}

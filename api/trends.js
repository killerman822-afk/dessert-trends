// Серверная часть: ходит в YouTube, ключ хранится в настройках Vercel
const QUERIES = [
  "viral dessert",
  "trending dessert",
  "viral cake",
  "viral cookies",
  "new dessert trend",
  "viral pastry",
];

async function yt(endpoint, params, key) {
  const url = new URL("https://www.googleapis.com/youtube/v3/" + endpoint);
  Object.entries({ ...params, key }).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url);
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || "Ошибка YouTube API");
  return data;
}

module.exports = async (req, res) => {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "В настройках Vercel нет переменной YOUTUBE_API_KEY" });
  }

  try {
    const days = Math.min(parseInt(req.query.days) || 30, 90);
    const since = new Date(Date.now() - days * 86400000).toISOString();

    const searches = await Promise.all(
      QUERIES.map((q) =>
        yt(
          "search",
          {
            part: "snippet",
            type: "video",
            q: q + " #shorts",
            videoDuration: "short",
            publishedAfter: since,
            order: "viewCount",
            maxResults: 50,
            regionCode: "US",
            relevanceLanguage: "en",
          },
          key
        )
      )
    );

    const ids = [...new Set(searches.flatMap((s) => (s.items || []).map((i) => i.id.videoId)))];

    const rows = [];
    for (let i = 0; i < ids.length; i += 50) {
      const data = await yt(
        "videos",
        { part: "snippet,statistics", id: ids.slice(i, i + 50).join(",") },
        key
      );
      for (const v of data.items || []) {
        const st = v.statistics || {};
        const views = Number(st.viewCount || 0);
        const ageDays = Math.max((Date.now() - new Date(v.snippet.publishedAt)) / 86400000, 0.5);
        rows.push({
          id: v.id,
          title: v.snippet.title,
          channel: v.snippet.channelTitle,
          thumb: v.snippet.thumbnails?.medium?.url || "",
          views,
          likes: Number(st.likeCount || 0),
          comments: Number(st.commentCount || 0),
          ageDays: Math.round(ageDays * 10) / 10,
          viewsPerDay: Math.round(views / ageDays),
          url: "https://www.youtube.com/shorts/" + v.id,
        });
      }
    }

    rows.sort((a, b) => b.viewsPerDay - a.viewsPerDay);

    // Кэш на 6 часов, чтобы не тратить дневной лимит YouTube
    res.setHeader("Cache-Control", "s-maxage=21600, stale-while-revalidate");
    res.status(200).json({ updated: new Date().toISOString(), days, videos: rows.slice(0, 40) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};

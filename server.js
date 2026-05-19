const express = require("express");
const cors = require("cors");
const https = require("https");
const http = require("http");
const url = require("url");
const path = require("path");
const app = express();
const PORT = process.env.PORT || 3001;

// Allow all origins (your frontend domain)
app.use(cors({ origin: "*" }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ─── Helper: fetch a URL and pipe to response ───────────────────────────────
function proxyFetch(targetUrl, res, extraHeaders = {}) {
  const parsedUrl = url.parse(targetUrl);
  const protocol = parsedUrl.protocol === "https:" ? https : http;

  const options = {
    hostname: parsedUrl.hostname,
    path: parsedUrl.path,
    method: "GET",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
      Accept: "*/*",
      "Accept-Language": "en-US,en;q=0.9",
      ...extraHeaders,
    },
  };

  const request = protocol.get(options, (proxyRes) => {
    // Follow redirects
    if (
      [301, 302, 303, 307, 308].includes(proxyRes.statusCode) &&
      proxyRes.headers.location
    ) {
      return proxyFetch(proxyRes.headers.location, res, extraHeaders);
    }

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", proxyRes.headers["content-type"] || "application/octet-stream");
    if (proxyRes.headers["content-length"]) {
      res.setHeader("Content-Length", proxyRes.headers["content-length"]);
    }
    res.status(proxyRes.statusCode);
    proxyRes.pipe(res);
  });

  request.on("error", (err) => {
    console.error("Proxy fetch error:", err.message);
    res.status(500).json({ error: "Proxy error: " + err.message });
  });
}

// ─── Route 1: Get YouTube video info via oEmbed ──────────────────────────────
// GET /api/info?videoId=xxxx
app.get("/api/info", (req, res) => {
  const { videoId } = req.query;
  if (!videoId) return res.status(400).json({ error: "videoId required" });

  const oEmbedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`;

  proxyFetch(oEmbedUrl, res);
});

// ─── Route 2: Proxy YouTube thumbnail ────────────────────────────────────────
// GET /api/thumbnail?videoId=xxxx
app.get("/api/thumbnail", (req, res) => {
  const { videoId } = req.query;
  if (!videoId) return res.status(400).json({ error: "videoId required" });

 const thumbUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  proxyFetch(thumbUrl, res);
});

// ─── Route 3: Proxy any YouTube page ─────────────────────────────────────────
// GET /api/proxy?url=https://...
app.get("/api/proxy", (req, res) => {
  const targetUrl = req.query.url;
  if (!targetUrl) return res.status(400).json({ error: "url param required" });

  // Security: only allow youtube.com / ytimg.com domains
  const parsed = url.parse(targetUrl);
  const allowed = ["youtube.com", "www.youtube.com", "img.youtube.com",
                   "i.ytimg.com", "ytimg.com", "googlevideo.com"];
  const isAllowed = allowed.some(
    (d) => parsed.hostname === d || parsed.hostname?.endsWith("." + d)
  );

  if (!isAllowed) {
    return res.status(403).json({ error: "Domain not allowed: " + parsed.hostname });
  }

  proxyFetch(targetUrl, res);
});
app.get("/api/search", async (req, res) => {
  const q = req.query.q;
  if (!q) return res.status(400).json({ error: "query required" });

  const target = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;

  https.get(target, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    }
  }, (ytRes) => {
    // Follow redirects
    if ([301, 302, 303, 307, 308].includes(ytRes.statusCode) && ytRes.headers.location) {
      ytRes.resume();
      return res.redirect(ytRes.headers.location);
    }

    let data = "";
    ytRes.on("data", chunk => data += chunk);
    ytRes.on("end", () => {
      const videos = [];
      // Use a fresh regex each call (no shared lastIndex issue)
      const regex = /"videoId":"([a-zA-Z0-9_-]{11})"[^}]*?"title":\{"runs":\[\{"text":"(.*?)"/g;
      let match;
      while ((match = regex.exec(data)) !== null) {
        const id = match[1];
        const title = match[2].replace(/\\u0026/g, '&').replace(/\\/g, '');
        if (!videos.find(v => v.id === id)) {
          videos.push({ id, title });
        }
        if (videos.length >= 20) break;
      }
      res.json(videos);
    });
  }).on("error", err => {
    console.error("Search error:", err.message);
    res.status(500).json({ error: err.message });
  });
});
// ─── Route 4: Health check ────────────────────────────────────────────────────
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
app.get(/^\/(?!api).*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`✅ Proxy server running on http://localhost:${PORT}`);
  console.log(`📡 Routes: /api/info  /api/thumbnail  /api/proxy`);
});

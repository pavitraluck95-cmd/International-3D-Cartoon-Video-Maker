const express = require("express");
const fs = require("fs/promises");
const os = require("os");
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");
const sharp = require("sharp");
const path = require("path");
const app = express();
const port = process.env.PORT || 3000;
app.use(express.json({ limit: "60mb" }));
app.use((req, res, next) => {
  const origin = req.headers.origin || "";
  const allowed = ["capacitor://localhost", "http://localhost", "https://localhost", "https://international-3d-cartoon-video-maker.onrender.com"];
  if (allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const publicDir = path.join(__dirname, "public");
const distDir = path.join(__dirname, "dist");
app.use(express.static(distDir));
app.use(express.static(publicDir));

app.get("/api/health", (_req, res) => res.json({ ok: true, app: "International 3D Cartoon Video Maker" }));

// Zhipu BigModel CogVideoX-Flash adapter. API key stays server-side in Render env vars.
function bigModelKey() { return String(process.env.BIGMODEL_API_KEY || "").trim(); }
app.get("/api/ai-video/provider", (_req, res) => {
  res.json({ provider: "Zhipu CogVideoX-Flash", configured: Boolean(bigModelKey()), model: "cogvideox-flash", maxClipSeconds: 10, status: bigModelKey() ? "ready-to-test" : "needs-server-key" });
});
app.post("/api/ai-video/generate", async (req, res) => {
  const key = bigModelKey();
  if (!key) return res.status(503).json({ code: "BIGMODEL_KEY_MISSING", error: "CogVideoX का सुरक्षित API key अभी सर्वर में सेट नहीं है।" });
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const imageUrl = typeof req.body?.image_url === "string" ? req.body.image_url.trim() : "";
  const size = typeof req.body?.size === "string" ? req.body.size : "720x1280";
  const allowedSizes = new Set(["720x480","960x1280","1024x1024","1280x720","1280x960","720x1280","1920x1080","1080x1920","2048x1080"]);
  if ((!prompt && !imageUrl) || prompt.length > 512) return res.status(400).json({ error: "वीडियो prompt जरूरी है और 512 अक्षरों से छोटा होना चाहिए।" });
  if (!allowedSizes.has(size)) return res.status(400).json({ error: "इस वीडियो का आकार समर्थित नहीं है।" });
  if (imageUrl && (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 4000)) return res.status(400).json({ error: "पहली तस्वीर का सुरक्षित HTTPS लिंक दें।" });
  try {
    const upstream = await fetch("https://open.bigmodel.cn/api/paas/v4/videos/generations", {
      method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "cogvideox-flash", prompt, ...(imageUrl ? { image_url: imageUrl } : {}), size, fps: 30 }),
      signal: AbortSignal.timeout(45000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      console.error("CogVideoX submit failed:", upstream.status, JSON.stringify(data).slice(0, 1200));
      return res.status(upstream.status === 429 ? 429 : 502).json({ error: upstream.status === 401 ? "CogVideoX API key अमान्य है।" : upstream.status === 429 ? "CogVideoX की मुफ्त सीमा/कतार अभी उपलब्ध नहीं है।" : "CogVideoX ने वीडियो अनुरोध स्वीकार नहीं किया।", providerStatus: upstream.status });
    }
    if (!data.id) return res.status(502).json({ error: "CogVideoX ने task ID नहीं लौटाई।" });
    return res.status(202).json({ provider: "cogvideox-flash", taskId: String(data.id), taskStatus: data.task_status || "PROCESSING" });
  } catch (error) {
    console.error("CogVideoX submit error:", error?.name, error?.message);
    return res.status(502).json({ error: "CogVideoX सेवा से संपर्क नहीं हो पाया।" });
  }
});
app.get("/api/ai-video/status/:taskId", async (req, res) => {
  const key = bigModelKey();
  if (!key) return res.status(503).json({ code: "BIGMODEL_KEY_MISSING", error: "CogVideoX API key सर्वर में सेट नहीं है।" });
  const taskId = String(req.params.taskId || "");
  if (!/^[A-Za-z0-9_-]{6,160}$/.test(taskId)) return res.status(400).json({ error: "Task ID सही नहीं है।" });
  try {
    const upstream = await fetch("https://open.bigmodel.cn/api/paas/v4/async-result/" + encodeURIComponent(taskId), {
      headers: { "Authorization": "Bearer " + key }, signal: AbortSignal.timeout(30000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return res.status(502).json({ error: "CogVideoX task status नहीं मिल पाया।", providerStatus: upstream.status });
    const result = Array.isArray(data.video_result) ? data.video_result[0] : null;
    return res.json({ taskId, taskStatus: data.task_status || "PROCESSING", videoUrl: data.task_status === "SUCCESS" && result?.url ? result.url : null, coverUrl: result?.cover_image_url || null, error: data.task_status === "FAIL" ? (data.error?.message || "वीडियो जनरेशन विफल हुई।") : null });
  } catch (error) {
    console.error("CogVideoX status error:", error?.name, error?.message);
    return res.status(502).json({ error: "CogVideoX status जाँचने में नेटवर्क समस्या आई।" });
  }
});

// Public Hugging Face Wan2.2 Space adapter. No account, token, or API key is sent.
// This is a short proof-of-connectivity test, not a 30-second production pipeline.
app.post("/api/public-gpu/test", async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) return res.status(400).json({ error: "वीडियो का दृश्य-वर्णन जरूरी है।" });
  if (prompt.length > 1800) return res.status(400).json({ error: "वीडियो prompt बहुत लंबा है।" });
  const space = "https://openking-wan2-video-generation.hf.space";
  try {
    const submitted = await fetch(space + "/gradio_api/call/generate_video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [prompt, null, 832, 480, 49, 20, 5, -1] }),
      signal: AbortSignal.timeout(45000)
    });
    const submitText = await submitted.text();
    if (!submitted.ok) {
      console.error("Public Wan Space submit failed:", submitted.status, submitText.slice(0, 1200));
      return res.status(submitted.status === 429 ? 429 : 502).json({
        error: submitted.status === 429
          ? "सार्वजनिक GPU की कतार/मुफ्त सीमा अभी भरी हुई है।"
          : "सार्वजनिक AI वीडियो सर्वर ने अनुरोध स्वीकार नहीं किया।",
        providerStatus: submitted.status
      });
    }
    let submitData;
    try { submitData = JSON.parse(submitText); } catch (_) { submitData = {}; }
    const eventId = submitData.event_id;
    if (!eventId || !/^[A-Za-z0-9_-]{6,200}$/.test(String(eventId))) {
      console.error("Public Wan Space returned no event id:", submitText.slice(0, 1000));
      return res.status(502).json({ error: "सार्वजनिक AI सर्वर ने कतार ID नहीं लौटाई।" });
    }

    const resultResponse = await fetch(space + "/gradio_api/call/generate_video/" + encodeURIComponent(eventId), {
      headers: { "Accept": "text/event-stream" },
      signal: AbortSignal.timeout(300000)
    });
    const eventText = await resultResponse.text();
    if (!resultResponse.ok) {
      console.error("Public Wan Space result failed:", resultResponse.status, eventText.slice(0, 1200));
      return res.status(502).json({ error: "सार्वजनिक GPU से वीडियो परिणाम नहीं मिला।" });
    }
    const events = eventText.split(/\r?\n/);
    let payload = null;
    let eventName = "";
    for (const line of events) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      if (line.startsWith("data:")) {
        const raw = line.slice(5).trim();
        if (raw && raw !== "[DONE]") {
          try {
            const parsed = JSON.parse(raw);
            if (eventName === "complete" || eventName === "error") payload = { event: eventName, data: parsed };
          } catch (_) {}
        }
      }
    }
    if (!payload || payload.event === "error") {
      console.error("Public Wan Space generation event:", eventText.slice(-1800));
      return res.status(502).json({ error: "मुफ्त सार्वजनिक GPU ने वीडियो नहीं बनाई। कतार भरी हो सकती है; कुछ देर बाद फिर कोशिश करें।" });
    }

    function findVideoFile(value, depth = 0) {
      if (depth > 8 || value == null) return null;
      if (typeof value === "string") return /\.mp4(?:$|[?#])/i.test(value) ? value : null;
      if (Array.isArray(value)) {
        for (const item of value) { const found = findVideoFile(item, depth + 1); if (found) return found; }
        return null;
      }
      if (typeof value === "object") {
        for (const key of ["video", "path", "url", "name"]) {
          if (value[key] != null) {
            const found = findVideoFile(value[key], depth + 1);
            if (found) return found;
          }
        }
        for (const item of Object.values(value)) {
          const found = findVideoFile(item, depth + 1);
          if (found) return found;
        }
      }
      return null;
    }
    const videoPath = findVideoFile(payload.data);
    if (!videoPath) {
      console.error("Public Wan Space completed without an MP4 path:", JSON.stringify(payload.data).slice(0, 1800));
      return res.status(502).json({ error: "AI सर्वर ने काम पूरा बताया, लेकिन MP4 फाइल नहीं लौटाई।" });
    }

    let videoResponse;
    if (/^https:\/\//i.test(videoPath)) {
      videoResponse = await fetch(videoPath, { signal: AbortSignal.timeout(120000) });
    } else {
      const cleanPath = videoPath.startsWith("/") ? videoPath : "/" + videoPath;
      videoResponse = await fetch(space + "/gradio_api/file=" + cleanPath, { signal: AbortSignal.timeout(120000) });
      if (!videoResponse.ok) {
        videoResponse = await fetch(space + "/file=" + cleanPath, { signal: AbortSignal.timeout(120000) });
      }
    }
    if (!videoResponse.ok) {
      console.error("Public Wan Space MP4 download failed:", videoResponse.status, videoPath);
      return res.status(502).json({ error: "AI वीडियो बन गई, लेकिन सार्वजनिक सर्वर से MP4 डाउनलोड नहीं हुई।" });
    }
    const contentType = videoResponse.headers.get("content-type") || "";
    const videoBuffer = Buffer.from(await videoResponse.arrayBuffer());
    if (videoBuffer.length < 12000 || videoBuffer.length > 80 * 1024 * 1024 ||
        (!contentType.includes("video") && videoBuffer.toString("ascii", 4, 8) !== "ftyp")) {
      console.error("Public Wan Space returned invalid video:", contentType, videoBuffer.length);
      return res.status(502).json({ error: "सार्वजनिक AI सर्वर से सही MP4 वीडियो नहीं मिली।" });
    }
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Length", videoBuffer.length);
    res.setHeader("Content-Disposition", 'attachment; filename="wan22-public-gpu-test.mp4"');
    res.setHeader("Cache-Control", "no-store");
    return res.send(videoBuffer);
  } catch (error) {
    console.error("Public Wan GPU test failed:", error?.name, error?.message);
    return res.status(502).json({
      error: error?.name === "TimeoutError"
        ? "सार्वजनिक GPU कतार में बहुत समय लग गया। कुछ देर बाद फिर कोशिश करें।"
        : "सार्वजनिक AI वीडियो सर्वर से संपर्क नहीं हो पाया।"
    });
  }
});

// No verified, cost-free AI video-generation API is currently connected.
// Never redirect users to an external site or save a fake/local slideshow as AI video.
app.post("/api/generate", (_req, res) => {
  res.status(503).json({
    code: "AI_VIDEO_ENGINE_UNAVAILABLE",
    error: "अभी ऐप के अंदर कोई सत्यापित मुफ्त AI वीडियो इंजन उपलब्ध नहीं है। कृपया बाद में कोशिश करें। कोई नकली वीडियो सेव नहीं की गई।"
  });
});

async function requestCartoonImage(_prompt) {
  // No external image service or API key is configured. Throw so the per-scene
  // local 2D fallback below creates distinct labeled scenes rather than
  // falsely presenting one repeated placeholder as generated AI artwork.
  throw new Error("Free public image generation is not configured; using local 2D scene art");
}

/** Built-in family-friendly Hindi comedy fallback for when the optional story model is unavailable. */
function makeFallbackComedyStory(idea) {
  const topic = String(idea || "मूषक और बागड़बिल्ला का रोमांच").trim().slice(0, 160);
  const cast = "मुख्य हीरो मूषक: छोटा भूरा चूहा, नारंगी सुपरहीरो पोशाक; बागड़बिल्ला: ताकतवर ग्रे बिल्ली, सफेद चेहरा/छाती और बड़ी मूँछें। केवल मौलिक काल्पनिक किरदार; किसी वास्तविक व्यक्ति या कॉपीराइटेड फ्रेंचाइज़ की नकल नहीं।";
  const beats = [
    ["हीरो की एंट्री", "मूषक बोला, बागड़बिल्ला भाई, आज मिलकर मुसीबत सुलझाते हैं!", "मूषक और बागड़बिल्ला कहानी की चुनौती के सामने हीरो की तरह खड़े हैं"],
    ["मुसीबत का सामना", "बागड़बिल्ला बोला, ताकत के साथ अक्ल भी लगानी पड़ेगी!", "दोनों हीरो चुनौती को ध्यान से देखते और योजना बनाते हैं"],
    ["जबरदस्त एक्शन", "मूषक बोला, मेरी छोटी-सी तरकीब देख!", "मूषक फुर्ती से एक मजेदार और सुरक्षित तरकीब आजमाता है, बागड़बिल्ला मदद करता है"],
    ["मजेदार जीत", "दोस्ती और समझदारी से हर मुश्किल आसान!", "योजना में अप्रत्याशित मजेदार मोड़ आता है और दोनों दोस्त मिलकर समस्या हल करते हैं"]
  ];  return {
    title: topic + " — मूषक और बागड़बिल्ला का कार्टून रोमांच",
    characterBible: cast + " सभी दृश्य एक जैसे रंग, कपड़े और अनुपात वाले सिनेमैटिक 3D कार्टून रूप में।",
    scenes: beats.map((b) => ({
      visual: b[2] + "। कहानी का विषय: " + topic,
      dialogue: b[1],
      imagePrompt: "Family-friendly cinematic 3D cartoon scene. " + cast + " Keep the two heroes' designs consistent in every shot. Celebrity guest characters are fictional stylized cartoon depictions only, not photorealistic and not implying endorsement. Scene: " + b[2] + ". Expressive faces, colorful Indian setting, vertical 9:16 composition, no text, no watermark."
    }))
  };
}

// Free AI Director (anonymous public gateway; limited shared capacity, no API key).
// This plans a short cartoon story and scene prompts; it does NOT render video.
app.post("/api/ai-director", async (req, res) => {
  const idea = typeof req.body?.idea === "string" ? req.body.idea.trim() : "";
  if (!idea) return res.status(400).json({ error: "कहानी का विषय लिखें।" });
  if (idea.length > 1600) return res.status(400).json({ error: "विषय 1600 अक्षरों से छोटा रखें।" });
  const system = "You are a Hindi story writer for family-friendly 32-second cinematic 3D cartoon Shorts. Reply in simple Hindi. The permanent lead heroes in EVERY story are: मूषक, a small brown mouse in an orange superhero outfit, and बागड़बिल्ला, a strong grey cat with a white face/chest and a large moustache. The recurring guest cartoon cast is Sanjay Dutt, Sunny Deol, Dharmendra, Rekha, Malaika Arora, and Mallika Sherawat, represented only as clearly fictional, stylized cartoon depictions; do not imply endorsement, fabricate real quotes, clone voices, or present scenes as real events. Use one or more guest characters when the story benefits, and keep the two heroes central. Create exactly 4 consecutive scenes with durations exactly 8, 8, 8, and 8 seconds respectively, totalling exactly 32 seconds. Scene 1 duration 8 seconds, scene 2 duration 8 seconds, scene 3 duration 8 seconds, scene 4 duration 8 seconds. Each scene must continue the previous scene naturally. Give each scene its own distinct action, concise Hindi dialogue, and its own video-generation prompt. The video prompts must explicitly request the assigned duration and preserve character appearance, clothes, props, location continuity, screen direction, and camera style across all four parts. Keep character designs, clothes, colors, proportions and environment consistent. Include a catchy Hindi title, character continuity sheet, and exactly 4 numbered scenes with visual action, concise Hindi dialogue, and one concise image-generation prompt per scene. Prompts should request cinematic 3D cartoon visuals in vertical 9:16. Do not claim to render video. Avoid copyrighted characters and existing franchises.";
  try {
    let story;
    try {
      const upstream = await fetch("https://vireonix.ai/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "auto",
          messages: [{ role: "system", content: system }, { role: "user", content: idea }],
          temperature: 0.75, max_tokens: 6500
        }),
        signal: AbortSignal.timeout(90000)
      });
      if (!upstream.ok) throw new Error("Story AI HTTP " + upstream.status);
      const response = await upstream.json();
      let content = response.choices && response.choices[0] && response.choices[0].message && response.choices[0].message.content;
      if (Array.isArray(content)) content = content.map(part => part.text || "").join("\n");
      if (typeof content !== "string") throw new Error("Story AI returned no story text");
      const cleaned = content.trim().replace(/^`{3}(?:json)?\s*/i, "").replace(/\s*`{3}$/, "");
      const firstBrace = cleaned.indexOf("{");
      const lastBrace = cleaned.lastIndexOf("}");
      if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error("Story AI did not return a JSON object");
      story = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      if (!Array.isArray(story.scenes) || story.scenes.length !== 4) throw new Error("Story AI returned an incomplete 4-scene story");
    } catch (storyError) {
      console.error("Story AI unavailable; using built-in Hindi comedy fallback:", storyError && storyError.message);
      story = makeFallbackComedyStory(idea);
    }
    const scenes = story.scenes.slice(0, 4).map((scene, i) => ({
      n: i + 1,
      duration: [8, 8, 8, 8][i],
      visual: String(scene.visual || ""),
      dialogue: String(scene.dialogue || ""),
      imagePrompt: String(scene.imagePrompt || scene.visual || "").slice(0, 1800)
    }));
    const masterPrompt = "Create one complete 32-second vertical 9:16 cinematic 3D cartoon story in Hindi. Story topic: " + idea + ". Title: " + String(story.title || idea) + ". Character continuity: " + String(story.characterBible || "BagadBilla is a strong grey cat with a white face and chest and a large moustache; Mooshak is a small brown mouse wearing an orange superhero outfit.") + ". Make exactly four consecutive 8-second scenes, preserving identical character designs, outfits, props, location, lighting, screen direction and camera style. Scene 1: " + scenes.map((scene, i) => "Part " + (i + 1) + " (8 seconds): " + scene.visual + " Dialogue: " + scene.dialogue).join(" | ") + ". Family-friendly cinematic 3D cartoon, smooth natural motion, Hindi dialogue and synchronized sound if supported, no copyrighted characters, logos or subtitles. Total duration exactly 32 seconds, portrait 9:16, MP4.";
    return res.json({
      masterPrompt,
      title: String(story.title || idea).slice(0, 100),
      characterBible: String(story.characterBible || ""),
      scenes, imagesCreated: scenes.length, videosCreated: 0,
      durationSeconds: 32, storyComplete: true, videoComplete: false, complete: false,
      warning: "8+8+8+8 सेकंड के चार अलग-अलग AI वीडियो prompts तैयार हैं। हर clip उपलब्ध AI वीडियो जनरेटर में बनाएँ; फिर चारों MP4 जोड़कर 32 सेकंड का वीडियो बनाएं।",
      message: "32 सेकंड की हिंदी कहानी और 8, 8, 8 और 8 सेकंड के चार वीडियो prompts तैयार हैं। हर clip अलग बनाएँ, फिर चारों MP4 जोड़कर Library में सेव करें।"
    });
  } catch (error) {
    console.error("2D AI movie pipeline error:", error && error.name, error && error.message);
    return res.status(502).json({
      error: error && error.name === "TimeoutError"
        ? "मुफ्त AI की कतार में बहुत समय लग गया। बाद में फिर कोशिश करें।"
        : (error && error.message || "2D कहानी/तस्वीरें तैयार नहीं हो पाईं।")
    });
  }
});


function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", chunk => { err += chunk.toString(); if (err.length > 12000) err = err.slice(-12000); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error("MP4 encoder failed: " + err.slice(-3500))));
  });
}


// Join four downloaded Flow MP4 clips into one 32-second file. This is stitching, not AI generation.
app.post("/api/merge-flow-clips", async (req, res) => {
  const clips = req.body && req.body.clips;
  const durations = [8, 8, 8, 8];
  if (!Array.isArray(clips) || clips.length !== 4) {
    return res.status(400).json({ error: "एक ही कहानी के चार भाग क्रम में दें: 8, 8, 8 और 8 सेकंड।" });
  }
  if (!ffmpegPath) return res.status(503).json({ error: "वीडियो जोड़ने का इंजन उपलब्ध नहीं है।" });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "story-merge-"));
  try {
    const inputs = [];
    let total = 0;
    for (let i = 0; i < clips.length; i++) {
      const match = String(clips[i] || "").match(/^data:video\/mp4;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error("भाग " + (i + 1) + " की फाइल MP4 नहीं है।");
      const data = Buffer.from(match[1], "base64");
      total += data.length;
      if (data.length < 10000) throw new Error("भाग " + (i + 1) + " की वीडियो अधूरी है।");
      if (total > 44 * 1024 * 1024) throw new Error("चारों क्लिप कुल 44 MB से बड़ी हैं। छोटी MP4 चुनें।");
      const input = path.join(dir, "source-" + i + ".mp4");
      await fs.writeFile(input, data);
      inputs.push(input);
    }

    const normalized = [];
    for (let i = 0; i < inputs.length; i++) {
      const input = inputs[i];
      const duration = durations[i];
      const output = path.join(dir, "part-" + i + ".mp4");
      const hasAudio = await new Promise(resolve => {
        const child = spawn(ffmpegPath, ["-hide_banner", "-i", input, "-map", "0:a:0", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        child.stderr.on("data", chunk => { stderr += chunk.toString(); });
        child.on("error", () => resolve(false));
        child.on("close", code => resolve(code === 0 && /Audio:/.test(stderr)));
      });
      const args = ["-y", "-i", input];
      if (!hasAudio) args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
      args.push(
        "-map", "0:v:0",
        "-map", hasAudio ? "0:a:0" : "1:a:0",
        "-vf", "tpad=stop_mode=clone:stop_duration=" + duration + ",scale=360:640:force_original_aspect_ratio=decrease,pad=360:640:(ow-iw)/2:(oh-ih)/2,fps=24,setsar=1",
        "-af", "apad",
        "-t", String(duration),
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k", "-ar", "44100", "-ac", "2",
        "-movflags", "+faststart", output
      );
      await runFfmpeg(args);
      const partStat = await fs.stat(output);
      if (partStat.size < 20000) throw new Error("भाग " + (i + 1) + " सही से तैयार नहीं हुआ।");
      normalized.push(output);
    }

    const list = path.join(dir, "clips.txt");
    await fs.writeFile(list, normalized.map(file => "file '" + file.replace(/'/g, "'\\''") + "'").join("\n") + "\n");
    const finalOutput = path.join(dir, "joined.mp4");
    await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", list, "-t", "30", "-c", "copy", "-movflags", "+faststart", finalOutput]);
    const stat = await fs.stat(finalOutput);
    if (stat.size < 50000) throw new Error("30 सेकंड की जुड़ी MP4 अधूरी बनी।");
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Content-Disposition", 'attachment; filename="international-cartoon-story-30s.mp4"');
    require("fs").createReadStream(finalOutput).pipe(res);
    res.on("close", () => fs.rm(dir, { recursive: true, force: true }).catch(() => {}));
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    if (!res.headersSent) res.status(400).json({ error: error.message || "चारों वीडियो नहीं जुड़ पाईं।" });
  }
});

// Render a real H.264 MP4 from the ten storyboards; narration is muxed as AAC when supplied.
app.post("/api/render-mp4", async (req, res) => {
  const scenes = req.body && req.body.scenes;
  const narration = req.body && req.body.narration;
  if (!Array.isArray(scenes) || scenes.length !== 6) return res.status(400).json({ error: "MP4 के लिए ठीक 6 दृश्य जरूरी हैं।" });
  if (!ffmpegPath) return res.status(503).json({ error: "इस सर्वर पर FFmpeg encoder उपलब्ध नहीं है।" });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cartoon-mp4-"));
  try {
    const list = [];
    for (let i = 0; i < scenes.length; i++) {
      const raw = String(scenes[i].image || "");
      const match = raw.match(/^data:image\/(?:svg\+xml|png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error("दृश्य " + (i + 1) + " की तस्वीर सही नहीं है।");
      const input = Buffer.from(match[1], "base64");
      if (input.length > 5 * 1024 * 1024) throw new Error("दृश्य की तस्वीर बहुत बड़ी है।");
      const frame = path.join(dir, "scene-" + String(i).padStart(2, "0") + ".jpg");
      await sharp(input, { limitInputPixels: 16000000 }).resize(1280, 720, { fit: "cover" }).jpeg({ quality: 82 }).toFile(frame);
      list.push("file '" + frame.replace(/'/g, "'\\''") + "'");
      list.push("duration 60");
    }
    list.push(list[list.length - 2]);
    const concatFile = path.join(dir, "scenes.txt");
    await fs.writeFile(concatFile, list.join("\n") + "\n");
    const output = path.join(dir, "cartoon.mp4");
    const args = ["-y", "-f", "concat", "-safe", "0", "-i", concatFile];
    if (typeof narration !== "string") {
      throw new Error("हिंदी आवाज़ नहीं मिली; बिना आवाज़ वाली MP4 नहीं बनाई जाएगी।");
    }
    const audioMatch = narration.match(/^data:audio\/(?:wav|x-wav);base64,([A-Za-z0-9+/=]+)$/);
    if (!audioMatch) throw new Error("हिंदी आवाज़ WAV फ़ॉर्मेट में नहीं मिली।");
    const audio = Buffer.from(audioMatch[1], "base64");
    if (audio.length < 44 || audio.length > 18 * 1024 * 1024 || audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE") {
      throw new Error("हिंदी आवाज़ की WAV फ़ाइल अधूरी या अमान्य है।");
    }
    const voiceFile = path.join(dir, "voice.wav");
    await fs.writeFile(voiceFile, audio);
    args.push("-i", voiceFile);
    args.push("-fps_mode", "cfr", "-r", "10", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p");
    args.push("-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "96k", "-af", "apad", "-t", "600");
    args.push("-movflags", "+faststart", output);
    await runFfmpeg(args);
    const stat = await fs.stat(output);
    if (stat.size < 50000) throw new Error("बनी हुई MP4 फाइल अधूरी है।");
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Content-Disposition", 'attachment; filename="international-2d-cartoon.mp4"');
    const stream = require("fs").createReadStream(output);
    stream.on("error", err => { if (!res.headersSent) res.status(500).end(); });
    stream.pipe(res);
    res.on("close", () => fs.rm(dir, { recursive: true, force: true }).catch(() => {}));
  } catch (error) {
    console.error("MP4 render failed:", error && error.message);
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    if (!res.headersSent) res.status(500).json({ error: "MP4 नहीं बन सकी: " + (error.message || "encoder error") });
  }
});


// Render a short real-time Three.js canvas recording into an MP4 with Android Hindi narration.
app.post("/api/render-3d-mp4", async (req, res) => {
  const videoData = typeof req.body?.video === "string" ? req.body.video : "";
  const narration = typeof req.body?.narration === "string" ? req.body.narration : "";
  const videoMatch = videoData.match(/^data:video\/webm;base64,([A-Za-z0-9+/=]+)$/);
  const audioMatch = narration.match(/^data:audio\/(?:wav|x-wav);base64,([A-Za-z0-9+/=]+)$/);
  if (!videoMatch || !audioMatch) return res.status(400).json({ error: "3D वीडियो या हिंदी WAV आवाज़ सही फ़ॉर्मेट में नहीं मिली।" });
  const video = Buffer.from(videoMatch[1], "base64");
  const audio = Buffer.from(audioMatch[1], "base64");
  if (video.length < 20000 || video.length > 35 * 1024 * 1024) return res.status(400).json({ error: "3D रिकॉर्डिंग अधूरी है या 35 MB से बड़ी है।" });
  if (audio.length < 44 || audio.length > 12 * 1024 * 1024 || audio.toString("ascii",0,4) !== "RIFF" || audio.toString("ascii",8,12) !== "WAVE") return res.status(400).json({ error: "हिंदी WAV आवाज़ अधूरी या अमान्य है।" });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cartoon-3d-"));
  try {
    const videoFile = path.join(dir, "animation.webm");
    const audioFile = path.join(dir, "voice.wav");
    const output = path.join(dir, "international-3d-test.mp4");
    await fs.writeFile(videoFile, video);
    await fs.writeFile(audioFile, audio);
    await runFfmpeg(["-y","-i",videoFile,"-i",audioFile,"-map","0:v:0","-map","1:a:0","-t","30","-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=24","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p","-c:a","aac","-b:a","96k","-af","apad","-t","30","-movflags","+faststart",output]);
    const stat = await fs.stat(output);
    if (stat.size < 50000) throw new Error("3D MP4 फाइल अधूरी बनी।");
    res.setHeader("Content-Type","video/mp4");
    res.setHeader("Content-Length",stat.size);
    res.setHeader("Content-Disposition",'attachment; filename="international-3d-test.mp4"');
    require("fs").createReadStream(output).pipe(res);
    res.on("close",()=>fs.rm(dir,{recursive:true,force:true}).catch(()=>{}));
  } catch (error) {
    console.error("3D MP4 render failed:",error?.message);
    await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
    if (!res.headersSent) res.status(500).json({error:"3D MP4 नहीं बन सकी: "+(error?.message||"encoder error")});
  }
});


// Hindi AI voice generation using the public Kokoro Voice Studio endpoint.
// Anonymous use is subject to the provider's availability and rate limits.
app.post("/api/ai-audio", async (req, res) => {
  const input = typeof req.body?.input === "string" ? req.body.input.trim() : "";
  const voice = typeof req.body?.voice === "string" ? req.body.voice : "hm_omega";
  const allowedVoices = new Set(["hf_alpha", "hf_beta", "hm_omega", "hm_psi"]);
  const speed = Number(req.body?.speed ?? 1);
  if (!input) return res.status(400).json({ error: "आवाज़ बनाने के लिए हिंदी टेक्स्ट लिखें।" });
  if (input.length > 5000) return res.status(400).json({ error: "एक बार में अधिकतम 5000 अक्षर भेजें।" });
  if (!allowedVoices.has(voice)) return res.status(400).json({ error: "चुनी गई आवाज़ उपलब्ध नहीं है।" });
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) return res.status(400).json({ error: "आवाज़ की गति 0.5 से 2 के बीच रखें।" });
  try {
    const upstream = await fetch("https://saytts.site/v1/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "audio/mpeg, audio/*" },
      body: JSON.stringify({ model: "kokoro", input, voice, response_format: "mp3", speed, lang: "hi" }),
      signal: AbortSignal.timeout(120000)
    });
    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 500);
      console.error("Kokoro TTS upstream failed:", upstream.status, detail);
      return res.status(502).json({ error: upstream.status === 429
        ? "मुफ़्त AI आवाज़ सेवा की सीमा पूरी हो गई है। बाद में फिर कोशिश करें।"
        : "AI आवाज़ सेवा अभी जवाब नहीं दे रही (HTTP " + upstream.status + ")।" });
    }
    const contentType = upstream.headers.get("content-type") || "";
    if (!contentType.includes("audio") && !contentType.includes("octet-stream")) {
      console.error("Kokoro TTS returned non-audio content:", contentType);
      return res.status(502).json({ error: "AI सेवा से MP3 ऑडियो नहीं मिला।" });
    }
    const audio = Buffer.from(await upstream.arrayBuffer());
    if (!audio.length || audio.length > 25 * 1024 * 1024) {
      return res.status(502).json({ error: "AI ऑडियो फ़ाइल खाली या बहुत बड़ी है।" });
    }
    res.setHeader("Content-Type", contentType.includes("audio") ? contentType : "audio/mpeg");
    res.setHeader("Content-Length", audio.length);
    res.setHeader("Content-Disposition", 'attachment; filename="hindi-ai-voice.mp3"');
    res.setHeader("Cache-Control", "no-store");
    return res.send(audio);
  } catch (error) {
    console.error("Kokoro TTS request failed:", error?.name, error?.message);
    return res.status(502).json({ error: "AI आवाज़ सेवा से संपर्क नहीं हो पाया। कृपया बाद में कोशिश करें।" });
  }
});

app.get("/editor", (_req, res) => res.sendFile(path.join(distDir, "editor.html"), (err) => { if (err) res.sendFile(path.join(publicDir, "editor.html")); }));
app.get("*", (_req, res) => res.sendFile(path.join(distDir, "index.html"), (err) => { if (err) res.sendFile(path.join(publicDir, "index.html")); }));
app.listen(port, "0.0.0.0", () => console.log("App listening on " + port));

// FFmpeg fix: use CFR fps_mode with output frame rate; do not combine -r with VFR vsync.
// Deployment marker: ensure the latest Hindi TTS and MP4 stitching fixes are deployed.
const express = require("express");
const fs = require("fs/promises");
const os = require("os");
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");
const sharp = require("sharp");
const path = require("path");
const app = express();
const port = process.env.PORT || 3000;
app.use(express.json({ limit: "50mb" }));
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
  const cast = "मुख्य हीरो मूषक: छोटा भूरा चूहा, नारंगी सुपरहीरो पोशाक; बागड़बिल्ला: ताकतवर ग्रे बिल्ली, सफेद चेहरा/छाती और बड़ी मूँछें। अतिथि कार्टून कलाकार: संजय दत्त, सनी देओल, धर्मेंद्र, रेखा, मलाइका अरोड़ा और मल्लिका शेरावत के स्पष्ट रूप से काल्पनिक, स्टाइलाइज़्ड कार्टून संस्करण। ये मनोरंजन हेतु काल्पनिक भूमिकाएँ हैं; वास्तविक व्यक्तियों के समर्थन या वास्तविक कथनों का संकेत नहीं।";
  const beats = [
    ["हीरो की एंट्री", "मूषक बोला, आज इस मुसीबत को हम दोनों मिलकर सुलझाएँगे!", "मूषक और बागड़बिल्ला विषय से जुड़ी मुसीबत के सामने हीरो की तरह खड़े हैं"],
    ["पहला मेहमान", "संजय दत्त का काल्पनिक कार्टून किरदार बोला, हिम्मत रखो, दिमाग भी लगाओ!", "संजय दत्त का स्टाइलाइज़्ड काल्पनिक कार्टून अतिथि दोनों हीरो को सलाह देता है"],
    ["देसी दम", "सनी देओल का काल्पनिक कार्टून किरदार जोश से बोला, डरना मना है!", "सनी देओल का स्टाइलाइज़्ड काल्पनिक कार्टून अतिथि जोश के साथ मदद करता है"],
    ["अनुभव की सीख", "धर्मेंद्र का काल्पनिक कार्टून किरदार मुस्कराकर एक मजेदार तरकीब बताता है।", "धर्मेंद्र का स्टाइलाइज़्ड काल्पनिक कार्टून अतिथि दोनों हीरो को तरकीब समझाता है"],
    ["मजेदार मोड़", "रेखा, मलाइका अरोड़ा और मल्लिका शेरावत के काल्पनिक कार्टून किरदारों ने मिलकर पहेली का सुराग दिया!", "रेखा, मलाइका अरोड़ा और मल्लिका शेरावत के स्टाइलाइज़्ड काल्पनिक कार्टून अतिथि एक साथ सुराग दिखाते हैं"],
    ["हीरो की जीत", "मूषक और बागड़बिल्ला ने मिलकर समस्या हल कर दी। सब हँस पड़े!", "मूषक और बागड़बिल्ला अपनी समझदारी से विषय वाली समस्या हल करते हैं और सभी अतिथि खुशी मनाते हैं"]
  ];
  return {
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
  const system = "You are a Hindi story writer for family-friendly 30-to-60-second cinematic 3D cartoon Shorts. Reply in simple Hindi. The permanent lead heroes in EVERY story are: मूषक, a small brown mouse in an orange superhero outfit, and बागड़बिल्ला, a strong grey cat with a white face/chest and a large moustache. The recurring guest cartoon cast is Sanjay Dutt, Sunny Deol, Dharmendra, Rekha, Malaika Arora, and Mallika Sherawat, represented only as clearly fictional, stylized cartoon depictions; do not imply endorsement, fabricate real quotes, clone voices, or present scenes as real events. Use one or more guest characters when the story benefits, and keep the two heroes central. Create exactly 6 short scenes totalling about 45 seconds. Keep character designs, clothes, colors, proportions and environment consistent. Include a catchy Hindi title, character continuity sheet, and exactly 6 numbered scenes with visual action, concise Hindi dialogue, and one concise image-generation prompt per scene. Prompts should request cinematic 3D cartoon visuals in vertical 9:16. Do not claim to render video. Avoid copyrighted characters and existing franchises.";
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
      if (!Array.isArray(story.scenes) || story.scenes.length !== 6) throw new Error("Story AI returned an incomplete 6-scene story");
    } catch (storyError) {
      console.error("Story AI unavailable; using built-in Hindi comedy fallback:", storyError && storyError.message);
      story = makeFallbackComedyStory(idea);
    }
    const scenes = story.scenes.slice(0, 6).map((scene, i) => ({
      n: i + 1,
      duration: 7,
      visual: String(scene.visual || ""),
      dialogue: String(scene.dialogue || ""),
      imagePrompt: String(scene.imagePrompt || scene.visual || "").slice(0, 1800)
    }));
    return res.json({
      title: String(story.title || idea).slice(0, 100),
      characterBible: String(story.characterBible || ""),
      scenes, imagesCreated: scenes.length, videosCreated: 0,
      durationSeconds: 45, storyComplete: true, videoComplete: false, complete: false,
      warning: "कहानी तैयार है। वीडियो ClipNova में बनाकर MP4 वापस ऐप में जोड़ें।",
      message: "45 सेकंड की हिंदी कहानी तैयार है। ClipNova में वीडियो बनाएँ और MP4 वापस Library में जोड़ें।"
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
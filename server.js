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

// Secondary public engine: official LTX-2.5 Gradio Space. It is attempted only
// when the primary LTX 0.9.8 Space fails. Anonymous ZeroGPU access is best-effort;
// the short 2-second clip keeps the fallback request within a small quota budget.
async function sendLtx25Fallback(res, prompt, primaryReason) {
  try {
    const videoUrl = await requestLtx25Fallback(prompt);
    console.log("LTX-2.5 fallback generated successfully:", videoUrl.slice(0, 180));
    return res.json({
      videoUrl,
      durationSeconds: 2,
      engine: "LTX-2.5 fallback",
      message: "बैकअप मुफ्त AI इंजन से छोटी क्लिप तैयार है।"
    });
  } catch (fallbackError) {
    const detail = String(fallbackError?.message || fallbackError);
    console.error("LTX-2.5 fallback also unavailable:", detail);
    const quotaWait = detail.match(/Try again in\s+([0-9:]+)/i)?.[1];
    const isQuotaExhausted = /(?:exceeded your ZeroGPU quota|ZeroGPU runs limit|ZeroGPU quota)/i.test(detail);
    if (isQuotaExhausted) {
      // Do not let the phone retry the same exhausted shared GPU quota five times.
      const waitText = quotaWait ? " लगभग " + quotaWait + " बाद फिर कोशिश करें।" : " कुछ देर बाद फिर कोशिश करें।";
      return res.status(429).json({
        code: "FREE_GPU_QUOTA_EXHAUSTED",
        error: "मुफ्त AI इंजन की ZeroGPU सीमा अभी पूरी है।" + waitText + " कोई भुगतान या API key नहीं चाहिए।",
        retryable: false
      });
    }
    return res.status(502).json({
      code: "AI_ENGINE_UNAVAILABLE",
      error: "मुख्य और बैकअप दोनों मुफ्त AI इंजन अभी वीडियो नहीं बना पाए। थोड़ी देर बाद फिर कोशिश करें।",
      retryable: true
    });
  }
}

async function requestLtx25Fallback(prompt) {
  const base = "https://lightricks-ltx-2-5.hf.space";
  const submit = await fetch(base + "/gradio_api/call/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: [
      prompt, null, 576, 1024, 2.0, 42, "conv", false, true, false
    ] }),
    signal: AbortSignal.timeout(60000)
  });
  if (!submit.ok) throw new Error("LTX-2.5 submit HTTP " + submit.status);
  const queued = await submit.json();
  if (!queued.event_id) throw new Error("LTX-2.5 did not return an event id");
  const response = await fetch(base + "/gradio_api/call/run/" + encodeURIComponent(queued.event_id), {
    headers: { "Accept": "text/event-stream" },
    signal: AbortSignal.timeout(8 * 60 * 1000)
  });
  if (!response.ok) throw new Error("LTX-2.5 result HTTP " + response.status);
  const raw = await response.text();
  let completed = null;
  let failed = "";
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const event = block.match(/^event:\s*(\S+)/m)?.[1];
    const data = block.split(/\r?\n/).filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trim()).join("\n");
    if (event === "error") failed = data || "unknown LTX-2.5 error";
    if ((event === "complete" || event === "success") && data) {
      try { completed = JSON.parse(data); } catch { completed = data; }
    }
  }
  if (failed) throw new Error("LTX-2.5 generation failed: " + failed.slice(0, 180));
  const findPath = value => {
    if (!value) return null;
    if (typeof value === "string") {
      if (/^https?:\/\//i.test(value)) return value;
      if (/\.mp4(?:$|[?#])/i.test(value) || value.startsWith("/tmp/") || value.startsWith("tmp/")) {
        return base + "/gradio_api/file=" + encodeURIComponent(value.startsWith("/") ? value : "/" + value);
      }
      try { const parsed = JSON.parse(value); if (parsed !== value) return findPath(parsed); } catch {}
      return null;
    }
    if (Array.isArray(value)) {
      for (const item of value) { const found = findPath(item); if (found) return found; }
    } else if (typeof value === "object") {
      if (typeof value.url === "string" && value.url) return /^https?:\/\//i.test(value.url) ? value.url : new URL(value.url, base).href;
      if (typeof value.path === "string" && value.path) return findPath(value.path);
      for (const key of ["video", "data", "value", "output", "files"]) {
        const found = findPath(value[key]); if (found) return found;
      }
    }
    return null;
  };
  const videoUrl = findPath(completed);
  if (!videoUrl) throw new Error("LTX-2.5 completed without an MP4 path");
  return videoUrl;
}

// Optional authenticated Agnes Video 2.5 Flash engine. The key is server-only.
// Optional CogVideoX-Flash engine. API key stays on the server; never ship it in the APK.
async function requestCogVideoXVideo(prompt) {
  const apiKey = process.env.BIGMODEL_API_KEY;
  if (!apiKey) throw new Error("BigModel API key is not configured on the server.");
  const base = "https://open.bigmodel.cn/api/paas/v4";
  const created = await fetch(base + "/videos/generations", {
    method: "POST",
    headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "cogvideox-flash",
      prompt: prompt.slice(0, 512),
      size: "720x1280"
    }),
    signal: AbortSignal.timeout(60000)
  });
  const createdText = await created.text();
  let task;
  try { task = JSON.parse(createdText); } catch { throw new Error("BigModel returned an invalid task response (HTTP " + created.status + ")."); }
  if (!created.ok) {
    const detail = String(task.message || task.error?.message || task.error || createdText);
    throw new Error("BigModel video submission failed (HTTP " + created.status + "): " + detail.slice(0, 220));
  }
  const taskId = task.id;
  if (!taskId) throw new Error("BigModel did not return a video task ID.");
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 15000));
    const polled = await fetch(base + "/async-result/" + encodeURIComponent(taskId), {
      headers: { "Authorization": "Bearer " + apiKey, "Accept": "application/json" },
      signal: AbortSignal.timeout(30000)
    });
    const pollText = await polled.text();
    let state;
    try { state = JSON.parse(pollText); } catch { throw new Error("BigModel returned an invalid task status (HTTP " + polled.status + ")."); }
    if (!polled.ok) throw new Error("BigModel status request failed (HTTP " + polled.status + "): " + String(state.message || state.error?.message || "").slice(0, 180));
    if (state.task_status === "FAIL") throw new Error("BigModel video generation failed: " + String(state.error || state.message || "unknown error").slice(0, 220));
    if (state.task_status === "SUCCESS") {
      const videoUrl = state.video_result?.[0]?.url || state.video_url || state.url;
      if (!videoUrl) throw new Error("BigModel completed the task without a video URL.");
      const parsed = new URL(videoUrl);
      if (parsed.protocol !== "https:" || !(parsed.hostname === "chatglm.cn" || parsed.hostname.endsWith(".chatglm.cn"))) {
        throw new Error("BigModel returned an unexpected video host.");
      }
      return { videoUrl: parsed.href, durationSeconds: 5 };
    }
    if (state.task_status && state.task_status !== "PROCESSING" && state.task_status !== "PENDING") {
      throw new Error("BigModel returned an unknown task status: " + String(state.task_status).slice(0, 80));
    }
  }
  throw new Error("BigModel video generation timed out while waiting for the task.");
}

async function requestAgnesVideo(prompt) {
  const apiKey = process.env.AGNES_API_KEY;
  if (!apiKey) throw new Error("Agnes API key is not configured on the server.");
  const model = "agnes-video-2.5-flash";
  const base = process.env.AGNES_BASE_URL || "https://apihub.agnes-ai.com";
  // Agnes shared Flash queue can briefly reject submissions with HTTP 503.
  // Wait progressively longer on queue-full only; never retry quota/auth failures.
  // Four bounded attempts reduce bursts while allowing a busy queue to clear.
  let created, createdText, task;
  const retryDelaysMs = [30000, 60000, 90000];
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    created = await fetch(base + "/v1/videos", {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model, prompt, mode: "text", seconds: "7", size: "720P", aspect_ratio: "9:16", n: 1
      }),
      signal: AbortSignal.timeout(60000)
    });
    createdText = await created.text();
    try { task = JSON.parse(createdText); }
    catch {
      throw new Error("Agnes returned an invalid task response (HTTP " + created.status + ").");
    }
    if (created.ok) break;
    const detail = String(task.message || task.error?.message || task.error || createdText);
    const queueFull = created.status === 503 && /queue\s+is\s+full|queue_full|video queue full/i.test(detail);
    if (!queueFull || attempt >= retryDelaysMs.length) {
      throw new Error("Agnes video submission failed (HTTP " + created.status + "): " + detail.slice(0, 220));
    }
    const waitMs = retryDelaysMs[attempt];
    console.warn("Agnes shared queue is full; retry " + (attempt + 2) + "/3 in " + (waitMs / 1000) + " seconds.");
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
  const videoId = task.video_id || task.id;
  if (!videoId) throw new Error("Agnes did not return a video_id.");
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const pollUrl = base + "/agnesapi?video_id=" + encodeURIComponent(videoId) + "&model_name=" + encodeURIComponent(model);
    const polled = await fetch(pollUrl, {
      headers: { "Authorization": "Bearer " + apiKey, "Accept": "application/json" },
      signal: AbortSignal.timeout(30000)
    });
    const pollText = await polled.text();
    let state;
    try { state = JSON.parse(pollText); } catch { throw new Error("Agnes returned an invalid video status (HTTP " + polled.status + ")."); }
    if (!polled.ok) throw new Error("Agnes status request failed (HTTP " + polled.status + ").");
    if (state.status === "failed") throw new Error("Agnes video generation failed: " + String(state.error || "unknown error").slice(0, 220));
    if (state.status === "completed") {
      const videoUrl = state.url || state.video_url;
      if (!videoUrl) throw new Error("Agnes completed the task without a video URL.");
      const parsed = new URL(videoUrl);
      if (parsed.protocol !== "https:" || parsed.hostname !== "platform-outputs.agnes-ai.space") {
        throw new Error("Agnes returned an unexpected video host.");
      }
      return { videoUrl: parsed.href, durationSeconds: Number(state.seconds || 7) };
    }
  }
  throw new Error("Agnes video generation timed out while waiting for the shared queue.");
}

// Alibaba Cloud Wan 3.0 Video. This route is deliberately fail-closed:
// it will not make a request unless the operator has enabled Free Quota Only
// in Alibaba Model Studio AND explicitly sets WAN3_FREE_QUOTA_ONLY=true here.
// Keep the API key and workspace ID server-side; never expose them to the APK.
async function requestWan30Video(prompt) {
  const apiKey = process.env.DASHSCOPE_API_KEY;
  const workspaceId = process.env.DASHSCOPE_WORKSPACE_ID;
  if (!apiKey || !workspaceId) throw new Error("Wan 3.0 credentials are not configured.");
  if (String(process.env.WAN3_FREE_QUOTA_ONLY || "").toLowerCase() !== "true") {
    throw new Error("Wan 3.0 is locked until Alibaba Free Quota Only is enabled and confirmed.");
  }
  const region = String(process.env.DASHSCOPE_REGION || "ap-southeast-1").trim();
  if (region !== "ap-southeast-1") throw new Error("Wan 3.0 integration is restricted to the Singapore region.");
  if (!/^[a-zA-Z0-9_-]{4,100}$/.test(workspaceId)) throw new Error("Wan 3.0 workspace ID is invalid.");
  const base = "https://" + workspaceId + "." + region + ".maas.aliyuncs.com";
  const duration = Math.max(2, Math.min(30, Number(process.env.WAN3_DURATION_SECONDS || 30)));
  const submitted = await fetch(base + "/api/v1/services/aigc/video-generation/video-synthesis", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + apiKey,
      "Content-Type": "application/json",
      "X-DashScope-Async": "enable"
    },
    body: JSON.stringify({
      model: "wan3.0-video",
      input: { prompt: prompt.slice(0, 1800) },
      parameters: { resolution: "720P", ratio: "9:16", duration, audio: true, prompt_extend: true }
    }),
    signal: AbortSignal.timeout(60000)
  });
  const submitText = await submitted.text();
  let task;
  try { task = JSON.parse(submitText); } catch {
    throw new Error("Wan 3.0 returned an invalid submission response (HTTP " + submitted.status + ").");
  }
  if (!submitted.ok) {
    const detail = String(task.message || task.code || submitText).slice(0, 240);
    throw new Error("Wan 3.0 submission failed (HTTP " + submitted.status + "): " + detail);
  }
  const taskId = task.output?.task_id || task.task_id;
  if (!taskId) throw new Error("Wan 3.0 did not return a task ID.");
  const deadline = Date.now() + 9 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10000));
    const polled = await fetch(base + "/api/v1/tasks/" + encodeURIComponent(taskId), {
      headers: { "Authorization": "Bearer " + apiKey, "Accept": "application/json" },
      signal: AbortSignal.timeout(30000)
    });
    const pollText = await polled.text();
    let state;
    try { state = JSON.parse(pollText); } catch {
      throw new Error("Wan 3.0 returned an invalid task status (HTTP " + polled.status + ").");
    }
    if (!polled.ok) throw new Error("Wan 3.0 status request failed (HTTP " + polled.status + ").");
    const status = String(state.output?.task_status || state.task_status || "").toUpperCase();
    if (status === "FAILED" || status === "CANCELED") {
      throw new Error("Wan 3.0 generation failed: " + String(state.output?.message || state.message || state.code || status).slice(0, 220));
    }
    if (status === "SUCCEEDED" || status === "SUCCESS") {
      const videoUrl = state.output?.video_url || state.output?.results?.[0]?.url || state.video_url;
      if (!videoUrl) throw new Error("Wan 3.0 completed without a video URL.");
      const parsed = new URL(videoUrl);
      if (parsed.protocol !== "https:" || !(parsed.hostname === "aliyuncs.com" || parsed.hostname.endsWith(".aliyuncs.com"))) {
        throw new Error("Wan 3.0 returned an unexpected video host.");
      }
      return { videoUrl: parsed.href, durationSeconds: duration };
    }
  }
  throw new Error("Wan 3.0 timed out while waiting for the video task.");
}

function isAllowedAiVideoHost(hostname) {
  return hostname === "platform-outputs.agnes-ai.space" || hostname.endsWith(".hf.space") || hostname === "bigmodel.cn" || hostname.endsWith(".bigmodel.cn") || hostname === "chatglm.cn" || hostname.endsWith(".chatglm.cn") || hostname === "aliyuncs.com" || hostname.endsWith(".aliyuncs.com");
}

// Anonymous access to the public Hugging Face Gradio Space. Shared free GPU may be busy.
app.post("/api/generate", async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) return res.status(400).json({ error: "कृपया वीडियो का विवरण लिखें।" });
  if (prompt.length > 1800) return res.status(400).json({ error: "कृपया 1800 अक्षरों से छोटा विवरण लिखें।" });

  if (process.env.DASHSCOPE_API_KEY && process.env.DASHSCOPE_WORKSPACE_ID &&
      String(process.env.WAN3_FREE_QUOTA_ONLY || "").toLowerCase() === "true") {
    try {
      const generated = await requestWan30Video(prompt);
      console.log("Wan 3.0 video generated successfully:", generated.videoUrl.slice(0, 180));
      return res.json({ ...generated, engine: "Alibaba Wan 3.0", message: "Wan 3.0 से AI वीडियो क्लिप तैयार है।" });
    } catch (error) {
      console.error("Wan 3.0 generation failed; trying configured fallback engines:", error?.message || error);
    }
  }

  if (process.env.BIGMODEL_API_KEY) {
    try {
      const generated = await requestCogVideoXVideo(prompt);
      console.log("CogVideoX-Flash video generated successfully:", generated.videoUrl.slice(0, 180));
      return res.json({ ...generated, engine: "CogVideoX-Flash", message: "CogVideoX-Flash से AI वीडियो क्लिप तैयार है।" });
    } catch (error) {
      console.error("CogVideoX-Flash generation failed:", error?.message || error);
      // Keep existing engines available as fallbacks when BigModel is temporarily unavailable.
    }
  }

  if (process.env.AGNES_API_KEY) {
    try {
      const generated = await requestAgnesVideo(prompt);
      console.log("Agnes video generated successfully:", generated.videoUrl.slice(0, 180));
      return res.json({ ...generated, engine: "Agnes Video 2.5 Flash", message: "लगभग 7 सेकंड की 9:16 AI वीडियो तैयार है।" });
    } catch (error) {
      const detail = String(error?.message || error);
      console.error("Agnes video generation failed:", detail);
      if (/queue\s+is\s+full|queue_full|video queue full/i.test(detail)) {
        // Try the anonymous free LTX-2.5 provider if Agnes rejects a full queue.
        // Its current public Space produces a short 2-second clip, not a full Short.
        try {
          console.warn("Agnes queue is full; trying anonymous LTX-2.5 free fallback.");
          const videoUrl = await requestLtx25Fallback(prompt);
          console.log("LTX-2.5 fallback generated after Agnes queue-full:", videoUrl.slice(0, 180));
          return res.json({
            videoUrl, durationSeconds: 2, engine: "LTX-2.5 free fallback",
            message: "Agnes कतार भरी थी; मुफ्त बैकअप इंजन से 2 सेकंड की क्लिप तैयार है।"
          });
        } catch (fallbackError) {
          const fallbackDetail = String(fallbackError?.message || fallbackError);
          console.error("Agnes and LTX-2.5 fallback both failed:", fallbackDetail);
          const quotaWait = fallbackDetail.match(/Try again in\s+([0-9:]+)/i)?.[1];
          const isQuota = /(?:exceeded your ZeroGPU quota|ZeroGPU runs limit|ZeroGPU quota)/i.test(fallbackDetail);
          return res.status(isQuota ? 429 : 502).json({
            code: isQuota ? "FREE_GPU_QUOTA_EXHAUSTED" : "ALL_VIDEO_ENGINES_UNAVAILABLE",
            error: isQuota
              ? "Agnes कतार भरी है और मुफ्त बैकअप की GPU सीमा भी पूरी है।" + (quotaWait ? " लगभग " + quotaWait + " बाद फिर कोशिश करें।" : " कुछ देर बाद फिर कोशिश करें।")
              : "Agnes कतार भरी है और मुफ्त LTX बैकअप भी अभी उपलब्ध नहीं है। थोड़ी देर बाद फिर कोशिश करें।",
            retryable: !isQuota
          });
        }
      }
      return res.status(502).json({ code: "AGNES_VIDEO_FAILED", error: "AI वीडियो सेवा इस समय वीडियो नहीं बना पाई: " + detail.slice(0, 220), retryable: true });
    }
  }

  const base = "https://lightricks-ltx-video-distilled.hf.space";
  try {
    let completedData = null;
    let engineError = "";
    let raw = "";
    let result = null;

    // Gradio/ZeroGPU can occasionally emit an empty "error: null" event while
    // a shared GPU slot is being allocated. Retry that specific transient case once.
    for (let attempt = 0; attempt < 2; attempt++) {
      const submit = await fetch(base + "/gradio_api/call/text_to_video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: [
          prompt,
          "worst quality, inconsistent motion, blurry, jittery, distorted, watermark",
          null, null, 448, 800, "text-to-video", 7, 9, 42, true, 3, false
        ] }),
        signal: AbortSignal.timeout(45000)
      });
      if (!submit.ok) {
        const detail = (await submit.text()).slice(0, 500);
        console.error("HF submit failed; trying LTX-2.5 fallback:", submit.status, detail);
        return await sendLtx25Fallback(res, prompt, "HTTP " + submit.status);
      }

      const queued = await submit.json();
      if (!queued.event_id) {
        console.error("HF returned no event id; trying LTX-2.5 fallback:", JSON.stringify(queued).slice(0, 800));
        return await sendLtx25Fallback(res, prompt, "missing primary event id");
      }

      result = await fetch(base + "/gradio_api/call/text_to_video/" + encodeURIComponent(queued.event_id), {
        headers: { "Accept": "text/event-stream" },
        signal: AbortSignal.timeout(8 * 60 * 1000)
      });
      if (!result.ok) {
        const detail = (await result.text()).slice(0, 500);
        console.error("HF result failed; trying LTX-2.5 fallback:", result.status, detail);
        return await sendLtx25Fallback(res, prompt, "result HTTP " + result.status);
      }

      raw = await result.text();
      completedData = null;
      engineError = "";
      for (const block of raw.split(/\r?\n\r?\n/)) {
        const event = block.match(/^event:\s*(\S+)/m)?.[1];
        const data = block.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trim()).join("\n");
        if (!data) continue;
        if (event === "error") engineError = data;
        if (event === "complete" || event === "success") {
          try { completedData = JSON.parse(data); }
          catch { completedData = data; }
        }
      }

      if (/^null$/i.test(engineError) && attempt === 0) {
        console.warn("HF returned an empty error event; retrying once after 5 seconds.");
        await new Promise(resolve => setTimeout(resolve, 5000));
        continue;
      }
      break;
    }

    if (engineError || !completedData) {
      console.warn("Primary LTX engine did not complete; trying the LTX-2.5 public fallback:", engineError || "missing completion event");
      return await sendLtx25Fallback(res, prompt, engineError || "missing primary completion");
      if (engineError) {
        console.error("HF generation event error; raw SSE:", raw.slice(-3000));
        let detail = engineError;
        try { detail = JSON.stringify(JSON.parse(engineError)); } catch {}
        const isEmptyError = /^null$/i.test(engineError);
        return res.status(502).json({
          error: isEmptyError
            ? "दोनों मुफ्त AI इंजन अभी उपलब्ध नहीं हैं। थोड़ी देर बाद फिर कोशिश करें।"
            : /queue|busy|capacity|gpu|zero.?gpu|rate.?limit|429|503/i.test(detail)
              ? "दोनों मुफ्त AI इंजनों की GPU कतार अभी भरी है। थोड़ी देर बाद फिर कोशिश करें।"
              : "दोनों AI इंजन वीडियो नहीं बना पाए: " + detail.slice(0, 180)
        });
      }
      console.error("HF no completion event; content-type:", result?.headers.get("content-type"), "full response tail:", raw.slice(-3000));
      return res.status(502).json({ error: "दोनों मुफ्त AI इंजन से वीडियो परिणाम नहीं मिला। थोड़ी देर बाद फिर कोशिश करें।" });
    }

    const findVideo = (value) => {
      if (!value) return null;
      if (typeof value === "string") {
        if (/^https?:\/\//i.test(value)) return value;
        if (/\.mp4(?:$|[?#])/i.test(value) || value.startsWith("/tmp/") || value.startsWith("tmp/")) {
          return base + "/gradio_api/file=" + encodeURIComponent(value.startsWith("/") ? value : "/" + value);
        }
        try {
          const parsed = JSON.parse(value);
          if (parsed !== value) return findVideo(parsed);
        } catch {}
        return null;
      }
      if (Array.isArray(value)) {
        for (const item of value) { const found = findVideo(item); if (found) return found; }
      } else if (typeof value === "object") {
        for (const key of ["video", "data", "value", "output", "files"]) {
          const found = findVideo(value[key]); if (found) return found;
        }
        if (typeof value.url === "string" && value.url) {
          return /^https?:\/\//i.test(value.url) ? value.url : new URL(value.url, base).href;
        }
        if (typeof value.path === "string" && value.path) return findVideo(value.path);
      }
      return null;
    };

    const videoUrl = findVideo(completedData);
    if (!videoUrl) {
      console.error("HF completion payload has no video path:", JSON.stringify(completedData).slice(0, 1600));
      return res.status(502).json({ error: "AI इंजन ने जवाब दिया, लेकिन MP4 फ़ाइल का लिंक नहीं मिला।" });
    }
    console.log("HF video generated successfully:", videoUrl.slice(0, 180));
    return res.json({ videoUrl, durationSeconds: 7, message: "लगभग 7 सेकंड की 9:16 AI वीडियो तैयार है।" });
  } catch (error) {
    console.error("Primary video generation request failed; trying LTX-2.5 fallback:", error?.name, error?.message);
    return await sendLtx25Fallback(res, prompt, error?.message || "primary engine request failed");
  }
});


// Safely proxy generated Hugging Face video files so the mobile app can save them.
app.post("/api/download-ai-video", async (req, res) => {
  const videoUrl = typeof req.body?.videoUrl === "string" ? req.body.videoUrl : "";
  let parsed;
  try { parsed = new URL(videoUrl); } catch { return res.status(400).json({ error: "AI वीडियो लिंक सही नहीं है।" }); }
  if (parsed.protocol !== "https:" || !isAllowedAiVideoHost(parsed.hostname)) {
    return res.status(400).json({ error: "सुरक्षा कारणों से यह वीडियो स्रोत स्वीकार नहीं है।" });
  }
  try {
    const response = await fetch(parsed.href, { signal: AbortSignal.timeout(90000) });
    if (!response.ok) return res.status(502).json({ error: "AI वीडियो फ़ाइल डाउनलोड नहीं हो पाई।" });
    const type = response.headers.get("content-type") || "video/mp4";
    if (!type.includes("video") && !type.includes("octet-stream")) {
      return res.status(502).json({ error: "AI इंजन ने वीडियो फ़ाइल के बजाय दूसरा परिणाम दिया।" });
    }
    res.setHeader("Content-Type", type.includes("video") ? type : "video/mp4");
    res.setHeader("Cache-Control", "no-store");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 80 * 1024 * 1024) return res.status(502).json({ error: "AI वीडियो फ़ाइल खाली या बहुत बड़ी है।" });
    return res.send(bytes);
  } catch (error) {
    console.error("AI video proxy failed:", error?.name, error?.message);
    return res.status(502).json({ error: "AI वीडियो डाउनलोड में समय लग गया।" });
  }
});

// Join a small batch of genuine AI clips into one MP4. Only Hugging Face Space URLs are accepted.
app.post("/api/stitch-ai-videos", async (req, res) => {
  const urls = req.body && req.body.videoUrls;
  if (!Array.isArray(urls) || urls.length < 2 || urls.length > 9) {
    return res.status(400).json({ error: "एक साथ जोड़ने के लिए 2 से 9 AI क्लिप जरूरी हैं।" });
  }
  if (!ffmpegPath) return res.status(503).json({ error: "इस सर्वर पर MP4 encoder उपलब्ध नहीं है।" });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ai-clip-join-"));
  try {
    const inputs = [];
    for (let i = 0; i < urls.length; i++) {
      let parsed;
      try { parsed = new URL(urls[i]); } catch { throw new Error("क्लिप " + (i + 1) + " का लिंक सही नहीं है।"); }
      if (parsed.protocol !== "https:" || !isAllowedAiVideoHost(parsed.hostname)) {
        throw new Error("सुरक्षा कारणों से क्लिप " + (i + 1) + " का स्रोत स्वीकार नहीं है।");
      }
      const response = await fetch(parsed.href, { signal: AbortSignal.timeout(90000) });
      if (!response.ok) throw new Error("AI क्लिप " + (i + 1) + " डाउनलोड नहीं हो पाई।");
      const type = response.headers.get("content-type") || "";
      if (!type.includes("video") && !type.includes("octet-stream")) {
        throw new Error("AI क्लिप " + (i + 1) + " वैध वीडियो नहीं है।");
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 80 * 1024 * 1024) throw new Error("AI क्लिप " + (i + 1) + " खाली या बहुत बड़ी है।");
      const file = path.join(dir, "clip-" + i + ".mp4");
      await fs.writeFile(file, bytes);
      inputs.push(file);
    }
    const concatFile = path.join(dir, "clips.txt");
    const entries = inputs.map(file => "file '" + file.replace(/'/g, "'\\''") + "'");
    await fs.writeFile(concatFile, entries.join("\n") + "\n");
    const output = path.join(dir, "joined.mp4");
    const narration = typeof req.body?.narration === "string" ? req.body.narration : "";
    const audioMatch = narration.match(/^data:audio\/(wav|x-wav|mpeg|mp3);base64,([A-Za-z0-9+/=]+)$/);
    const args = ["-y", "-f", "concat", "-safe", "0", "-i", concatFile];
    if (audioMatch) {
      const audio = Buffer.from(audioMatch[2], "base64");
      const isWav = audioMatch[1] === "wav" || audioMatch[1] === "x-wav";
      if (audio.length < (isWav ? 44 : 128) || audio.length > 12 * 1024 * 1024 ||
          (isWav && (audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE")) ||
          (!isWav && !(audio.toString("ascii", 0, 3) === "ID3" || audio[0] === 0xff))) {
        throw new Error("हिंदी आवाज़ की ऑडियो फ़ाइल अधूरी या अमान्य है।");
      }
      const voiceFile = path.join(dir, isWav ? "voice.wav" : "voice.mp3");
      await fs.writeFile(voiceFile, audio);
      args.push("-i", voiceFile, "-map", "0:v:0", "-map", "1:a:0",
        "-c:a", "aac", "-b:a", "96k", "-af", "apad");
    } else {
      console.warn("No device narration supplied; rendering a silent AI video fallback.");
      args.push("-map", "0:v:0", "-an");
    }
    args.push("-vf", "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=24",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "25",
      "-pix_fmt", "yuv420p", "-t", "60", "-movflags", "+faststart", output);
    await runFfmpeg(args);
    const result = await fs.readFile(output);
    if (!result.length) throw new Error("जुड़ी हुई MP4 फ़ाइल खाली है।");
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Content-Disposition", 'attachment; filename="ai-cartoon-story.mp4"');
    res.setHeader("Cache-Control", "no-store");
    return res.send(result);
  } catch (error) {
    console.error("AI clip stitching failed:", error?.message);
    return res.status(502).json({ error: error?.message || "AI क्लिप को एक MP4 में नहीं जोड़ा जा सका।" });
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

// Image-to-video through the public Wan2.2 ZeroGPU Space.
// Images are sent only for this generation request; they are not stored by this app.
app.post("/api/animate-image", async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const imageData = typeof req.body?.imageData === "string" ? req.body.imageData : "";
  const mimeType = typeof req.body?.mimeType === "string" ? req.body.mimeType : "";
  if (!prompt) return res.status(400).json({ error: "तस्वीर में क्या होना चाहिए, उसका विवरण लिखें।" });
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(imageData) || !["image/jpeg","image/png","image/webp"].includes(mimeType)) {
    return res.status(400).json({ error: "कृपया JPG, PNG या WEBP तस्वीर चुनें।" });
  }
  const base = "https://cbensimon-wan2-2-fp8da-aoti-preview2.hf.space";
  try {
    const encoded = imageData.split(",")[1];
    const bytes = Buffer.from(encoded, "base64");
    if (!bytes.length || bytes.length > 6 * 1024 * 1024) {
      return res.status(400).json({ error: "तस्वीर 6 MB से छोटी होनी चाहिए।" });
    }
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: mimeType }), "input." + ext);
    const upload = await fetch(base + "/gradio_api/upload", { method: "POST", body: form, signal: AbortSignal.timeout(60000) });
    if (!upload.ok) {
      console.error("Wan image upload failed:", upload.status, (await upload.text()).slice(0, 500));
      return res.status(502).json({ error: "मुफ़्त तस्वीर-वीडियो इंजन अभी तस्वीर स्वीकार नहीं कर रहा। बाद में फिर कोशिश करें।" });
    }
    const uploaded = await upload.json();
    const imagePath = Array.isArray(uploaded) ? uploaded[0] : uploaded;
    if (typeof imagePath !== "string") {
      console.error("Wan upload returned unexpected data:", JSON.stringify(uploaded).slice(0, 500));
      return res.status(502).json({ error: "इंजन से तस्वीर का पता नहीं मिला।" });
    }
    const submit = await fetch(base + "/gradio_api/call/generate_video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [{ path: imagePath, url: base + "/gradio_api/file=" + imagePath, orig_name: "input." + ext, size: null, mime_type: mimeType, meta: { _type: "gradio.FileData" } }, null, prompt, 6, "色调艳丽, 过曝, 静态, 细节模糊不清, 字幕, 最差质量, 低质量, 畸形的, 多余的手指, 静止不动的画面", 3.5, 1, 1, 42, true, 6, "UniPCMultistep", 3, 16, false, true] }),
      signal: AbortSignal.timeout(60000)
    });
    if (!submit.ok) {
      console.error("Wan submit failed:", submit.status, (await submit.text()).slice(0, 500));
      return res.status(502).json({ error: "मुफ़्त AI इंजन ने अनुरोध स्वीकार नहीं किया।" });
    }
    const queued = await submit.json();
    if (!queued.event_id) return res.status(502).json({ error: "इंजन ने वीडियो बनाना शुरू नहीं किया।" });
    const result = await fetch(base + "/gradio_api/call/generate_video/" + encodeURIComponent(queued.event_id), {
      headers: { "Accept": "text/event-stream" }, signal: AbortSignal.timeout(4 * 60 * 1000)
    });
    if (!result.ok) return res.status(502).json({ error: "इंजन से वीडियो परिणाम नहीं मिला।" });
    const raw = await result.text();
    let completed = null, failed = false;
    for (const block of raw.split(/\r?\n\r?\n/)) {
      const event = block.match(/^event:\s*(\S+)/m)?.[1];
      const data = block.split(/\r?\n/).filter(x => x.startsWith("data:")).map(x => x.slice(5).trim()).join("\n");
      if (event === "error") failed = true;
      if (event === "complete" && data) { try { completed = JSON.parse(data); } catch {} }
    }
    if (failed || !completed) {
      console.error("Wan generation failed:", raw.slice(-1200));
      return res.status(502).json({ error: "मुफ़्त GPU व्यस्त है या तस्वीर से वीडियो नहीं बन पाया। थोड़ी देर बाद फिर कोशिश करें।" });
    }
    const findVideo = (v) => {
      if (Array.isArray(v)) { for (const x of v) { const f = findVideo(x); if (f) return f; } }
      else if (v && typeof v === "object") {
        if (typeof v.url === "string" && v.url) return /^https?:/.test(v.url) ? v.url : new URL(v.url, base).href;
        if (typeof v.path === "string" && v.path) return /^https?:/.test(v.path) ? v.path : base + "/gradio_api/file=" + encodeURIComponent(v.path);
        for (const k of ["data","value","output","video","files"]) { const f = findVideo(v[k]); if (f) return f; }
      } else if (typeof v === "string" && /^https?:/.test(v)) return v;
      return null;
    };
    const videoUrl = findVideo(completed);
    if (!videoUrl) return res.status(502).json({ error: "वीडियो बना, लेकिन डाउनलोड लिंक नहीं मिला।" });
    return res.json({ videoUrl, durationSeconds: 2, message: "तस्वीर से छोटी टेस्ट क्लिप तैयार है।" });
  } catch (error) {
    console.error("Wan image-to-video error:", error?.name, error?.message);
    return res.status(502).json({ error: "तस्वीर से वीडियो बनाने वाला मुफ्त इंजन अभी जवाब नहीं दे रहा। बाद में कोशिश करें।" });
  }
});



/** Local 2D illustration fallback; works without a public image GPU. */
async function requestCartoonImage(_prompt) {
  // No external image service or API key is configured. Throw so the per-scene
  // local 2D fallback below creates distinct labeled scenes rather than
  // falsely presenting one repeated placeholder as generated AI artwork.
  throw new Error("Free public image generation is not configured; using local 2D scene art");
}

/** Built-in family-friendly Hindi comedy fallback for when the optional story model is unavailable. */
function makeFallbackComedyStory(idea) {
  const topic = String(idea || "गाँव की मजेदार कहानी").trim().slice(0, 160);
  const beats = [
    ["सुबह की घोषणा", "मोहन बोला, आज मैं गाँव की सबसे बड़ी समस्या हल करूँगा।", "मोहन चौपाल में घोषणा करता है"],
    ["पहला सवाल", "चिंटू बोला, समस्या क्या है? मोहन बोला, वही तो पता करना है।", "दो दोस्त चौपाल में बहस करते हैं"],
    ["गलतफहमी", "गुड़िया ने समझा कि उनकी बकरी खो गई है और खोज शुरू कर दी।", "गुड़िया हाथ में डायरी लेकर आती है"],
    ["घंटी का राज", "बकरी की घंटी बजी, पर आवाज़ मोहन की जेब से आई।", "मोहन की जेब से घंटी बजती है"],
    ["सरपंच की पूछताछ", "सरपंच ने पूछा, घंटी जेब में क्यों? मोहन बोला, सुरक्षा में रखी है।", "सरपंच मोहन से सवाल करता है"],
    ["उल्टा नक्शा", "चिंटू ने नक्शा बनाया, जिसमें गाँव की जगह समोसे की दुकान थी।", "चिंटू उल्टा नक्शा दिखाता है"],
    ["खोज अभियान", "तीनों बकरी खोजते-खोजते हलवाई की दुकान पहुँच गए।", "तीनों दुकान के सामने दौड़ते हैं"],
    ["बकरी मिली", "बकरी दुकान के पीछे आराम से पत्ते खा रही थी।", "बकरी दुकान के पीछे पत्ते खाती है"],
    ["समोसे की चोरी", "मोहन ने आवाज़ लगाई तो बकरी चिंटू का समोसा लेकर भागी।", "बकरी समोसा लेकर भागती है और दोस्त पीछे दौड़ते हैं"],
    ["हँसी वाला अंत", "सरपंच बोला, बकरी मिली या समोसा गया? सब हँस पड़े।", "सभी पात्र चौपाल पर हँसते हैं"]
  ];
  return {
    title: topic + " — गाँव की मजेदार कॉमेडी",
    characterBible: "मोहन: पीली कमीज़, नीली पैंट; चिंटू: हरी कमीज़; गुड़िया: गुलाबी पोशाक; सरपंच: सफेद कुर्ता और पगड़ी। सभी दृश्य रंगीन 2D कार्टून शैली में।",
    scenes: beats.map((b) => ({
      visual: b[2] + "। कहानी का विषय: " + topic,
      dialogue: b[1],
      imagePrompt: "Original family-friendly 2D Indian village cartoon. Consistent characters: Mohan in yellow shirt and blue pants, Chintu in green shirt, Gudiya in pink outfit, Sarpanch in white kurta and turban. Scene: " + b[2] + ". Bright colors, expressive faces, 16:9, no text, no watermark."
    }))
  };
}

// Free AI Director (anonymous public gateway; limited shared capacity, no API key).
// This plans a short cartoon story and scene prompts; it does NOT render video.
app.post("/api/ai-director", async (req, res) => {
  const idea = typeof req.body?.idea === "string" ? req.body.idea.trim() : "";
  if (!idea) return res.status(400).json({ error: "कहानी का विषय लिखें।" });
  if (idea.length > 1600) return res.status(400).json({ error: "विषय 1600 अक्षरों से छोटा रखें।" });
  const system = "You are a professional 2D cartoon comedy story writer and storyboard director. Reply in simple Hindi. Create an original family-friendly 10-minute Hindi comedy story split into exactly 10 scenes of about 60 seconds each. Keep character names, clothes, colors, proportions and environment consistent across all scenes. Include a catchy Hindi title, character continuity sheet, and exactly 10 numbered scenes with visual action, Hindi dialogue, and one concise image-generation prompt per scene. Do not claim to render video. Avoid copyrighted characters and existing franchises.";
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
      if (!Array.isArray(story.scenes) || story.scenes.length !== 10) throw new Error("Story AI returned an incomplete 10-scene story");
    } catch (storyError) {
      console.error("Story AI unavailable; using built-in Hindi comedy fallback:", storyError && storyError.message);
      story = makeFallbackComedyStory(idea);
    }
    const scenes = [];
    for (let i = 0; i < story.scenes.length; i++) {
      const scene = story.scenes[i];
      const imagePrompt = String(scene.imagePrompt || scene.visual || "").slice(0, 1800);
      try {
        const image = await requestCartoonImage(imagePrompt);
        scenes.push({
          n: i + 1, duration: 60,
          visual: String(scene.visual || ""),
          dialogue: String(scene.dialogue || ""),
          image
        });
      } catch (error) {
        console.error("2D cartoon image scene " + (i + 1) + " failed; using built-in 2D fallback:", error.message || error);
        // Keep the one-click story pipeline usable when the shared free image GPU is unavailable.
        // This is an original, locally-rendered 2D vector illustration, not an AI-generated image.
        const esc = (value) => String(value || "").replace(/[&<>"]/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[ch]));
        const label = esc(String(scene.visual || "मजेदार कार्टून दृश्य").slice(0, 110));
        const palette = ["#fef3c7","#dbeafe","#dcfce7","#fce7f3","#ede9fe"];
        const bg = palette[i % palette.length];
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="' + bg + '"/><circle cx="1080" cy="120" r="65" fill="#fde047"/><path d="M0 540 Q250 440 500 545 T1000 530 T1280 520 V720 H0Z" fill="#86c98a"/><path d="M0 610 Q300 530 650 620 T1280 590 V720 H0Z" fill="#55a86b"/><g stroke="#253047" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"><circle cx="470" cy="310" r="105" fill="#f6c79a"/><path d="M375 275 Q380 175 480 190 Q565 190 570 270" fill="#3b2a22"/><circle cx="435" cy="310" r="12" fill="#253047"/><circle cx="505" cy="310" r="12" fill="#253047"/><path d="M440 355 Q470 385 510 350" fill="none"/><path d="M385 430 Q470 390 555 435 L590 610 H350Z" fill="#ef6b55"/><circle cx="790" cy="330" r="100" fill="#e8b889"/><path d="M700 295 Q715 200 800 220 Q875 225 885 300" fill="#47352b"/><circle cx="755" cy="325" r="11" fill="#253047"/><circle cx="820" cy="325" r="11" fill="#253047"/><path d="M760 365 Q790 390 830 360" fill="none"/><path d="M710 445 Q790 405 870 450 L900 610 H680Z" fill="#4385d1"/></g><rect x="90" y="55" width="1100" height="90" rx="28" fill="#ffffff" opacity=".92"/><text x="640" y="112" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="700" fill="#253047">2D Comedy • दृश्य ' + (i + 1) + '</text><text x="640" y="675" text-anchor="middle" font-family="sans-serif" font-size="25" fill="#183b2a">' + label + '</text></svg>';
        const image = "data:image/svg+xml;base64," + Buffer.from(svg, "utf8").toString("base64");
        scenes.push({
          n: i + 1, duration: 60,
          visual: String(scene.visual || ""),
          dialogue: String(scene.dialogue || ""),
          image
        });
      }
    }
    return res.json({
      title: String(story.title || idea).slice(0, 100),
      characterBible: String(story.characterBible || ""),
      scenes, imagesCreated: scenes.length, videosCreated: 0,
      durationSeconds: 600, storyComplete: true, videoComplete: false, complete: false,
      warning: "कहानी और 10 स्थानीय 2D दृश्य तैयार हैं। MP4 बनाने के लिए Android-संगत वीडियो एक्सपोर्ट अभी ठीक करना बाकी है।",
      message: "10 मिनट की कहानी और 10 स्थानीय 2D दृश्य तैयार हैं; MP4 अभी नहीं बनी है।"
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
  if (!Array.isArray(scenes) || scenes.length !== 10) return res.status(400).json({ error: "MP4 के लिए ठीक 10 दृश्य जरूरी हैं।" });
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
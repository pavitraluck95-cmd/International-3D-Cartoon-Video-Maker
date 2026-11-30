import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const VIDEO_DB_NAME = "international-2d-video-library";
const API_BASE = "https://international-3d-cartoon-video-maker.onrender.com";

function openVideoLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(VIDEO_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("videos")) {
        request.result.createObjectStore("videos", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("सेव बॉक्स नहीं खुला।"));
  });
}

async function saveVideoToLibrary(blob, name, duration) {
  const db = await openVideoLibrary();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("videos", "readwrite");
    tx.objectStore("videos").put({
      id: Date.now().toString(),
      name,
      blob,
      duration,
      savedAt: new Date().toISOString()
    });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function readVideoLibrary() {
  const db = await openVideoLibrary();
  const items = await new Promise((resolve, reject) => {
    const tx = db.transaction("videos", "readonly");
    const request = tx.objectStore("videos").getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return items.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

async function removeVideoFromLibrary(id) {
  const db = await openVideoLibrary();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("videos", "readwrite");
    tx.objectStore("videos").delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function saveMp4ToAndroidGallery(blob, filename) {
  const bridge = window.AndroidSaveVideo;
  if (!bridge || typeof bridge.beginSave !== "function" ||
      typeof bridge.appendChunk !== "function" ||
      typeof bridge.finishSave !== "function") {
    return false;
  }
  if (!bridge.beginSave(filename)) {
    throw new Error("फोन की Gallery में MP4 सेव करना शुरू नहीं हो पाया।");
  }
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunkSize = 48 * 1024;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const end = Math.min(bytes.length, offset + chunkSize);
      let binary = "";
      for (let p = offset; p < end; p += 8192) {
        binary += String.fromCharCode(...bytes.subarray(p, Math.min(end, p + 8192)));
      }
      if (!bridge.appendChunk(btoa(binary))) {
        throw new Error("MP4 का एक हिस्सा Gallery में सेव नहीं हो पाया।");
      }
    }
    if (!bridge.finishSave()) {
      throw new Error("MP4 फाइल Gallery में पूरी तरह सेव नहीं हुई।");
    }
    return true;
  } catch (error) {
    try { if (bridge.cancelSave) bridge.cancelSave(); } catch (_) {}
    throw error;
  }
}

let nativeTtsChunks = {};
window.onNativeTtsChunk = (id, chunk, last) => {
  const entry = nativeTtsChunks[id];
  if (!entry) return;
  entry.parts.push(chunk);
  if (last) {
    delete nativeTtsChunks[id];
    clearTimeout(entry.timer);
    entry.resolve("data:audio/wav;base64," + entry.parts.join(""));
  }
};
window.onNativeTtsError = (id, message) => {
  const entry = nativeTtsChunks[id];
  if (!entry) return;
  delete nativeTtsChunks[id];
  clearTimeout(entry.timer);
  entry.reject(new Error(message));
};

function openVoiceSettings() {
  const bridge = window.AndroidTTS || window.parent?.AndroidTTS;
  if (bridge && typeof bridge.installHindiData === "function") {
    bridge.installHindiData();
  } else if (bridge && typeof bridge.openTtsSettings === "function") {
    bridge.openTtsSettings();
  } else {
    window.alert("फोन की हिंदी आवाज़ सुविधा APK में उपलब्ध नहीं है। कृपया नवीनतम APK इस्तेमाल करें।");
  }
}

async function makeHindiNarration(story) {
  const script = (story.scenes || []).map(scene => scene.dialogue).filter(Boolean).join("। ");
  if (!script.trim()) throw new Error("कहानी में बोलने के लिए डायलॉग नहीं मिले।");
  const text = script.slice(0, 5000);
  const bridge = window.AndroidTTS || window.parent?.AndroidTTS;

  // On Android, always use the phone's built-in TTS. Never fall through to
  // the unauthenticated third-party endpoint that returned HTTP 401.
  if (!bridge || typeof bridge.isReady !== "function" || typeof bridge.synthesize !== "function") {
    throw new Error("इस APK में फोन की हिंदी आवाज़ सुविधा नहीं मिली। नवीनतम APK इंस्टॉल करना होगा।");
  }
  if (!bridge.isReady()) {
    if (typeof bridge.installHindiData === "function") bridge.installHindiData();
    else if (typeof bridge.openTtsSettings === "function") bridge.openTtsSettings();
    throw new Error("फोन में हिंदी Text-to-Speech आवाज़ इंस्टॉल/चालू करें। आवाज़ इंस्टॉल होने के बाद वीडियो फिर बनाएं।");
  }

  const id = "hindi-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      delete nativeTtsChunks[id];
      reject(new Error("फोन की हिंदी आवाज़ ने समय पर जवाब नहीं दिया।"));
    }, 90000);
    nativeTtsChunks[id] = { parts: [], timer, resolve, reject };
    try {
      if (!bridge.synthesize(text, id)) {
        delete nativeTtsChunks[id];
        clearTimeout(timer);
        reject(new Error("फोन में हिंदी आवाज़ तैयार नहीं हो पाई। हिंदी TTS आवाज़ इंस्टॉल करें।"));
      }
    } catch (error) {
      delete nativeTtsChunks[id];
      clearTimeout(timer);
      reject(error);
    }
  });
}

function downloadSavedVideo(item) {
  const url = URL.createObjectURL(item.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = item.name || "cartoon-video.mp4";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function App() {
  const params = new URLSearchParams(window.location.search);
  const isOneClick = params.get("auto") === "1";
  const [idea, setIdea] = useState(() => params.get("idea") || "");
  const [autoStarted, setAutoStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("एक क्लिक: 3D किरदार + हिंदी आवाज़ → MP4 → ऐप की Library।");
  const [storyInfo, setStoryInfo] = useState(null);
  const [savedVideos, setSavedVideos] = useState([]);
  const [show3d, setShow3d] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const [voiceId, setVoiceId] = useState("hm_omega");
  const [audioBusy, setAudioBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");

  useEffect(() => {
    const receive3d = async (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "international-3d-error") {
        setBusy(false);
        setStatus("वीडियो नहीं बन पाई: " + (event.data.message || "अज्ञात समस्या"));
        return;
      }
      if (event.data?.type !== "international-3d-mp4" || !(event.data.blob instanceof Blob)) return;
      try {
        setStatus("3D MP4 ऐप की Library में सेव हो रही है…");
        const filename = "international-3d-cartoon-" + Date.now() + ".mp4";
        await saveVideoToLibrary(event.data.blob, filename, 30);
        await refreshSavedVideos();
        setStatus("🎉 3D हिंदी MP4 ऐप की Library में सेव हो गई है। Gallery में भेजने के लिए अपना बटन दबाएँ।");
        setShow3d(false);
      } catch (error) {
        setStatus("3D वीडियो Library में सेव नहीं हुई: " + error.message);
      } finally {
        setBusy(false);
      }
    };
    window.addEventListener("message", receive3d);
    return () => window.removeEventListener("message", receive3d);
  }, []);

  useEffect(() => {
    readVideoLibrary().then(setSavedVideos).catch(error => {
      setStatus("सेव बॉक्स नहीं खुला: " + error.message);
    });
  }, []);

  async function refreshSavedVideos() {
    setSavedVideos(await readVideoLibrary());
  }

  async function importClipNovaVideo(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!(file.type === "video/mp4" || /\.mp4$/i.test(file.name))) {
      setStatus("कृपया ClipNova से डाउनलोड की गई MP4 वीडियो चुनें।");
      return;
    }
    if (!file.size || file.size > 250 * 1024 * 1024) {
      setStatus("वीडियो खाली है या 250 MB से बड़ी है।");
      return;
    }
    try {
      setStatus("ClipNova की MP4 ऐप की Library में सेव हो रही है…");
      const safeName = ("ClipNova-" + file.name).slice(0, 120);
      await saveVideoToLibrary(file, safeName, 0);
      await refreshSavedVideos();
      setStatus("🎉 ClipNova की MP4 ऐप की Library में सेव हो गई। Gallery में भेजने के लिए अपना बटन दबाएँ।");
    } catch (error) {
      setStatus("ClipNova MP4 Library में सेव नहीं हुई: " + (error.message || "त्रुटि"));
    }
  }


  async function generateAiVoice() {
    if (audioBusy) return;
    if (!voiceText.trim()) {
      setStatus("पहले AI आवाज़ के लिए हिंदी संवाद लिखें।");
      return;
    }
    setAudioBusy(true);
    setStatus("Kokoro AI हिंदी आवाज़ तैयार कर रहा है…");
    try {
      const response = await fetch(API_BASE + "/api/ai-audio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: voiceText.trim(), voice: voiceId, speed: 1, lang: "hi" })
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error || "AI आवाज़ नहीं बन पाई।");
      }
      const blob = await response.blob();
      if (!blob.size || !blob.type.includes("audio")) throw new Error("AI सेवा से वैध ऑडियो नहीं मिला।");
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      const url = URL.createObjectURL(blob);
      setAudioUrl(url);
      setStatus("🎙️ AI हिंदी आवाज़ तैयार है। सुनें या MP3 डाउनलोड करें।");
    } catch (error) {
      setStatus("AI आवाज़ नहीं बन पाई: " + (error.message || "सेवा अस्थायी रूप से व्यस्त है।"));
    } finally {
      setAudioBusy(false);
    }
  }

  async function sendToGallery(item) {
    try {
      const saved = await saveMp4ToAndroidGallery(item.blob, item.name || "cartoon-video.mp4");
      if (saved) {
        setStatus("आपके कहने पर MP4 फोन की Gallery में भेज दी गई है।");
      } else {
        downloadSavedVideo(item);
        setStatus("इस APK में Gallery का सीधा विकल्प उपलब्ध नहीं है। आपकी अनुमति से MP4 डाउनलोड शुरू किया है; डाउनलोड की गई फाइल को Gallery में रखें।");
      }
    } catch (error) {
      setStatus(error.message || "Gallery में MP4 सेव नहीं हो पाई।");
    }
  }

  async function createWholeCartoon() {
    if (busy) return;
    setBusy(true);
    setShow3d(false);
    setStatus("मुफ़्त AI इंजन से असली 3D वीडियो क्लिप बन रही है… GPU की कतार में समय लग सकता है।");
    try {
      // Generate up to nine sequential AI scenes and join them into one 30–60-second MP4 when the free engine supplies enough footage.
      const safeIdea = (idea || "").trim().slice(0, 700) || "बागड़बिल्ला और मूषक की मजेदार Wrestling प्रतियोगिता: दोनों अखाड़े में दाँव-पेंच आजमाते हैं, मूषक अपनी चतुराई से जीतता है।";
      const characterLock = "Cinematic 3D animated family comedy, vertical portrait 9:16. The two main original characters in EVERY scene and EVERY video are Bagadbillaa, a large expressive grey cat with white muzzle, chest and paws, and Mooshak, a tiny clever brown mouse with tan muzzle and belly, large round ears and a long thin tail. Keep their names, identities, colors, facial features, body proportions and relative scale exactly consistent in every clip. Both Bagadbillaa (cat) and Mooshak (mouse) must be clearly visible together in every scene, acting out the story with expressive faces, playful hero-style reactions and family-friendly slapstick comedy. Hindi dialogue will be added as a separate voiceover during editing; do not generate text, subtitles or logos. Detailed high-quality 3D animated models, natural motion, cinematic lighting. No humans, no Tom and Jerry names, no 2D or slideshow.";
      const beats = [
        "SCENE 1 — OPENING: Show Bagadbillaa the cat and Mooshak the mouse together. Establish the setting and begin this story situation: " + safeIdea + ". Start their funny argument or challenge.",
        "SCENE 2 — CHALLENGE: Continue the same story with identical character designs. Both characters react with expressive comic gestures: " + safeIdea + ".",
        "SCENE 3 — FIRST TRICK: Show the mouse trying a clever harmless trick while the cat reacts dramatically: " + safeIdea + ".",
        "SCENE 4 — CHASE: Continue naturally with both characters clearly visible, playful movement and cinematic camera work: " + safeIdea + ".",
        "SCENE 5 — SURPRISE: Reveal a funny unexpected twist. Keep both character designs and scale consistent: " + safeIdea + ".",
        "SCENE 6 — COUNTER MOVE: The cat attempts a clever counter-move; the mouse responds with a funny expression: " + safeIdea + ".",
        "SCENE 7 — CLIMAX BUILD: Build toward the story's biggest harmless comic moment, both characters acting together: " + safeIdea + ".",
        "SCENE 8 — CLIMAX: Show the main funny action with energetic but smooth 3D animation and clear character reactions: " + safeIdea + ".",
        "SCENE 9 — ENDING: Finish with a clear funny punchline, hero-style final reaction and both characters together: " + safeIdea + "."
      ];
      const dialogueStory = {
        scenes: [
          { dialogue: "बागड़बिल्ला: मूषक, आज हमारी कहानी है " + safeIdea + "। चलो, मैं हीरो बनकर दिखाता हूँ!" },
          { dialogue: "मूषक: रुक जाओ बागड़बिल्ले! पहले सोचो, फिर कोई चाल चलना।" },
          { dialogue: "बागड़बिल्ला: अरे, मेरी ज़बरदस्त योजना तैयार है! अब देखना कमाल।" },
          { dialogue: "मूषक: हा हा! तुम्हारी योजना तो उलटी पड़ गई। अब मेरी बारी!" },
          { dialogue: "बागड़बिल्ला: ये क्या! तुमने मेरी चाल कैसे पकड़ ली?" },
          { dialogue: "मूषक: ताकत से नहीं, अक्ल से खेल जीता जाता है दोस्त!" },
          { dialogue: "बागड़बिल्ला: अब आखिरी दाँव देखो, मैं हार नहीं मानूँगा!" },
          { dialogue: "मूषक: अरे वाह! तुम्हारा दाँव तो खुद तुम पर ही पड़ गया!" },
          { dialogue: "बागड़बिल्ला: मान गया मूषक, आज तुम जीते। अगली कहानी में फिर मुकाबला होगा!" }
        ]
      };
      let narration = "";
      try {
        setStatus("फोन की हिंदी आवाज़ तैयार हो रही है…");
        narration = await makeHindiNarration(dialogueStory);
        if (typeof narration !== "string" || !narration.startsWith("data:audio/")) narration = "";
      } catch (voiceError) {
        throw new Error("30 सेकंड की हिंदी आवाज़ तैयार नहीं हुई, इसलिए अधूरी/बिना आवाज़ वाली वीडियो सेव नहीं की जाएगी: " + (voiceError?.message || "हिंदी TTS उपलब्ध नहीं है।"));
      }
      if (!narration || !narration.startsWith("data:audio/")) {
        throw new Error("हिंदी आवाज़ नहीं मिली। बिना आवाज़ वाली वीडियो को तैयार नहीं बताया जाएगा।");
      }
      const videoUrls = [];
      let totalGeneratedSeconds = 0;
      for (let i = 0; i < beats.length; i++) {
        setStatus("AI कहानी का दृश्य " + (i + 1) + "/9 बन रहा है… हर दृश्य लगभग 7 सेकंड का होगा।");
        let generated = null;
        let data = {};
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            generated = await fetch(API_BASE + "/api/generate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt: ("Vertical 9:16 cinematic 3D family cartoon. Same characters: Bagadbillaa, a large grey cat with white muzzle, chest and thick moustache; Mooshak, a tiny brown mouse with tan muzzle and orange hero outfit. Both visible together, consistent design and proportions. Smooth expressive motion, cinematic lighting. " + beats[i]).slice(0, 512) }),
              signal: AbortSignal.timeout(10 * 60 * 1000)
            });
            data = await generated.json().catch(() => ({}));
            if (generated.ok && data.videoUrl) break;
            const message = String(data.error || "");
            const queueFull = data.code === "AGNES_QUEUE_FULL" || /queue\s+is\s+full|queue_full|video queue full/i.test(message);
            const quotaOrCapacity = queueFull || /quota|exceeded|zero.?gpu|runs limit|limit.*gpu|credits/i.test(message);
            const temporary = [502, 503, 504, 408].includes(generated.status);
            if (attempt === 0 && temporary && !quotaOrCapacity) {
              setStatus("दृश्य " + (i + 1) + " में अस्थायी सर्वर रुकावट आई है। एक बार फिर कोशिश कर रहे हैं…");
              await new Promise(resolve => setTimeout(resolve, 2500));
              continue;
            }
            throw new Error(message || ("HTTP " + generated.status));
          } catch (requestError) {
            if (attempt === 0 && requestError.name === "AbortError") {
              setStatus("दृश्य " + (i + 1) + " का जवाब देर से आ रहा है। एक बार फिर कोशिश कर रहे हैं…");
              await new Promise(resolve => setTimeout(resolve, 2500));
              continue;
            }
            if (attempt === 0 && (requestError instanceof TypeError || requestError.name === "TimeoutError")) {
              setStatus("नेटवर्क/सर्वर की अस्थायी रुकावट। दृश्य " + (i + 1) + " फिर से कोशिश हो रही है…");
              await new Promise(resolve => setTimeout(resolve, 2500));
              continue;
            }
            throw requestError;
          }
        }
        if (!generated || !generated.ok || !data.videoUrl) {
          throw new Error("दृश्य " + (i + 1) + ": " + (data.error || "AI इंजन वीडियो नहीं बना पाया।"));
        }
        videoUrls.push(data.videoUrl);
        totalGeneratedSeconds += Number(data.durationSeconds || 0);
      }
      if (videoUrls.length === 0 || totalGeneratedSeconds < 30) {
        throw new Error("मुफ़्त AI इंजन ने केवल " + totalGeneratedSeconds + " सेकंड के दृश्य बनाए। पूरे 30 सेकंड के लिए पर्याप्त AI फुटेज नहीं मिला; अधूरी वीडियो सेव नहीं की गई।");
      }
      setStatus("AI दृश्य (कुल " + totalGeneratedSeconds + " सेकंड) बन गए। अब 9:16 Shorts MP4 और हिंदी आवाज़ जोड़ी जा रही है…");
      const joined = await fetch(API_BASE + "/api/stitch-ai-videos", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoUrls, narration })
      });
      if (!joined.ok) {
        const detail = await joined.json().catch(() => ({}));
        throw new Error(detail.error || "AI दृश्यों को एक MP4 में नहीं जोड़ा जा सका।");
      }
      const blob = await joined.blob();
      if (blob.size < 20000 || !blob.type.includes("video")) throw new Error("जुड़ी हुई AI वीडियो वैध MP4 नहीं है।");
      const filename = "international-ai-3d-story-" + Date.now() + ".mp4";
      await saveVideoToLibrary(blob, filename, 30);
      await refreshSavedVideos();
      setStatus("🎉 AI क्लिप जोड़कर बनी 30–60 सेकंड की 9:16 Shorts MP4 हिंदी आवाज़ सहित ऐप की Library में सेव हो गई है।");
    } catch (error) {
      setStatus("AI वीडियो अभी नहीं बन पाई: " + (error?.message || "मुफ्त AI सेवा अस्थायी रूप से उपलब्ध नहीं है।") + " कोई नकली या साधारण बैकअप वीडियो सेव नहीं की गई।");
      setShow3d(false);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (autoStarted || !isOneClick) return;
    setAutoStarted(true);
    createWholeCartoon();
  }, [autoStarted]);

  return <div className="editor-app">
    {isOneClick ? <section style={{ padding: "32px 20px", textAlign: "center", maxWidth: 560, margin: "8vh auto" }}>
      <div style={{ fontSize: 48 }}>🎬</div>
      <h2>आपकी 3D वीडियो तैयार हो रही है</h2>
      <p style={{ color: "#ffe1a0", lineHeight: 1.7 }}>{busy ? "कृपया ऐप खुला रखें। " + status : status}</p>
      
      
      {!busy && <button onClick={createWholeCartoon} style={{ padding: "14px 22px", borderRadius: 12, fontWeight: 800 }}>🔄 दोबारा वीडियो बनाएं</button>}
      <p style={{ color: "#aebbd0", fontSize: 13 }}>वीडियो पहले ऐप की Library में सेव होगी। Gallery में केवल आपके बटन दबाने पर जाएगी।</p>
    </section> : <>
      <header className="editor-header">
        <a href="/" className="back-link">← मुख्य ऐप</a>
        <div><strong>🎭 AI कार्टून वीडियो मेकर</strong><small>एक आदेश → AI कहानी + वीडियो + हिंदी आवाज़ → MP4</small></div>
        <a href="https://www.reelshort.com/" target="_blank" rel="noopener noreferrer" className="back-link" aria-label="ReelShort आधिकारिक वेबसाइट खोलें">📺 ReelShort देखें ↗</a>
      </header>
      <section className="director-bar" id="ai-video-studio">
        <div className="director-actions">
          
          
          <button onClick={createWholeCartoon} disabled={busy}>{busy ? "AI काम कर रहा है…" : "🎬 मेरी आज की 3D वीडियो तैयार करो"}</button>
          <a href="https://clipnova.in/ai-cartoon-video-maker" target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", marginTop: 10, padding: "12px 18px", borderRadius: 12, fontWeight: 800, color: "#fff", background: "#7c3aed", textDecoration: "none" }}>🎭 ClipNova में AI कार्टून बनाएँ ↗</a>
          <input id="clipnova-mp4-import" type="file" accept="video/mp4,.mp4" onChange={importClipNovaVideo} style={{ display: "none" }} />
          <button type="button" onClick={() => document.getElementById("clipnova-mp4-import")?.click()} style={{ marginTop: 8 }}>📥 ClipNova की MP4 ऐप की Library में लाएँ</button>
          <p className="editor-note">ClipNova में वीडियो बनाकर MP4 डाउनलोड करें, फिर यहाँ आयात करें। यह आयात सुविधा है—सीधा ClipNova API कनेक्शन नहीं।</p>
          <a href="https://reccloud.com/" target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", marginTop: 10, padding: "12px 18px", borderRadius: 12, fontWeight: 800, color: "#fff", background: "#2563eb", textDecoration: "none" }}>🌐 RecCloud AI वीडियो विकल्प ↗</a>
          <p className="editor-note" style={{ marginTop: 8 }}>RecCloud बाहरी सेवा है। वहाँ वीडियो बनाना आपके RecCloud खाते/उपलब्ध क्रेडिट पर निर्भर है; यह ऐप की Library में अपने-आप MP4 नहीं भेजेगा।</p>
        </div>
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", color: "#cbd5e1" }}>विषय बदलना चाहें? (वैकल्पिक)</summary>
          <label htmlFor="story">वीडियो का विषय लिखें</label>
          <textarea id="story" value={idea} onChange={event => setIdea(event.target.value)} placeholder="खाली छोड़ें तो ऐप खुद नई हिंदी कॉमेडी कहानी चुनेगा…" />
        </details>
        <p className="editor-status">{status}</p>
        {storyInfo && <p className="editor-note">किरदार: {storyInfo.characterBible || "AI द्वारा तय"}</p>}
        <p className="editor-note">एक ही मुख्य बटन से कहानी, AI वीडियो और हिंदी आवाज़ की प्रक्रिया चलाने का लक्ष्य है। अभी उपलब्ध वीडियो इंजन लगभग 3 सेकंड की क्लिप तक सीमित है; 10 मिनट का वास्तविक AI वीडियो अभी सत्यापित नहीं है।</p>
      </section>
    </>}

    {show3d && <section style={{ maxWidth: 900, margin: "18px auto", padding: 12, border: "1px solid #16a085", borderRadius: 14, background: "#111827" }}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 6px"}}><strong>🎭 3D वीडियो निर्माण</strong><button onClick={() => setShow3d(false)}>बंद करें</button></div><iframe title="3D MP4 निर्माता" src={`/3d-video.html?embedded=1&idea=${encodeURIComponent(idea || "मोहन और शरारती बकरी")}`} style={{width:"100%",height:680,border:0,borderRadius:10,background:"#0b1020"}} allow="autoplay" /></section>}
    <section style={{ maxWidth: 900, margin: "18px auto", padding: 18, border: "1px solid #46536a", borderRadius: 14, background: "#111827" }}>
      <h3>📁 मेरे सेव किए वीडियो ({savedVideos.length})</h3>
      {savedVideos.length === 0 ? <p>अभी कोई तैयार MP4 नहीं है।</p> : savedVideos.map(item => <div key={item.id} style={{ padding: "12px 0", borderTop: "1px solid #374151" }}>
        <strong>{item.name}</strong>
        <small style={{ display: "block", opacity: 0.75 }}>{new Date(item.savedAt).toLocaleString("hi-IN")} · MP4</small>
        <video controls playsInline preload="metadata" src={URL.createObjectURL(item.blob)} style={{ display: "block", width: "100%", maxHeight: 260, marginTop: 8 }} />
        <button onClick={() => sendToGallery(item)}>📲 मेरी अनुमति से Gallery में भेजें</button>
        <button className="reset" onClick={() => downloadSavedVideo(item)}>⬇️ MP4 डाउनलोड करें</button>
        <button className="reset" onClick={async () => { await removeVideoFromLibrary(item.id); await refreshSavedVideos(); }}>हटाएँ</button>
      </div>)}
    </section>
  </div>;
}

createRoot(document.getElementById("root")).render(<App />);

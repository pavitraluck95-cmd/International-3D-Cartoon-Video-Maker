import { Browser } from "@capacitor/browser";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const VIDEO_DB_NAME = "international-2d-video-library";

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
  const id = Date.now().toString() + "-" + Math.random().toString(36).slice(2, 8);
  await new Promise((resolve, reject) => {
    const tx = db.transaction("videos", "readwrite");
    tx.objectStore("videos").put({
      id, name, blob, duration,
      savedAt: new Date().toISOString()
    });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return id;
}

async function importPendingGvidVideo() {
  const bridge = window.AndroidGvidFile;
  if (!bridge || typeof bridge.getCount !== "function" || typeof bridge.getInfo !== "function" || typeof bridge.readChunk !== "function") return [];
  const count = Number(bridge.getCount());
  // Wait until all four Flow downloads are present. Never clear a partial queue.
  if (!Number.isInteger(count) || count < 4) return [];
  const imported = [];
  const importedBlobs = [];
  for (let index = 0; index < Math.min(count, 4); index++) {
    const raw = bridge.getInfo(index);
    if (!raw) continue;
    const info = JSON.parse(raw);
    const size = Number(info.size);
    if (!Number.isFinite(size) || size < 1024 || size > 300 * 1024 * 1024) throw new Error("Google Flow MP4 का आकार मान्य नहीं है।");
    const parts = [];
    const chunkSize = 192 * 1024;
    for (let offset = 0; offset < size; offset += chunkSize) {
      const encoded = bridge.readChunk(index, offset, chunkSize);
      if (!encoded) throw new Error("Google Flow MP4 का एक हिस्सा पढ़ा नहीं जा सका।");
      const binary = atob(encoded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      parts.push(bytes);
    }
    const blob = new Blob(parts, { type: "video/mp4" });
    if (blob.size !== size) throw new Error("Google Flow MP4 अधूरी पढ़ी गई।");
    const filename = (info.name || ("google-flow-clip-" + (index + 1) + ".mp4")).replace(/[^A-Za-z0-9._-]/g, "_");
    await saveVideoToLibrary(blob, filename, 0);
    imported.push(filename);
    importedBlobs.push(blob);
  }
  if (imported.length === 4) {
    const totalBytes = importedBlobs.reduce((sum, blob) => sum + blob.size, 0);
    if (totalBytes > 44 * 1024 * 1024) throw new Error("चारों क्लिप 44 MB से बड़ी हैं; अभी उन्हें अपने-आप जोड़ना संभव नहीं हुआ।");
    const clips = [];
    for (const blob of importedBlobs) {
      clips.push(await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("एक Flow क्लिप को जोड़ने के लिए पढ़ा नहीं जा सका।"));
        reader.readAsDataURL(blob);
      }));
    }
    const response = await fetch("https://international-3d-cartoon-video-maker.onrender.com/api/merge-flow-clips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clips })
    });
    if (!response.ok) {
      let detail = {};
      try { detail = await response.json(); } catch (_) {}
      throw new Error(detail.error || "चार Flow क्लिप जोड़कर 32 सेकंड की MP4 नहीं बन पाई।");
    }
    const finalBlob = await response.blob();
    if (!finalBlob.type.includes("video") || finalBlob.size < 12000) throw new Error("जुड़ी हुई 30 सेकंड की MP4 सही नहीं मिली।");
    await saveVideoToLibrary(finalBlob, "international-cartoon-story-32s-" + Date.now() + ".mp4", 30);
    imported.push("30-second-final-video.mp4");
  }
  // Keep the native queue intact unless the final 30-second MP4 was saved.
  if (imported.length === 5 && typeof bridge.clearPending === "function") bridge.clearPending();
  return imported;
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
  const [idea, setIdea] = useState(() => params.get("idea") || "बागड़बिल्ले और मूषक की फाइट बॉक्सिंग रिंग में");
  const [autoStarted, setAutoStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("विषय → ChatGPT कहानी → उपलब्ध AI वीडियो इंजन → 30 सेकंड MP4 → ऐप की Library।");
  const [storyInfo, setStoryInfo] = useState(null);
  const [savedVideos, setSavedVideos] = useState([]);
  const [show3d, setShow3d] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const [voiceId, setVoiceId] = useState("hm_omega");
  const [audioBusy, setAudioBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");
  const [clipNovaLink, setClipNovaLink] = useState("");
  const [clipNovaPrompt, setClipNovaPrompt] = useState("");
  const [providerPrompt, setProviderPrompt] = useState(() => isOneClick ? buildGvidPrompt() : "");
  const [scenePrompts, setScenePrompts] = useState([]);
  const [masterPrompt, setMasterPrompt] = useState("");
  const [currentFlowPart, setCurrentFlowPart] = useState(-1);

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
    let importing = false;
    const sync = async () => {
      if (importing) return;
      importing = true;
      try {
        const bridge = window.AndroidGvidFile;
        const pendingCount = bridge && typeof bridge.getCount === "function" ? Number(bridge.getCount()) : 0;
        if (window.__flowAutoQueueActive && pendingCount > 0 && pendingCount < 4) {
          setStatus("भाग " + (pendingCount) + "/4 डाउनलोड हो गया। ऐप अब अगला भाग अपने-आप खोल रहा है…");
          await openGvid(pendingCount);
          return;
        }
        const filenames = await importPendingGvidVideo();
        if (filenames && filenames.length) {
          window.__flowAutoQueueActive = false;
          await refreshSavedVideos();
          setStatus("🎉 चारों Flow क्लिप जुड़कर 32 सेकंड की वीडियो ऐप की निजी Library में सेव हो गई: " + filenames.join(", "));
        }
      } catch (error) {
        setStatus("Google Flow वीडियो Library में नहीं आ पाई: " + error.message);
      } finally { importing = false; }
    };
    readVideoLibrary().then(setSavedVideos).catch(error => setStatus("सेव बॉक्स नहीं खुला: " + error.message));
    sync();
    window.addEventListener("native-google-flow-download-ready", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("native-google-flow-download-ready", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  async function refreshSavedVideos() {
    setSavedVideos(await readVideoLibrary());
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

  function buildGvidPrompt() {
    const topic = (idea || "मूषक और बागड़बिल्ला का रोमांच").trim();
    return "Create one complete 30-second vertical 9:16 cinematic 3D cartoon story in Hindi. Original recurring characters, keep identical design throughout: BagadBilla is a strong grey cat with a white face and chest and a large moustache; Mooshak is a small brown mouse wearing an orange superhero outfit. Story topic: " + topic + ". Show a clear beginning, connected middle action and satisfying ending in one continuous story. Natural full-body motion, expressive faces, cinematic camera movement, colorful Indian setting, family-friendly comedy adventure, Hindi dialogue and synchronized sound if supported. Preserve both characters' faces, proportions, outfits and colors. No copyrighted characters, no logos, no subtitles or text. Output exactly 30 seconds, portrait 9:16, MP4.";
  }

  function prepareGvidPrompt() {
    const prompt = buildGvidPrompt();
    setProviderPrompt(prompt);
    setStatus("वीडियो के लिए Prompt तैयार है। Google Flow में उपलब्ध विकल्प जाँचें; डाउनलोड की गई MP4 को ऐप की Library में जोड़ें।");
  }

  // The simplified Prompt Generation screen must open Flow immediately; do not
  // block navigation on the optional AI-Director network request.
  async function openFlowPromptPage() {
    // Always start the same four-part 30-second workflow used by the Library merger.
    // Never send the full 30-second prompt with an 8-second duration.
    let parts = window.__flowScenePrompts || scenePrompts;
    if (!Array.isArray(parts) || parts.length !== 4) {
      parts = await createStoryParts();
    }
    if (!parts || parts.length !== 4) return;
    window.__flowAutoQueueActive = true;
    await openGvid(0);
  }

  async function openGvid(partIndex = null) {
    const native = window.AndroidGvid;
    let parts = window.__flowScenePrompts || scenePrompts;
    if (!parts.length) {
      parts = await createStoryParts();
      if (!parts || !parts.length) return;
      window.__flowScenePrompts = parts;
    }
    const index = partIndex === null ? (currentFlowPart < 0 ? 0 : currentFlowPart) : partIndex;
    const part = parts[index];
    if (!part) {
      setStatus("चारों भाग तैयार हो चुके हैं। चारों MP4 डाउनलोड होने पर ऐप उन्हें जोड़कर Library में सेव करेगा।");
      return;
    }
    setCurrentFlowPart(index);
    setProviderPrompt(part.imagePrompt);
    if (native && typeof native.open === "function") {
      if (index === 0) window.__flowAutoQueueActive = true;
      setStatus("भाग " + (index + 1) + "/4 का " + part.duration + " सेकंड Prompt Flow में भरा जा रहा है। Generate शुरू होने और MP4 डाउनलोड होने के बाद ऐप अगला भाग अपने-आप खोलेगा।");
      native.open(part.imagePrompt, part.duration);
      return;
    }
    try { await navigator.clipboard.writeText(part.imagePrompt); } catch (_) {}
    window.open("https://labs.google/fx/tools/flow", "_blank");
    setStatus("भाग " + (index + 1) + "/4 का Prompt कॉपी किया गया है। Flow में Prompt बॉक्स में Paste करके Generate दबाएँ।");
  }

  function openNextFlowPart() {
    if (currentFlowPart < 0) return openGvid(0);
    if (currentFlowPart >= 3) {
      setStatus("चारों भाग पूरे हैं। चारों MP4 डाउनलोड होने पर ऐप उन्हें जोड़कर 32 सेकंड की एक वीडियो बनाएगा।");
      return;
    }
    return openGvid(currentFlowPart + 1);
  }

  async function startPublicGpuTest() {
    if (busy) return;
    setBusy(true);
    setStoryInfo(null);
    setStatus("सार्वजनिक Wan2.2 GPU से छोटा असली AI वीडियो परीक्षण माँगा जा रहा है… मुफ्त कतार में समय लग सकता है।");
    const topic = (idea || "Mooshak and BagadBilla meet in a colorful Indian boxing ring").trim();
    const prompt = "Generate a cinematic 3D animated cartoon video. Original characters: BagadBilla, a strong grey cat with a white face and chest and a large moustache; Mooshak, a small brown mouse wearing an orange superhero outfit. Keep both character designs consistent. Scene: " + topic + ". Colorful Indian setting, expressive faces, smooth natural body motion, cinematic camera movement, family-friendly comedy adventure, vertical portrait composition. No text, no logos, no copyrighted characters.";
    try {
      const response = await fetch("https://international-3d-cartoon-video-maker.onrender.com/api/public-gpu/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt })
      });
      if (!response.ok) {
        let detail = {};
        try { detail = await response.json(); } catch (_) {}
        throw new Error(detail.error || "सार्वजनिक GPU ने वीडियो नहीं बनाई।");
      }
      const blob = await response.blob();
      if (!blob.type.includes("video") || blob.size < 12000) throw new Error("सार्वजनिक GPU से सही MP4 नहीं मिली।");
      const filename = "wan22-public-gpu-test-" + Date.now() + ".mp4";
      await saveVideoToLibrary(blob, filename, 2);
      await refreshSavedVideos();
      setStatus("🎉 सार्वजनिक Wan2.2 GPU से AI वीडियो मिली और ऐप की निजी Library में सेव हो गई। यह छोटा परीक्षण क्लिप है, अभी 30 सेकंड की पूरी कहानी नहीं।");
    } catch (error) {
      setStatus("सार्वजनिक AI वीडियो परीक्षण विफल: " + (error.message || "नेटवर्क समस्या"));
    } finally {
      setBusy(false);
    }
  }

async function createStoryParts() {
    if (busy) return;
    window.__flowScenePrompts = [];
    setBusy(true); setScenePrompts([]); setMasterPrompt(""); setStoryInfo(null);
    setStatus("ChatGPT एक पूरी कहानी को चार लगातार भागों में बाँट रहा है…");
    try {
      const response = await fetch("https://international-3d-cartoon-video-maker.onrender.com/api/ai-director", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({idea:(idea || "मूषक और बागड़बिल्ला का रोमांच").trim()}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "कहानी तैयार नहीं हुई।");
      if (!Array.isArray(data.scenes) || data.scenes.length !== 4) throw new Error("चार भागों की पूरी कहानी नहीं मिली।");
      const durations=[8,8,8,8];
      const parts=data.scenes.map((s,i)=>({n:i+1,duration:durations[i],visual:String(s.visual||""),dialogue:String(s.dialogue||""),imagePrompt:String(s.imagePrompt||s.visual||"")+" ONE CONTINUOUS STORY — part "+(i+1)+" of 4. Exact clip duration "+durations[i]+" seconds. Continue directly from the previous part, preserving identical characters, faces, outfits, colors, props, location, lighting and camera direction. End with action leading into the next part. Vertical 9:16 cinematic 3D cartoon, smooth family-friendly motion, Hindi dialogue."}));
      // Stable queue: the one-time download listener must reuse this exact story.
      window.__flowScenePrompts = parts;
      setScenePrompts(parts); setMasterPrompt(String(data.masterPrompt || ("Create one complete 32-second vertical 9:16 cinematic 3D cartoon story in Hindi. Story: "+(data.title||idea)+". Characters and visual continuity: "+(data.characterBible||"BagadBilla: strong grey cat with white face and chest and large moustache; Mooshak: small brown mouse in orange superhero outfit.")+". The following four 8-second prompts are consecutive parts of this single story: "+parts.map(p=>p.imagePrompt).join(" ")+". Total duration exactly 32 seconds."))); setStoryInfo({title:data.title||idea,characterBible:data.characterBible||""});
      setCurrentFlowPart(-1);
      setStatus("एक ही कहानी के चार लगातार भाग तैयार हैं: 8 + 8 + 8 + 8 = 32 सेकंड।");
      return parts;
    } catch(e) { setStatus("कहानी तैयार नहीं हुई: "+(e.message||"त्रुटि")); return null; }
    finally { setBusy(false); }
  }

    async function createWholeCartoon() {
    await startPublicGpuTest();
  }

  async function saveClipNovaLink() {
    const value = clipNovaLink.trim();
    let parsed;
    try { parsed = new URL(value); } catch (_) {
      setStatus("पूरा डाउनलोड लिंक सही तरह पेस्ट करें।");
      return;
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      setStatus("सुरक्षित डाउनलोड लिंक https:// से शुरू होना चाहिए।");
      return;
    }
    try {
      const db = await openVideoLibrary();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("videos", "readwrite");
        tx.objectStore("videos").put({
          id: "clipnova-link-" + Date.now(),
          kind: "link",
          name: "Google Flow वीडियो डाउनलोड लिंक",
          url: value,
          note: "यह बाहरी डाउनलोड लिंक है; MP4 फ़ाइल डाउनलोड करके अलग से ऐप में जोड़ें।",
          savedAt: new Date().toISOString()
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      await refreshSavedVideos();
      setStatus("Google Flow वीडियो लिंक आपकी ऐप Library में सेव हो गया है।");
    } catch (error) {
      setStatus("लिंक Library में सेव नहीं हुआ: " + (error.message || "त्रुटि"));
    }
  }


  async function mergeFlowClips(event) {
    const files=Array.from(event.target.files||[]);
    if(files.length!==4){setStatus("एक ही कहानी के चार भाग क्रम में चुनें: 8, 8, 8 और 8 सेकंड।");return;}
    if(files.some(f=>!f.name.toLowerCase().endsWith(".mp4"))){setStatus("सभी फाइलें MP4 होनी चाहिए।");return;}
    if(files.reduce((n,f)=>n+f.size,0)>44*1024*1024){setStatus("सभी क्लिप कुल 44 MB से बड़ी हैं। छोटी MP4 क्लिप चुनें।");return;}
    setBusy(true);setStatus("क्लिप जोड़कर पूरी 30 सेकंड की MP4 बनाई जा रही है…");
    try{
      const clips=[];
      for(const file of files) clips.push(await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error("क्लिप पढ़ी नहीं गई।"));r.readAsDataURL(file);}));
      const response=await fetch("https://international-3d-cartoon-video-maker.onrender.com/api/merge-flow-clips",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({clips})});
      if(!response.ok){let d={};try{d=await response.json();}catch(_){}throw new Error(d.error||"क्लिप जोड़ने में समस्या आई।");}
      const blob=await response.blob();if(!blob.type.includes("video"))throw new Error("MP4 नहीं मिली।");
      await saveVideoToLibrary(blob,"international-3d-cartoon-"+Date.now()+".mp4",30);
      await refreshSavedVideos();setStatus("🎉 30 सेकंड की MP4 ऐप की Library में सेव हो गई।");event.target.value="";
    }catch(error){setStatus("वीडियो नहीं जुड़ी: "+error.message);}finally{setBusy(false);}
  }

  async function importClipNovaVideo(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.includes("video") && !file.name.toLowerCase().endsWith(".mp4")) {
      setStatus("कृपया Google Flow से डाउनलोड की गई अंतिम MP4 वीडियो चुनें।"); return;
    }
    if (file.size > 300 * 1024 * 1024) {
      setStatus("वीडियो 300 MB से बड़ी है। छोटी MP4 चुनें।"); return;
    }
    try {
      const filename = file.name || ("google-flow-" + Date.now() + ".mp4");
      setStatus("Google Flow की MP4 ऐप की Library में सेव हो रही है…");
      await saveVideoToLibrary(file, filename, 30);
      await refreshSavedVideos();
      setStatus("🎉 वीडियो केवल ऐप की Library में सेव हो गई है। Gallery में भेजने के लिए अलग manual बटन दबाएँ।");
      event.target.value = "";
    } catch (error) {
      setStatus("वीडियो Library में सेव नहीं हुई: "+(error.message || "त्रुटि"));
    }
  }

  return <div className="editor-app">
    {isOneClick ? <section style={{ padding: "28px 16px", textAlign: "center", maxWidth: 650, margin: "4vh auto" }}>
      <div style={{ fontSize: 46 }}>🎬</div>
      <h2>Google Flow — 4 Prompt Video Maker</h2>
      <p style={{ color: "#ffe1a0", lineHeight: 1.7 }}>एक कहानी को चार लगातार हिस्सों में बाँटें: 8 + 8 + 8 + 8 सेकंड। हर Prompt अलग बॉक्स में होगा।</p>
      <label htmlFor="flow-story-topic" style={{display:"block",textAlign:"left",margin:"12px 0 6px"}}>अपनी कहानी का विषय</label>
      <textarea id="flow-story-topic" value={idea} onChange={event=>setIdea(event.target.value)} placeholder="बागड़बिल्ला और मूषक की कहानी…" style={{width:"100%",minHeight:76,padding:12,borderRadius:10}}/>
      <button onClick={createStoryParts} disabled={busy} style={{ padding: "15px 18px", borderRadius: 12, fontWeight: 800, width:"100%", background:"#15803d", color:"#fff",marginTop:10 }}>✍️ मुख्य Prompt और चारों हिस्से तैयार करें</button>
      {scenePrompts.length === 4 && <section style={{marginTop:16,textAlign:"left",padding:12,border:"1px solid #64748b",borderRadius:12}}>
        <h3>पहले पूरी कहानी का मुख्य Prompt</h3><textarea readOnly value={masterPrompt} aria-label="पूरी 32 सेकंड की वीडियो का मुख्य Prompt" style={{width:"100%",minHeight:180,padding:10,borderRadius:8}}/><button onClick={()=>navigator.clipboard?.writeText(masterPrompt)} style={{width:"100%",padding:12,marginTop:8}}>📋 मुख्य Prompt कॉपी करें</button><h3 style={{marginTop:18}}>अब उसी कहानी के चार अलग-अलग 8 सेकंड Prompt</h3>
        {scenePrompts.map(part => <div key={part.n} style={{padding:"12px 0",borderTop:"1px solid #475569"}}>
          <strong>{part.n}{part.n===1?"st":part.n===2?"nd":part.n===3?"rd":"th"} Prompt — {part.duration} सेकंड</strong>
          <textarea readOnly value={part.imagePrompt} aria-label={part.n+"वाँ वीडियो Prompt"} style={{width:"100%",minHeight:145,marginTop:8,padding:10,borderRadius:8,textAlign:"left",fontSize:13}}/>
          <button onClick={()=>openGvid(part.n-1)} disabled={busy} style={{width:"100%",padding:12,marginTop:8,background:"#2563eb",color:"#fff",border:0,borderRadius:9,fontWeight:700}}>🌐 Google Flow में {part.n}वाँ Prompt खोलें</button>
        </div>)}
        <p style={{fontSize:13,color:"#cbd5e1"}}>हर हिस्से के लिए Flow में Generate दबाएँ और MP4 डाउनलोड करें। सभी चार वीडियो इसी क्रम में चुनें।</p>
        <label htmlFor="flow-four-mp4" style={{display:"block",fontWeight:700,margin:"12px 0 8px"}}>चारों डाउनलोड की गई MP4 वीडियो अपलोड करें</label>
        <input id="flow-four-mp4" type="file" accept="video/mp4,.mp4" multiple onChange={mergeFlowClips} style={{width:"100%",padding:10,background:"#1e293b",borderRadius:8}}/>
        <p style={{fontSize:12,color:"#cbd5e1"}}>वीडियो चुनते समय क्रम रखें: 1st, 2nd, 3rd, 4th। ऐप उन्हें जोड़कर एक MP4 Library में सेव करेगा।</p>
      </section>}
      <p className="editor-status" style={{marginTop:14}}>{status}</p>
    </section> : <>
      <header className="editor-header">
        <a href="/" className="back-link">← मुख्य ऐप</a>
        <div><strong>🎭 AI कार्टून वीडियो स्टूडियो</strong><small>कहानी → AI वीडियो → ऐप की Library</small></div>
        <button type="button" onClick={openGvid} className="back-link" aria-label="Google Flow AI वीडियो खोलें">🎬 Google Flow खोलें ↗</button>
      </header>
      <section className="director-bar" id="ai-video-studio">
        <div className="director-actions">
          <label htmlFor="story" style={{display:"block",marginBottom:6}}>वीडियो का विषय लिखें</label>
          <textarea id="story" value={idea} onChange={event=>setIdea(event.target.value)} placeholder="उदाहरण: बागड़बिल्ला और मूषक की बॉक्सिंग रिंग में मजेदार लड़ाई…" />
          <button onClick={()=>openGvid()} disabled={busy}>🎬 कहानी तैयार करके पहला Prompt खोलें</button>
          {scenePrompts.length > 0 && <button onClick={openNextFlowPart} disabled={busy || currentFlowPart >= 3}>➡️ अगला भाग खोलें ({Math.min(currentFlowPart + 2, 4)}/4)</button>}
          {providerPrompt && <><textarea readOnly value={providerPrompt} style={{width:"100%",minHeight:120,marginTop:10}}/><button onClick={()=>navigator.clipboard?.writeText(providerPrompt)}>📋 Prompt फिर से कॉपी करें</button></>}
          <p className="editor-note">ऐप चार लगातार Prompt बनाता है: 8 + 8 + 8 + 6 सेकंड। हर बार Generate और Download करें, फिर ऐप में लौटकर अगला भाग खोलें। चारों डाउनलोड के बाद 30 सेकंड की MP4 Library में जोड़ी जाएगी।</p>
        </div>
        <p className="editor-status">{status}</p>
        {storyInfo && <p className="editor-note"><strong>{storyInfo.title}</strong><br/>किरदारों की निरंतरता: {storyInfo.characterBible}</p>}
        {scenePrompts.length > 0 && <section style={{marginTop:14,padding:12,border:"1px solid #64748b",borderRadius:12}}>
          <h3>एक ही कहानी के चार लगातार भाग — 30 सेकंड</h3>
          {scenePrompts.map(part => <div key={part.n} style={{padding:"10px 0",borderTop:"1px solid #475569"}}>
            <strong>{["First","Second","Third","Fourth"][part.n-1]} Part · {part.duration} सेकंड</strong>
            <p>{part.visual}</p><p>संवाद: {part.dialogue}</p>
            <textarea readOnly value={part.imagePrompt} style={{width:"100%",minHeight:110}}/>
            <button onClick={()=>navigator.clipboard?.writeText(part.imagePrompt)}>📋 इस भाग का Prompt कॉपी करें</button>
          </div>)}
          <p>ऐप चार डाउनलोड को इसी क्रम में जोड़ता है: 8 + 8 + 8 + 6 सेकंड।</p>
          <input type="file" accept="video/mp4,.mp4" multiple onChange={mergeFlowClips}/>
        </section>}
        <p className="editor-note">सार्वजनिक GPU का छोटा वीडियो परीक्षण पहले करें; 30 सेकंड का उत्पादन अभी सत्यापित नहीं है।</p>
      </section>
    </>}

    {show3d && <section style={{ maxWidth: 900, margin: "18px auto", padding: 12, border: "1px solid #16a085", borderRadius: 14, background: "#111827" }}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 6px"}}><strong>🎭 30 सेकंड 3D वीडियो निर्माण</strong><button onClick={() => setShow3d(false)}>बंद करें</button></div><iframe title="3D MP4 निर्माता" src={`/3d-video.html?embedded=1&idea=${encodeURIComponent(idea || "बागड़बिल्ला और मूषक की कहानी")}`} style={{width:"100%",height:680,border:0,borderRadius:10,background:"#0b1020"}} allow="autoplay" /></section>}
    <section style={{ maxWidth: 900, margin: "18px auto", padding: 18, border: "1px solid #46536a", borderRadius: 14, background: "#111827" }}>
      <h3>⬇️ Google Flow MP4 — स्वतः Library आयात</h3>
      <p style={{fontSize:13,color:"#cbd5e1"}}>Google Flow में Download पूरा होने पर वीडियो लौटते ही ऐप की निजी Library में अपने-आप सेव होगी। Gallery में नहीं जाएगी।</p>
    </section>
    <section style={{ maxWidth: 900, margin: "18px auto", padding: 18, border: "1px solid #46536a", borderRadius: 14, background: "#111827" }}>
      <h3>📁 मेरे सेव किए वीडियो ({savedVideos.length})</h3>
      {savedVideos.length === 0 ? <p>अभी कोई तैयार MP4 नहीं है।</p> : savedVideos.map(item => <div key={item.id} style={{ padding: "12px 0", borderTop: "1px solid #374151" }}>
        <strong>{item.name}</strong>
        <small style={{ display: "block", opacity: 0.75 }}>{new Date(item.savedAt).toLocaleString("hi-IN")} · {item.kind === "link" ? "डाउनलोड लिंक (MP4 अभी ऐप में सेव नहीं है)" : "MP4 वीडियो"}</small>
        {item.kind === "link" ? <><p style={{color:"#fcd34d",fontSize:13}}>यह केवल डाउनलोड लिंक है, वीडियो फ़ाइल नहीं। लिंक खोलकर MP4 डाउनलोड करें और ऊपर दिए MP4 चुनने वाले विकल्प से Library में जोड़ें।</p><a href={item.url} target="_blank" rel="noopener noreferrer" style={{display:"block",color:"#7dd3fc",margin:"12px 0"}}>⬇️ Google Flow डाउनलोड लिंक खोलें ↗</a><button className="reset" onClick={()=>navigator.clipboard?.writeText(item.url)}>लिंक कॉपी करें</button></> : <><video controls playsInline preload="metadata" src={URL.createObjectURL(item.blob)} style={{ display: "block", width: "100%", maxHeight: 260, marginTop: 8 }} /><button onClick={() => sendToGallery(item)}>📲 मेरी अनुमति से Gallery में भेजें</button><button className="reset" onClick={() => downloadSavedVideo(item)}>⬇️ MP4 डाउनलोड करें</button></>}
        <button className="reset" onClick={async () => { await removeVideoFromLibrary(item.id); await refreshSavedVideos(); }}>हटाएँ</button>
      </div>)}
    </section>
  </div>;
}

createRoot(document.getElementById("root")).render(<App />);
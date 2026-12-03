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
  const [status, setStatus] = useState("विषय → हिंदी कहानी → ClipNova वीडियो → ऐप की Library।");
  const [storyInfo, setStoryInfo] = useState(null);
  const [savedVideos, setSavedVideos] = useState([]);
  const [show3d, setShow3d] = useState(false);
  const [voiceText, setVoiceText] = useState("");
  const [voiceId, setVoiceId] = useState("hm_omega");
  const [audioBusy, setAudioBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");
  const [clipNovaLink, setClipNovaLink] = useState("");
  const [clipNovaPrompt, setClipNovaPrompt] = useState("");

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
    const selectedIdea = (idea || "").trim() || "मूषक और बागड़बिल्ला का आज का नया मजेदार रोमांच";
    setBusy(true);
    const clipWindow = window.open("about:blank", "_blank");
    setStatus("आपके विषय पर हिंदी कहानी लिखी जा रही है…");
    try {
      const response = await fetch(API_BASE + "/api/ai-director", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea: selectedIdea })
      });
      const detail = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(detail.error || "कहानी नहीं बन पाई।");
      setStoryInfo(detail);
      const script = [
        "Create a complete 45-second vertical 9:16 Hindi animated cartoon short, not a slideshow.",
        "MAIN HERO: मूषक — small brown mouse wearing an orange superhero outfit.",
        "MAIN HERO: बागड़बिल्ला — strong grey cat with a white face and chest and a large moustache.",
        "Keep both heroes visually consistent in every scene. Family-friendly Indian comedy/adventure, expressive motion, Hindi dialogue and narration.",
        detail.title || "", detail.characterBible || "",
        ...(detail.scenes || []).map((scene, i) => (i + 1) + ". दृश्य: " + scene.visual + " संवाद: " + scene.dialogue + (scene.imagePrompt ? " Visual prompt: " + scene.imagePrompt : ""))
      ].filter(Boolean).join("\\n");
      setClipNovaPrompt(script);
      setVoiceText(script);
      try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(script); } catch (_) {}
      setStatus("कहानी और ClipNova निर्देश तैयार हैं। निर्देश कॉपी किए हैं—ClipNova में पेस्ट करके वीडियो बनाएँ।");
      const url = "https://clipnova.in/ai-cartoon-video-maker";
      if (clipWindow && !clipWindow.closed) clipWindow.location.href = url;
    } catch (error) {
      if (clipWindow && !clipWindow.closed) clipWindow.close();
      setStatus("कहानी नहीं बन पाई: " + (error.message || "कृपया फिर कोशिश करें।"));
    } finally { setBusy(false); }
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
          name: "ClipNova वीडियो डाउनलोड लिंक",
          url: value,
          note: "यह बाहरी डाउनलोड लिंक है; MP4 फ़ाइल डाउनलोड करके अलग से ऐप में जोड़ें।",
          savedAt: new Date().toISOString()
        });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      await refreshSavedVideos();
      setStatus("ClipNova वीडियो लिंक आपकी ऐप Library में सेव हो गया है।");
    } catch (error) {
      setStatus("लिंक Library में सेव नहीं हुआ: " + (error.message || "त्रुटि"));
    }
  }

  async function importClipNovaVideo(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.includes("video") && !file.name.toLowerCase().endsWith(".mp4")) {
      setStatus("कृपया ClipNova से डाउनलोड की गई MP4 वीडियो चुनें।"); return;
    }
    if (file.size > 300 * 1024 * 1024) {
      setStatus("वीडियो 300 MB से बड़ी है। छोटी MP4 चुनें।"); return;
    }
    try {
      const filename = file.name || ("clipnova-" + Date.now() + ".mp4");
      setStatus("ClipNova की MP4 फोन की Gallery में सेव हो रही है…");
      const gallerySaved = await saveMp4ToAndroidGallery(file, filename);
      await saveVideoToLibrary(file, filename, 45);
      await refreshSavedVideos();
      setStatus(gallerySaved
        ? "🎉 ClipNova MP4 फोन की Gallery में सेव हो गई है और ऐप में भी रखी गई है। अब YouTube पर अपलोड कर सकते हैं।"
        : "ClipNova MP4 ऐप में सुरक्षित है। Gallery में भेजने के लिए नीचे Gallery बटन दबाएँ।");
      event.target.value = "";
    } catch (error) {
      setStatus("वीडियो Library में सेव नहीं हुई: "+(error.message || "त्रुटि"));
    }
  }

  return <div className="editor-app">
    {isOneClick ? <section style={{ padding: "32px 20px", textAlign: "center", maxWidth: 560, margin: "8vh auto" }}>
      <div style={{ fontSize: 48 }}>🎬</div>
      <h2>अपनी AI कार्टून वीडियो बनाएँ</h2>
      <p style={{ color: "#ffe1a0", lineHeight: 1.7 }}>{status || "ऐप के अंदर AI वीडियो इंजन उपलब्ध होने पर यहीं वीडियो बनेगी।"}</p>
      
      
      <textarea value={idea} onChange={event => setIdea(event.target.value)} placeholder="वीडियो का विषय लिखें…" style={{width:"100%",minHeight:90,margin:"12px 0"}} />
      <button onClick={createWholeCartoon} style={{ padding: "14px 22px", borderRadius: 12, fontWeight: 800 }}>✍️ कहानी तैयार करें</button>
      <a href="https://clipnova.in/ai-cartoon-video-maker" target="_blank" rel="noopener noreferrer" style={{display:"block",marginTop:12,padding:"13px 18px",borderRadius:12,background:"#2563eb",color:"#fff",fontWeight:800,textDecoration:"none"}}>🎬 ClipNova खोलें और वीडियो बनाएँ ↗</a>
      <p style={{fontSize:13,color:"#cbd5e1"}}>कहानी और Prompt अपने-आप तैयार होंगे। ClipNova में Generate आप दबाएँगे; फिर ChatGPT से Download तक मदद ले सकते हैं।</p>
      {storyInfo && <div style={{textAlign:"left",marginTop:16}}><h3>{storyInfo.title}</h3><p>{storyInfo.characterBible}</p><textarea readOnly value={clipNovaPrompt} style={{width:"100%",minHeight:260}} /><button onClick={async()=>{try{await navigator.clipboard.writeText(clipNovaPrompt);setStatus("पूरा ClipNova निर्देश कॉपी हो गया। इसे ClipNova में पेस्ट करें।");}catch(_){setStatus("निर्देश ऊपर दिख रहे हैं; टेक्स्ट को दबाकर कॉपी करें।");}}}>📋 पूरा ClipNova निर्देश कॉपी करें</button><a href="https://clipnova.in/ai-cartoon-video-maker" target="_blank" rel="noreferrer" style={{display:"block",marginTop:12,color:"#7dd3fc"}}>ClipNova खोलें और वीडियो बनाएँ ↗</a>
        <section style={{marginTop:16,padding:14,border:"1px solid #3b82f6",borderRadius:12,background:"#172033"}}>
          <h3 style={{marginTop:0}}>🤝 ChatGPT आपकी अगली स्टेप में मदद करेगा</h3>
          <p style={{fontSize:13,color:"#dbeafe",lineHeight:1.6}}>ClipNova में Prompt पेस्ट करें। Generate बटन आप दबाएँ। वीडियो तैयार होने पर इस चैट में वापस आकर लिखें “वीडियो बन गई”—ChatGPT आपको My Videos और Download MP4 तक रास्ता बताएगा।</p>
          <button onClick={()=>setStatus("ClipNova में तैयार Prompt पेस्ट करें। 9:16 vertical और 45 seconds चुनें (यदि आपके प्लान में उपलब्ध हों), फिर Generate आप दबाएँ। अगर बटन न मिले तो ChatGPT में स्क्रीन का screenshot भेजें।")} style={{width:"100%",marginTop:6}}>▶️ Generate तक पहुँचने में मदद</button>
          <button onClick={()=>setStatus("वीडियो बन गई? इस ChatGPT चैट में वापस जाएँ और लिखें: वीडियो बन गई। फिर ChatGPT आपको ClipNova के My Videos और Download MP4 तक कदम-दर-कदम बताएगा।")} style={{width:"100%",marginTop:8}}>⬇️ वीडियो बन गई — Download में मदद</button>
        </section>
        <p style={{fontSize:13,color:"#cbd5e1"}}>MP4 डाउनलोड करने के बाद नीचे चुनें। ऐप इसे Library में जोड़ेगी और Gallery में सेव करने की कोशिश करेगी।</p>
        <input value={clipNovaLink} onChange={e=>setClipNovaLink(e.target.value)} placeholder="वैकल्पिक: वीडियो डाउनलोड लिंक यहाँ पेस्ट करें" style={{width:"100%",padding:12,marginTop:8}} />
        <button onClick={saveClipNovaLink} style={{marginTop:8}}>🔗 डाउनलोड लिंक Library में सेव करें</button>
      </div>}
      <div style={{marginTop:18,textAlign:"left"}}>
        <label>ClipNova वीडियो का डाउनलोड लिंक ऐप में रखें:</label>
        <input value={clipNovaLink} onChange={e=>setClipNovaLink(e.target.value)} placeholder="https://... वीडियो डाउनलोड लिंक" style={{width:"100%",padding:12}} />
        <button onClick={saveClipNovaLink} style={{marginTop:8}}>🔗 लिंक Library में सेव करें</button>
      </div>
      <label style={{display:"block",marginTop:18}}>या MP4 डाउनलोड करने के बाद यहाँ चुनें:</label><input type="file" accept="video/mp4,video/*,.mp4" onChange={importClipNovaVideo} />
      <p style={{ color: "#aebbd0", fontSize: 13 }}>ClipNova से MP4 डाउनलोड करके यहाँ चुनें। ऐप इसे Library में रखेगी और APK सपोर्ट होने पर Gallery में भी सेव करेगी।</p>
    </section> : <>
      <header className="editor-header">
        <a href="/" className="back-link">← मुख्य ऐप</a>
        <div><strong>🎭 AI कार्टून वीडियो स्टूडियो</strong><small>कहानी → AI वीडियो → ऐप की Library</small></div>
        <a href="https://clipnova.in/ai-cartoon-video-maker" target="_blank" rel="noopener noreferrer" className="back-link" aria-label="ClipNova वीडियो निर्माता खोलें">🎬 ClipNova खोलें ↗</a>
      </header>
      <section className="director-bar" id="ai-video-studio">
        <div className="director-actions">
          
          
          <button onClick={createWholeCartoon}>🎬 मेरी आज की AI कार्टून वीडियो बनाएँ</button>
          <a href="https://clipnova.in/ai-cartoon-video-maker" target="_blank" rel="noopener noreferrer" className="back-link" style={{display:"inline-block",marginTop:10}}>🎬 ClipNova खोलें और वीडियो बनाएँ ↗</a>
          <p className="editor-note">विषय लिखकर कहानी बनाएं; ClipNova बटन से वीडियो निर्माता खोलें। कहानी बनने पर ClipNova अपने-आप भी खुलेगा।</p>
        </div>
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", color: "#cbd5e1" }}>विषय बदलना चाहें? (वैकल्पिक)</summary>
          <label htmlFor="story">वीडियो का विषय लिखें</label>
          <textarea id="story" value={idea} onChange={event => setIdea(event.target.value)} placeholder="खाली छोड़ें तो ऐप खुद नई हिंदी कॉमेडी कहानी चुनेगा…" />
        </details>
        <p className="editor-status">{status}</p>
        {storyInfo && <p className="editor-note">किरदार: {storyInfo.characterBible || "AI द्वारा तय"}</p>}
        <p className="editor-note">वीडियो केवल ऐप के अंदर उपलब्ध सत्यापित AI इंजन से ही बनेगी।</p>
      </section>
    </>}

    {show3d && <section style={{ maxWidth: 900, margin: "18px auto", padding: 12, border: "1px solid #16a085", borderRadius: 14, background: "#111827" }}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 6px"}}><strong>🎭 3D वीडियो निर्माण</strong><button onClick={() => setShow3d(false)}>बंद करें</button></div><iframe title="3D MP4 निर्माता" src={`/3d-video.html?embedded=1&idea=${encodeURIComponent(idea || "मोहन और शरारती बकरी")}`} style={{width:"100%",height:680,border:0,borderRadius:10,background:"#0b1020"}} allow="autoplay" /></section>}
    <section style={{ maxWidth: 900, margin: "18px auto", padding: 18, border: "1px solid #46536a", borderRadius: 14, background: "#111827" }}>
      <h3>📁 मेरे सेव किए वीडियो ({savedVideos.length})</h3>
      {savedVideos.length === 0 ? <p>अभी कोई तैयार MP4 नहीं है।</p> : savedVideos.map(item => <div key={item.id} style={{ padding: "12px 0", borderTop: "1px solid #374151" }}>
        <strong>{item.name}</strong>
        <small style={{ display: "block", opacity: 0.75 }}>{new Date(item.savedAt).toLocaleString("hi-IN")} · {item.kind === "link" ? "डाउनलोड लिंक (MP4 अभी ऐप में सेव नहीं है)" : "MP4 वीडियो"}</small>
        {item.kind === "link" ? <><p style={{color:"#fcd34d",fontSize:13}}>यह केवल डाउनलोड लिंक है, वीडियो फ़ाइल नहीं। लिंक खोलकर MP4 डाउनलोड करें और ऊपर दिए MP4 चुनने वाले विकल्प से Library में जोड़ें।</p><a href={item.url} target="_blank" rel="noopener noreferrer" style={{display:"block",color:"#7dd3fc",margin:"12px 0"}}>⬇️ ClipNova डाउनलोड लिंक खोलें ↗</a><button className="reset" onClick={()=>navigator.clipboard?.writeText(item.url)}>लिंक कॉपी करें</button></> : <><video controls playsInline preload="metadata" src={URL.createObjectURL(item.blob)} style={{ display: "block", width: "100%", maxHeight: 260, marginTop: 8 }} /><button onClick={() => sendToGallery(item)}>📲 मेरी अनुमति से Gallery में भेजें</button><button className="reset" onClick={() => downloadSavedVideo(item)}>⬇️ MP4 डाउनलोड करें</button></>}
        <button className="reset" onClick={async () => { await removeVideoFromLibrary(item.id); await refreshSavedVideos(); }}>हटाएँ</button>
      </div>)}
    </section>
  </div>;
}

createRoot(document.getElementById("root")).render(<App />);
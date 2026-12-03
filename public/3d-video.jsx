import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";

const API = "https://international-3d-cartoon-video-maker.onrender.com";
const params = new URLSearchParams(window.location.search);
const IDEA = (params.get("idea") || "मोहन और शरारती बकरी").trim().slice(0, 140);
const SCRIPT = `बागड़बिल्ला: मूषक, आज हमारा मिशन है — ${IDEA}!\nमूषक: चिंता मत करो दोस्त, हम मिलकर इसे पूरा करेंगे।\nबागड़बिल्ला: पहले मैं अपनी ताकत दिखाता हूँ!\nमूषक: और मैं अपनी फुर्ती और अक्ल!\nबागड़बिल्ला: अरे वाह, हमारी जोड़ी ने कमाल कर दिया!\nमूषक: दोस्ती और हिम्मत से हर मुश्किल आसान है।\nबागड़बिल्ला: आज की जीत हम दोनों की है!`;
function wait(ms){return new Promise(r=>setTimeout(r,ms));}
async function makeVoice(){
  if(!window.AndroidTTS?.synthesize) throw new Error("इस APK में हिंदी आवाज़ की सुविधा उपलब्ध नहीं है।");
  for(let i=0;i<80&&!window.AndroidTTS.isReady();i++) await wait(250);
  if(!window.AndroidTTS.isReady()) throw new Error("फोन की हिंदी आवाज़ तैयार नहीं हुई।");
  const id="tts3d"+Date.now();
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{delete window.__tts3d[id];reject(new Error("हिंदी आवाज़ बनने में समय लग गया।"));},120000);
    window.__tts3d=window.__tts3d||{};
    window.__tts3d[id]={parts:[],resolve:v=>{clearTimeout(timer);resolve("data:audio/wav;base64,"+v);},reject};
    window.onNativeTtsChunk=(key,chunk,last)=>{
      const e=window.__tts3d?.[key]; if(!e)return; e.parts.push(chunk);
      if(last){delete window.__tts3d[key];e.resolve(e.parts.join("")); }
    };
    window.onNativeTtsError=(key,msg)=>{const e=window.__tts3d?.[key];if(e){delete window.__tts3d[key];clearTimeout(timer);e.reject(new Error(msg));}};
    if(!window.AndroidTTS.synthesize(SCRIPT,id)){delete window.__tts3d[id];clearTimeout(timer);reject(new Error("हिंदी आवाज़ शुरू नहीं हुई।"));}
  });
}
function buildScene(mount){
  const renderer=new THREE.WebGLRenderer({antialias:false,alpha:false,preserveDrawingBuffer:false});
  renderer.setPixelRatio(1);renderer.setSize(360,640,false);renderer.setClearColor(0x8ed3f0);mount.appendChild(renderer.domElement);
  const scene=new THREE.Scene();scene.background=new THREE.Color(0x8ed3f0);scene.fog=new THREE.Fog(0x8ed3f0,13,30);
  const camera=new THREE.PerspectiveCamera(38,360/640,.1,60);camera.position.set(0,3.25,9.8);camera.lookAt(0,1.45,0);
  scene.add(new THREE.HemisphereLight(0xffffff,0x68724b,2));
  const sun=new THREE.DirectionalLight(0xffffff,2.1);sun.position.set(-4,8,6);scene.add(sun);
  const mat=c=>new THREE.MeshStandardMaterial({color:c,roughness:.76});
  const basic=c=>new THREE.MeshBasicMaterial({color:c});
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(32,32),mat(0x75b86b));ground.rotation.x=-Math.PI/2;ground.position.y=-.08;scene.add(ground);
  const road=new THREE.Mesh(new THREE.PlaneGeometry(3.2,22),mat(0xc9a879));road.rotation.x=-Math.PI/2;road.position.set(0,-.055,-2);scene.add(road);
  const house=new THREE.Group();scene.add(house);house.position.set(-4,.0,-3);
  const h=new THREE.Mesh(new THREE.BoxGeometry(2.4,1.8,1.8),mat(0xf3d39a));h.position.y=.9;house.add(h);
  const roof=new THREE.Mesh(new THREE.ConeGeometry(1.9,.95,4),mat(0xb84e3d));roof.position.y=2.25;roof.rotation.y=Math.PI/4;house.add(roof);
  const treeMat=mat(0x34784b),trunkMat=mat(0x805238);
  for(const [x,z] of [[-5,-1],[5,-2],[-5,-7],[5,-8]]){
    const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.12,.18,1.45,8),trunkMat);trunk.position.set(x,.72,z);scene.add(trunk);
    for(let j=0;j<3;j++){const crown=new THREE.Mesh(new THREE.SphereGeometry(.72,12,10),treeMat);crown.position.set(x+(j-1)*.28,1.55+j*.2,z);scene.add(crown);}
  }
  const sunBall=new THREE.Mesh(new THREE.SphereGeometry(.55,16,12),basic(0xffdf8a));sunBall.position.set(4.8,5.6,-9);scene.add(sunBall);
  const cloudMat=basic(0xffffff);
  for(const [x,y,z] of [[-3,5,-6],[1,5.8,-8],[5,4.9,-8]])for(let j=0;j<3;j++){const c=new THREE.Mesh(new THREE.SphereGeometry(.4,10,8),cloudMat);c.scale.set(1.25,.65,.7);c.position.set(x+(j-1)*.4,y+(j===1?.12:0),z);scene.add(c);}
  const mesh=(g,m,p,x,y,z)=>{const o=new THREE.Mesh(g,m);o.position.set(x,y,z);p.add(o);return o;};
  const makeCat=()=>{
    const root=new THREE.Group();scene.add(root);root.position.set(-.9,0,.1);
    const grey=mat(0x777d87),light=mat(0xf2eee8),pink=mat(0xe99a9d),dark=mat(0x28252a),eye=mat(0xf8d66b),black=mat(0x171717);
    const body=new THREE.Group();root.add(body);
    mesh(new THREE.SphereGeometry(.55,20,16),grey,body,0,1.0,0).scale.set(.82,1.15,.66);
    mesh(new THREE.SphereGeometry(.38,18,14),light,body,0,1.02,.43).scale.set(.78,1.12,.22);
    const head=new THREE.Group();head.position.set(0,2.08,.06);root.add(head);
    mesh(new THREE.SphereGeometry(.66,24,20),grey,head,0,0,0);
    for(const x of [-.42,.42]){
      const ear=mesh(new THREE.ConeGeometry(.25,.58,4),grey,head,x,.57,-.01);ear.rotation.z=x<0?.25:-.25;
      const inner=mesh(new THREE.ConeGeometry(.13,.34,4),pink,head,x,.55,.11);inner.rotation.z=x<0?.25:-.25;
      mesh(new THREE.SphereGeometry(.19,14,12),light,head,x,-.17,.53);
      mesh(new THREE.SphereGeometry(.105,12,10),eye,head,x*.58,.12,.58);
      mesh(new THREE.SphereGeometry(.052,10,8),black,head,x*.58,.12,.67);
      mesh(new THREE.SphereGeometry(.018,8,6),basic(0xffffff),head,x*.58-.02,.15,.705);
    }
    mesh(new THREE.SphereGeometry(.16,16,12),light,head,0,-.2,.55).scale.set(1.25,.72,.8);
    mesh(new THREE.SphereGeometry(.075,12,10),pink,head,0,-.13,.67);
    const mouth=mesh(new THREE.SphereGeometry(.13,12,10),dark,head,0,-.34,.61);mouth.scale.set(.8,.15,.3);
    for(const side of [-1,1]){
      for(let i=0;i<2;i++){
        const whisk=mesh(new THREE.CylinderGeometry(.012,.018,.48,6),light,head,side*(.48+i*.02),-.23-i*.08,.56);
        whisk.rotation.z=side*(Math.PI/2.7);
      }
      const brow=mesh(new THREE.BoxGeometry(.22,.055,.06),dark,head,side*.27,.31,.58);brow.rotation.z=side*.12;
    }
    // Signature curled moustache, built from small tapered cylinders.
    for(const side of [-1,1]){
      const m1=mesh(new THREE.ConeGeometry(.085,.35,8),dark,head,side*.19,-.25,.72);m1.rotation.z=side*Math.PI/2;
      const m2=mesh(new THREE.SphereGeometry(.075,10,8),dark,head,side*.34,-.21,.71);
    }
    const tailCurve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,.85,-.35),new THREE.Vector3(-.5,.8,-.65),new THREE.Vector3(-.65,1.25,-.7),new THREE.Vector3(-.4,1.55,-.65)]);
    mesh(new THREE.TubeGeometry(tailCurve,18,.075,8,false),grey,root,0,0,0);
    const arms=[],legs=[];
    for(const side of [-1,1]){
      const arm=new THREE.Group();arm.position.set(side*.42,1.42,0);root.add(arm);
      mesh(new THREE.CapsuleGeometry(.12,.42,3,7),grey,arm,0,-.24,.02);
      mesh(new THREE.SphereGeometry(.14,10,8),light,arm,0,-.48,.05);arms.push(arm);
      const leg=new THREE.Group();leg.position.set(side*.22,.55,0);root.add(leg);
      mesh(new THREE.CapsuleGeometry(.14,.42,3,7),grey,leg,0,-.2,0);
      mesh(new THREE.SphereGeometry(.2,12,8),light,leg,0,-.43,.14);legs.push(leg);
    }
    return {root,head,mouth,arms,legs};
  };
  const makeMouse=()=>{
    const root=new THREE.Group();scene.add(root);root.position.set(1.2,0,.05);root.scale.setScalar(.58);
    const brown=mat(0x9a633e),belly=mat(0xe8c79f),pink=mat(0xe99b9c),dark=mat(0x30241d),white=mat(0xffffff),orange=mat(0xe87532);
    mesh(new THREE.SphereGeometry(.43,18,14),brown,root,0,.83,0).scale.set(.82,1.15,.68);
    mesh(new THREE.SphereGeometry(.28,16,12),belly,root,0,.8,.37).scale.set(.85,1.1,.28);
    const cape=mesh(new THREE.ConeGeometry(.42,.75,4),orange,root,0,1.1,-.38);cape.rotation.x=-.2;cape.rotation.z=Math.PI;
    const head=new THREE.Group();head.position.set(0,1.72,.08);root.add(head);
    mesh(new THREE.SphereGeometry(.48,20,16),brown,head,0,0,0);
    for(const x of [-.34,.34]){
      mesh(new THREE.SphereGeometry(.24,16,12),brown,head,x,.34,-.02);
      mesh(new THREE.SphereGeometry(.16,14,10),pink,head,x,.35,.08);
      mesh(new THREE.SphereGeometry(.09,12,10),white,head,x*.55,.04,.42);
      mesh(new THREE.SphereGeometry(.045,10,8),dark,head,x*.55,.04,.49);
    }
    mesh(new THREE.SphereGeometry(.18,14,10),belly,head,0,-.17,.37);
    mesh(new THREE.SphereGeometry(.07,10,8),pink,head,0,-.1,.52);
    const mouth=mesh(new THREE.SphereGeometry(.09,10,8),dark,head,0,-.28,.45);mouth.scale.set(.8,.14,.3);
    const tailCurve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,.65,-.25),new THREE.Vector3(.35,.6,-.6),new THREE.Vector3(.7,.85,-.65),new THREE.Vector3(.85,1.1,-.5)]);
    mesh(new THREE.TubeGeometry(tailCurve,18,.035,7,false),pink,root,0,0,0);
    const arms=[],legs=[];
    for(const side of [-1,1]){
      const arm=new THREE.Group();arm.position.set(side*.3,1.05,0);root.add(arm);
      mesh(new THREE.CapsuleGeometry(.075,.34,3,7),brown,arm,0,-.18,0);arms.push(arm);
      const leg=new THREE.Group();leg.position.set(side*.16,.48,0);root.add(leg);
      mesh(new THREE.CapsuleGeometry(.09,.32,3,7),brown,leg,0,-.16,0);
      mesh(new THREE.SphereGeometry(.12,10,8),pink,leg,0,-.34,.08);legs.push(leg);
    }
    return {root,head,mouth,arms,legs};
  };
  const cat=makeCat(),mouse=makeMouse();
  let raf=0,start=0;
  const animate=now=>{
    if(!start)start=now;const t=(now-start)/1000;
    const running=(t<6)||(t>14&&t<21); const boxing=t>=7&&t<14; const victory=t>=22;
    cat.root.position.x=-.9+Math.sin(t*.55)*.42;
    cat.root.position.y=running?Math.abs(Math.sin(t*8))*.09:(t>21?Math.abs(Math.sin(t*3))*.08:0);
    cat.root.rotation.y=t>7&&t<14?.28:Math.sin(t*.5)*.06;
    cat.head.rotation.z=Math.sin(t*2.2)*.045;
    cat.mouth.scale.y=.15+(t>2&&t<26?Math.abs(Math.sin(t*7))*.42:.03);
    cat.legs[0].rotation.x=running?Math.sin(t*8)*.62:0;cat.legs[1].rotation.x=running?-Math.sin(t*8)*.62:0;
    cat.arms[0].rotation.x=running?-Math.sin(t*8)*.42:(boxing?-.95+Math.sin(t*9)*.32:(victory?-.9:Math.sin(t*2)*.18));
    cat.arms[1].rotation.x=running?Math.sin(t*8)*.42:(boxing?-.85-Math.sin(t*9)*.32:(victory?-.95:-.18));
    mouse.root.position.x=1.25+Math.sin(t*.72+1)*.28;
    mouse.root.position.y=(t>9&&t<14?Math.abs(Math.sin(t*7))*.28:Math.abs(Math.sin(t*2.8))*.045);
    mouse.root.rotation.y=t>9&&t<14?-.35:Math.sin(t*1.6)*.1;
    mouse.head.rotation.z=Math.sin(t*3)*.06;
    mouse.mouth.scale.y=.14+(t>4&&t<28?Math.abs(Math.sin(t*8+1))*.38:.02);
    mouse.legs[0].rotation.x=running?Math.sin(t*8+1)*.5:0;mouse.legs[1].rotation.x=running?-Math.sin(t*8+1)*.5:0;
    mouse.arms[0].rotation.z=boxing?.85+Math.sin(t*10)*.38:(victory?.95:Math.sin(t*3)*.22);
    mouse.arms[1].rotation.z=victory?-.95:(boxing?-.8-Math.sin(t*10)*.3:Math.sin(t*3+1)*.22);
    renderer.render(scene,camera);raf=requestAnimationFrame(animate);
  };
  raf=requestAnimationFrame(animate);
  return {renderer,canvas:renderer.domElement,stop(){cancelAnimationFrame(raf);renderer.dispose();scene.traverse(o=>{o.geometry?.dispose();if(o.material)(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>m.dispose());});}};
}
function App(){
 const host=useRef(null),scene=useRef(null),[busy,setBusy]=useState(false),[sceneReady,setSceneReady]=useState(false),[status,setStatus]=useState("30 सेकंड का 3D वीडियो टेस्ट तैयार है।");
 useEffect(()=>{try{if(host.current){scene.current=buildScene(host.current);setSceneReady(true);setStatus("3D किरदार तैयार हैं। वीडियो बनाना शुरू हो सकता है।");}}catch(e){setStatus("फोन में 3D WebGL उपलब्ध नहीं: "+e.message);}return()=>scene.current?.stop();},[]);
 useEffect(()=>{if(sceneReady&&new URLSearchParams(window.location.search).get("embedded")==="1"&&!busy){create();}},[sceneReady]);
 async function create(){
  if(!scene.current)return;
  setBusy(true);
  try{
   setStatus("चरण 1/3: बागड़बिल्ला और मूषक की 30 सेकंड 3D रिकॉर्डिंग…");
   const stream=scene.current.canvas.captureStream(24);
   const mime=MediaRecorder.isTypeSupported("video/webm;codecs=vp8")?"video/webm;codecs=vp8":"video/webm";
   const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:1200000});
   const chunks=[];recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
   const stopped=new Promise((resolve,reject)=>{recorder.onstop=resolve;recorder.onerror=()=>reject(new Error("3D रिकॉर्डिंग रुक गई।"));});
   recorder.start(1000);await wait(30000);recorder.stop();await stopped;stream.getTracks().forEach(t=>t.stop());
   const webm=new Blob(chunks,{type:"video/webm"});
   if(webm.size<20000)throw new Error("फोन से 3D रिकॉर्डिंग नहीं मिली।");
   setStatus("चरण 2/3: साफ हिंदी आवाज़ तैयार हो रही है…");
   const voice=await makeVoice();
   setStatus("चरण 3/3: 3D वीडियो और हिंदी आवाज़ से MP4 बन रही है…");
   const videoData="data:video/webm;base64,"+await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(",")[1]);r.onerror=reject;r.readAsDataURL(webm);});
   const response=await fetch(API+"/api/render-3d-mp4",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({video:videoData,narration:voice})});
   if(!response.ok){let d={};try{d=await response.json();}catch{}throw new Error(d.error||"सर्वर MP4 नहीं बना पाया।");}
   const mp4=await response.blob();if(mp4.size<50000||mp4.type!=="video/mp4")throw new Error("सही MP4 फ़ाइल नहीं मिली।");
   if(window.parent && window.parent !== window){ window.parent.postMessage({type:"international-3d-mp4",blob:mp4},window.location.origin); setStatus("🎉 3D MP4 मुख्य ऐप को भेज दी गई है। Library में सेव हो रही है…"); }
   else { const url=URL.createObjectURL(mp4);const a=document.createElement("a");a.href=url;a.download="international-3d-cartoon-test.mp4";a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);setStatus("🎉 30 सेकंड की 3D हिंदी MP4 तैयार है और डाउनलोड शुरू हो गया है।"); }
  }catch(e){
   const message=e.message||"अज्ञात समस्या";
   setStatus("वीडियो नहीं बन पाई: "+message);
   if(window.parent&&window.parent!==window){
    window.parent.postMessage({type:"international-3d-error",message},window.location.origin);
   }
  }
  finally{setBusy(false);}
 }
 return <main style={{maxWidth:760,margin:"auto",padding:16,color:"#fff",fontFamily:"system-ui"}}>
 <a href="/editor.html" style={{color:"#ffd36c"}}>← मुख्य वीडियो मेकर</a><h2>🎭 बागड़बिल्ला–मूषक 3D कार्टून</h2>
 <p style={{color:"#b9c6dc"}}>इसमें बागड़बिल्ला बिल्ली और मूषक चूहा गाँव में दौड़ेंगे, बात करेंगे और मजेदार हरकतें करेंगे। यह 30 सेकंड की बिल्ट-इन 3D एनिमेशन है; बाहरी AI video model नहीं।</p>
 <div ref={host} style={{width:"100%",aspectRatio:"9/16",maxWidth:360,margin:"0 auto",borderRadius:14,overflow:"hidden",border:"1px solid #43516b"}}/>
 <p style={{color:"#ffe1a0",lineHeight:1.6}}>{status}</p>
 <button disabled={busy||!scene.current} onClick={create} style={{width:"100%",padding:15,borderRadius:12,border:0,background:busy?"#596579":"#16a085",color:"#fff",fontSize:16,fontWeight:800}}>{busy?"कृपया प्रतीक्षा करें…":"🎬 30 सेकंड की 3D MP4 बनाएं"}</button>
 <p style={{fontSize:12,color:"#9eacc3"}}>वीडियो 360×640 (9:16) में बनता है। यह फोन पर चलने वाला 3D रेंडर बैकअप है। यह बाहरी AI वीडियो नहीं है और सटीक लिप-सिंक नहीं करता।</p>
 </main>;
}
createRoot(document.getElementById("root")).render(<App/>);
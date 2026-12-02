import puppeteer from 'puppeteer-core'; import fs from 'fs'; import path from 'path';
const L='/tmp/libs/node_modules/', LH='/tmp/libs/';
const only=(process.env.ONLY||'hls,dash,dash5,shaka,videojs,plyr,jw,yt').split(',');
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',pipe:true,enableExtensions:[process.env.EXT],args:['--no-sandbox','--autoplay-policy=no-user-gesture-required'],defaultViewport:{width:1280,height:900}});
let fails=0; const ok=(n,c,x='')=>{console.log(c?'ok  ':'FAIL',n,x);if(!c)fails++};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const files={'/lib/hls.js':L+'hls.js/dist/hls.min.js','/lib/dash.js':L+'dashjs/dist/dash.all.min.js','/lib/dash5.js':'/tmp/libs5/node_modules/dashjs/dist/modern/umd/dash.all.min.js','/lib/shaka.js':L+'shaka-player/dist/shaka-player.compiled.js','/lib/vjs.js':L+'video.js/dist/video.min.js','/lib/vjs.css':L+'video.js/dist/video-js.min.css','/lib/plyr.js':L+'plyr/dist/plyr.min.js'};
const ct=(f)=>f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':f.endsWith('.m3u8')?'application/vnd.apple.mpegurl':f.endsWith('.mpd')?'application/dash+xml':f.endsWith('.ts')?'video/mp2t':f.endsWith('.webm')?'video/webm':f.endsWith('.m4s')||f.endsWith('.mp4')?'video/mp4':'application/octet-stream';
const PAGES={
 hls:`<video id="v" muted autoplay width="480"></video><script src="/lib/hls.js"></script><script>window.hls=new Hls();hls.loadSource('/hls/master2.m3u8');hls.attachMedia(document.getElementById('v'));</script>`,
 dash:`<video id="v" muted autoplay width="480"></video><script src="/lib/dash.js"></script><script>window.player=dashjs.MediaPlayer().create();player.initialize(document.getElementById('v'),'/dash/manifest.mpd',true);</script>`,
 dash5:`<video id="v" muted autoplay width="480"></video><script src="/lib/dash5.js"></script><script>window.player=dashjs.MediaPlayer().create();player.initialize(document.getElementById('v'),'/dash/manifest.mpd',true);</script>`,
 shaka:`<video id="v" muted autoplay width="480"></video><script src="/lib/shaka.js"></script><script>(async()=>{shaka.polyfill.installAll();window.player=new shaka.Player();await player.attach(document.getElementById('v'));await player.load('/dash/manifest.mpd');})();</script>`,
 videojs:`<link rel="stylesheet" href="/lib/vjs.css"><video id="v" class="video-js" muted autoplay width="480" height="270"></video><script src="/lib/vjs.js"></script><script>window.vp=videojs('v',{muted:true,autoplay:true,sources:[{src:'/hls/master.m3u8',type:'application/x-mpegURL'}]});</script>`,
 plyr:`<video id="v" muted autoplay width="480"><source src="/r720.webm" type="video/webm" size="720"><source src="/r480.webm" type="video/webm" size="480"><source src="/r240.webm" type="video/webm" size="240"></video><script src="/lib/plyr.js"></script><script>window.pl=new Plyr('#v',{muted:true,quality:{default:720,options:[720,480,240]}});</script>`,
 jw:`<video id="v" muted autoplay width="480" src="/r720.webm"></video><script>(function(){let q=0;const L=[{label:'Auto'},{label:'720p',height:720},{label:'480p',height:480}];window.__jwset=null;window.jwplayer=()=>({getQualityLevels:()=>L,getCurrentQuality:()=>q,setCurrentQuality:(i)=>{q=i;window.__jwset=i}});})();</script>`,
 yt:`<video id="v" muted autoplay width="480" src="/r720.webm"></video><div id="movie_player"></div><script>const p=document.getElementById('movie_player');p.q='hd720';p.getAvailableQualityLevels=()=>['hd1080','hd720','large','medium','small','tiny'];p.getPlaybackQuality=()=>p.q;p.setPlaybackQualityRange=(a,c)=>{window.__q=a;if(a)p.q=a};p.setPlaybackQuality=(a)=>{p.q=a};</script>`,
};
const STATE={ // read the player's real state from the page
 hls:()=>({h:hls.levels[hls.currentLevel]?.height,auto:hls.autoLevelEnabled}),
 dash5:()=>{const r=player.getCurrentRepresentationForType('video');return {h:r.height,auto:player.getSettings().streaming.abr.autoSwitchBitrate.video}},
 dash:()=>({h:player.getBitrateInfoListFor('video')[player.getQualityFor('video')].height,auto:player.getSettings().streaming.abr.autoSwitchBitrate.video}),
 shaka:()=>({h:player.getVariantTracks().find(t=>t.active).height,auto:player.getConfiguration().abr.enabled}),
 videojs:()=>{const q=vp.qualityLevels();return {h:q[q.selectedIndex]?.height,auto:[...Array(q.length).keys()].every(i=>q[i].enabled)}},
 plyr:()=>({h:pl.quality,vh:document.querySelector('video').videoHeight}),
 jw:()=>({i:window.__jwset}),
 yt:()=>({q:window.__q}),
};
const EXPECT={hls:[720,480,240],dash:[720,480,240],dash5:[720,480,240],shaka:[720,480,240],videojs:[720,480,240],plyr:[720,480,240],jw:[720,480],yt:[1080,720,480,360,240,144]};
async function mk(kind){
 const p=await b.newPage(); await p.setRequestInterception(true);
 p.on('request',r=>{const u=new URL(r.url());
  if(u.hostname==='elabakra.com'){
   let f=files[u.pathname]; if(!f&&u.pathname.startsWith('/hls/'))f=LH+'hls/'+u.pathname.slice(5); if(!f&&u.pathname.startsWith('/dash/'))f=LH+'dash/'+u.pathname.slice(6);
   if(!f&&/^\/r\d+\.webm$/.test(u.pathname))f='/tmp/pt'+u.pathname;
   if(f&&fs.existsSync(f))return r.respond({status:200,contentType:ct(f),headers:{'access-control-allow-origin':'*'},body:fs.readFileSync(f)});
   return r.respond({status:200,contentType:'text/html; charset=utf-8',body:`<html><head><meta charset="utf-8"></head><body>${PAGES[kind]}</body></html>`});}
  r.continue()});
 p.on('pageerror',e=>{if(process.env.V)console.log('pageerror',kind,String(e).slice(0,120))});
 return p}
const swT=null;
let sw,id;
for(const kind of only){
 console.log('---',kind);
 const p=await mk(kind); await p.goto('https://elabakra.com/course/63',{waitUntil:'load'}); await sleep(kind==='shaka'||kind==='videojs'||kind==='dash'||kind==='dash5'?6000:4500);
 if(!sw){sw=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));id=new URL(sw.url()).host;}
 const tid=await (await sw.worker()).evaluate(async()=>{const t=await chrome.tabs.query({url:'https://elabakra.com/*'});return t.at(-1).id});
 if(process.env.DBG)console.log('DBG',JSON.stringify(await p.evaluate(()=>({d:typeof dashjs,pl:typeof window.player,m:window.player&&Object.getOwnPropertyNames(Object.getPrototypeOf(window.player)).filter(k=>/Representation|Quality|Bitrate/.test(k)),reps:(()=>{const r=window.player.getRepresentationsByType('video')[0];return Object.keys(r).filter(k=>!/adaptation/.test(k)).map(k=>k+'='+(typeof r[k]==='object'?'obj':r[k])).join(',')})(),cur:JSON.stringify(window.player.getCurrentRepresentationForType('video')||null).slice(0,200),probe:JSON.stringify(window.__subexPlayerProbe&&window.__subexPlayerProbe()),gv:(()=>{try{return window.player.getVideoElement()===document.getElementById('v')}catch(e){return String(e)}})(),isd:typeof window.player.setRepresentationForTypeById}))));
 const pp=await b.newPage(); await pp.setViewport({width:420,height:1100});
 await pp.goto(`chrome-extension://${id}/ui/panel/panel.html?tab=${tid}`); await sleep(2500);
 const names=await pp.$$eval('#pc-quality .seg-b',e=>e.map(x=>x.textContent));
 const note=await pp.$eval('#pc-quality-note',e=>e.textContent);
 const exp=EXPECT[kind].map(h=>h+'p');
 ok(kind+': levels listed', exp.every(x=>names.some(n=>n.startsWith(x)))&&names.includes('تلقائي'), names.join()+' | '+note.slice(0,60));
 if(kind==='hls'){ const n480=names.filter(x=>x.startsWith('480p')); ok('hls: every level listed (two 480p variants, bitrate shown)', n480.length===2&&n480.every(x=>x.includes('M')), names.join()); }
 if(kind==='hls'){ names.splice(0,names.length,...names.map(x=>x)); }
 if(names.some(x=>x.startsWith('480p'))){
  await pp.evaluate(()=>{[...document.querySelectorAll('#pc-quality .seg-b')].find(b=>b.textContent.startsWith('480p')).click()}); await sleep(3500);
  const st=await p.evaluate(STATE[kind]);
  const good={hls:st.h===480&&!st.auto,dash:st.h===480&&!st.auto,dash5:st.h===480&&!st.auto,shaka:st.h===480&&!st.auto,videojs:st.h===480&&!st.auto,plyr:st.vh===480,jw:st.i===2,yt:st.q==='large'}[kind];
  ok(kind+': request reached player', good, JSON.stringify(st));
  const note2=await pp.$eval('#pc-quality-note',e=>e.textContent);
  ok(kind+': actual quality shown', note2.includes('480p'), note2.slice(0,80));
  if(kind==='hls'||kind==='dash'||kind==='dash5'){ await p.reload({waitUntil:'load'}); await sleep(6500); const sp=await p.evaluate(STATE[kind]); ok(kind+': saved quality re-applied after reload', sp.h===480&&!sp.auto, JSON.stringify(sp)); }
  if(!['plyr','jw','yt'].includes(kind)){
   await pp.evaluate(()=>{[...document.querySelectorAll('#pc-quality .seg-b')].find(b=>b.textContent==='تلقائي').click()}); await sleep(3000);
   const st2=await p.evaluate(STATE[kind]); ok(kind+': auto restored', st2.auto===true, JSON.stringify(st2));
  }
  if(kind==='hls') await pp.screenshot({path:'/tmp/pt/v_q_hls.png'});
 }
 // الإغلاق قد يتزامن مع تنقل جارٍ بعد reload؛ فشل الإغلاق لا يفشل الاختبار
 try { await pp.close(); } catch {}
 try { await p.close(); } catch {}
 // wipe prefs so adapters do not influence each other
 try { await (await sw.worker()).evaluate(()=>chrome.storage.local.remove('playerPrefs')); } catch {}
}
try { await b.close(); } catch {} console.log(fails?'FAILURES '+fails:'ALL OK'); process.exit(fails?1:0);

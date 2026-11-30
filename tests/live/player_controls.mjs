import puppeteer from 'puppeteer-core'; import fs from 'fs';
const VID=fs.readFileSync('/tmp/pt/v.webm');
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',pipe:true,enableExtensions:[process.env.EXT],args:['--no-sandbox','--autoplay-policy=no-user-gesture-required'],defaultViewport:{width:1280,height:900}});
let fails=0; const ok=(n,c,x='')=>{console.log(c?'ok  ':'FAIL',n,x);if(!c)fails++};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const page=(extra='')=>`<html><head><meta charset="utf-8"><title>درس</title></head><body><h1>درس</h1><video id="v" src="/v.webm" loop muted width="320" controls></video>${extra}</body></html>`;
const YT=`<div id="movie_player"></div><script>const p=document.getElementById('movie_player');p.q='large';p.getAvailableQualityLevels=()=>['hd1080','hd720','large','medium','small','tiny'];p.getPlaybackQuality=()=>p.q;p.setPlaybackQualityRange=(a,c)=>{window.__q=a;if(a)p.q=a};p.setPlaybackQuality=(a)=>{p.q=a};</script>`;
async function mk(){
 const p=await b.newPage(); await p.setRequestInterception(true);
 p.on('request',r=>{const u=new URL(r.url());
  if(u.pathname==='/v.webm'&&(u.hostname.endsWith('elabakra.com')||u.hostname.endsWith('ibnalazhar.com')||u.hostname.endsWith('youtube.com')||u.hostname==='cdn.other.test'))return r.respond({status:200,contentType:'video/webm',headers:{'access-control-allow-origin':'*','accept-ranges':'none'},body:VID});
  if(u.hostname.endsWith('elabakra.com')||u.hostname.endsWith('ibnalazhar.com'))return r.respond({status:200,contentType:'text/html; charset=utf-8',body:u.pathname==='/xo'?page().replace('/v.webm','https://cdn.other.test/v.webm'):page()});
  if(u.hostname.endsWith('youtube.com')&&!u.pathname.includes('api'))return r.respond({status:200,contentType:'text/html; charset=utf-8',body:page(YT)});
  r.continue()});
 return p}
const p=await mk();
const cdp=await p.createCDPSession(); await cdp.send('WebAudio.enable'); const nodes=[]; const ctxs=[];
cdp.on('WebAudio.contextCreated',e=>ctxs.push(e.context.contextId)); cdp.on('WebAudio.audioNodeCreated',e=>nodes.push(e.node.nodeType));
await p.goto('https://elabakra.com/course/63',{waitUntil:'load'}); await sleep(1500);
ok('default: no pref -> speed untouched', await p.evaluate(()=>document.getElementById('v').playbackRate)===1);
ok('default: no AudioContext created', ctxs.length===0, String(ctxs.length));
await p.evaluate(()=>document.getElementById('v').play().catch(()=>{}));
await p.mouse.click(600,500); // user activation inside page
const sw=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));const id=new URL(sw.url()).host;
const tabIdOf=async(pat)=>await (await sw.worker()).evaluate(async(pat)=>{const t=await chrome.tabs.query({url:pat});return t[0].id},pat);
async function panel(pat){const tid=await tabIdOf(pat);const pp=await b.newPage();await pp.setViewport({width:420,height:1100});await pp.goto(`chrome-extension://${id}/ui/panel/panel.html?tab=${tid}`);await sleep(2200);return pp}
const seg=async(pp,sel,label)=>{await pp.evaluate((sel,label)=>{[...document.querySelectorAll(sel+' .seg-b')].find(b=>b.textContent.trim()===label).click()},sel,label);await sleep(900)};
const txt=(pp,s)=>pp.$eval(s,e=>e.textContent);
let pp=await panel('https://elabakra.com/*');
ok('card shows video', (await txt(pp,'#pc-status')).includes('فيديو مكتشف'), await txt(pp,'#pc-status'));
await seg(pp,'#pc-speed','\u200E2x'); await seg(pp,'#pc-boost','200%'); await sleep(1200);
ok('speed applied 2x', await p.evaluate(()=>document.getElementById('v').playbackRate)===2);
let note=await txt(pp,'#pc-boost-note'); ok('boost on', note.includes('200%')||note.includes('يعمل'), note);
const stat=await txt(pp,'#pc-status'); ok('status shows 2x', stat.includes('\u200E2x')||stat.includes('2'), stat);
await pp.evaluate(()=>{const n=document.querySelector('#pc-speed-num');n.value='1.76';n.dispatchEvent(new Event('input',{bubbles:true}));}); await sleep(1200);
ok('fine speed 1.76 applied', Math.abs(await p.evaluate(()=>document.getElementById('v').playbackRate)-1.76)<0.001, String(await p.evaluate(()=>document.getElementById('v').playbackRate)));
await pp.evaluate(()=>{const r=document.querySelector('#pc-speed-range');r.value='1.77';r.dispatchEvent(new Event('input',{bubbles:true}));}); await sleep(1200);
ok('fine speed via slider 1.77', Math.abs(await p.evaluate(()=>document.getElementById('v').playbackRate)-1.77)<0.001);
await pp.evaluate(()=>{const r=document.querySelector('#pc-boost-range');r.value='175';r.dispatchEvent(new Event('input',{bubbles:true}));}); await sleep(1500);
ok('fine boost 175%', (await txt(pp,'#pc-boost-note')).includes('175%'), await txt(pp,'#pc-boost-note'));
await seg(pp,'#pc-speed','\u200E2x'); await seg(pp,'#pc-boost','200%'); await sleep(800);
await pp.screenshot({path:'/tmp/pt/v_pc_panel.png'});
ok('graph has MediaElementSource+Gain+Compressor', ['MediaElementAudioSource','Gain','DynamicsCompressor'].every(t=>nodes.includes(t)), nodes.join());
// persistence after reload
await p.reload({waitUntil:'load'}); await sleep(1800);
ok('speed persists after reload', await p.evaluate(()=>document.getElementById('v').playbackRate)===2);
await p.mouse.click(600,500); await sleep(1500);
await pp.close(); pp=await panel('https://elabakra.com/*');
ok('boost re-applied after gesture', (await txt(pp,'#pc-boost-note')).includes('يعمل'), await txt(pp,'#pc-boost-note'));
// global scope -> other site
await seg(pp,'#pc-scope','كل المواقع'); await seg(pp,'#pc-speed','\u200E1.5x'); await pp.close();
const p2=await mk(); await p2.goto('https://ibnalazhar.com/x',{waitUntil:'load'}); await sleep(1800);
ok('global speed on other site', await p2.evaluate(()=>document.getElementById('v').playbackRate)===1.5);
await p.reload({waitUntil:'load'}); await sleep(1500);
ok('site pref wins over global', await p.evaluate(()=>document.getElementById('v').playbackRate)===2);
// cross-origin media: boost must be refused, not silence the video
await p.goto('https://elabakra.com/xo',{waitUntil:'load'}); await sleep(1500); await p.mouse.click(600,500); await sleep(1500);
pp=await panel('https://elabakra.com/*'); note=await txt(pp,'#pc-boost-note');
ok('cross-origin boost refused', note.includes('نطاق آخر'), note);
ok('speed still applied cross-origin', await p.evaluate(()=>document.getElementById('v').playbackRate)===2);
await pp.close();
// youtube quality bridge (mock player API)
const p3=await mk(); await p3.goto('https://www.youtube.com/watch?v=abc',{waitUntil:'load'}); await sleep(4500);
const pp3=await panel('https://www.youtube.com/watch*');
const qbtns=await pp3.$$eval('#pc-quality .seg-b',e=>e.map(x=>x.textContent));
ok('youtube quality options listed', qbtns.includes('720p')&&qbtns.includes('تلقائي'), qbtns.join());
await seg(pp3,'#pc-quality','720p'); await sleep(1500);
ok('quality request reached player', await p3.evaluate(()=>window.__q)==='hd720');
ok('actual quality shown', (await txt(pp3,'#pc-quality-note')).includes('720p'), await txt(pp3,'#pc-quality-note'));
await pp3.screenshot({path:'/tmp/pt/v_pc_yt.png'});
// html5 (non-youtube) quality: display only
pp=await panel('https://elabakra.com/*'); ok('html5 quality is display-only', (await txt(pp,'#pc-quality-note')).includes('لم يُكشف'), await txt(pp,'#pc-quality-note'));
// site resets speed on play / seek (Udemy-style, igrigorik/videospeed#238, #370): we restore the user's speed; a manual change outside lifecycle events is respected
await p.bringToFront();
await p.evaluate(()=>{const v=document.getElementById('v');v.playbackRate=1.5;});await sleep(300);
await pp.evaluate(()=>{const n=document.querySelector('#pc-speed-num');n.value='1.8';n.dispatchEvent(new Event('input',{bubbles:true}));}); await sleep(1200);
await p.evaluate(()=>{const v=document.getElementById('v');window.__nat=()=>{};v.addEventListener('play',()=>{v.playbackRate=1});v.addEventListener('seeked',()=>{v.playbackRate=1});v.pause();});await sleep(300);
await p.evaluate(()=>document.getElementById('v').play().catch(()=>{}));await sleep(1200);
ok('site reset on play is undone (1.8 restored)', Math.abs(await p.evaluate(()=>document.getElementById('v').playbackRate)-1.8)<0.001, String(await p.evaluate(()=>document.getElementById('v').playbackRate)));
await p.evaluate(()=>{document.getElementById('v').currentTime=0.5});await sleep(1200);
ok('site reset on seek is undone', Math.abs(await p.evaluate(()=>document.getElementById('v').playbackRate)-1.8)<0.001);
await sleep(1000);await p.evaluate(()=>{document.getElementById('v').playbackRate=1.25});await sleep(1500);
ok('manual change from the site UI (no lifecycle event) is respected', Math.abs(await p.evaluate(()=>document.getElementById('v').playbackRate)-1.25)<0.001, String(await p.evaluate(()=>document.getElementById('v').playbackRate)));
// reset
await b.close(); console.log(fails?'FAILURES '+fails:'ALL OK'); process.exit(fails?1:0);

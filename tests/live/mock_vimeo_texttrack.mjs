import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',pipe:true,enableExtensions:[process.env.EXT||'.'],args:['--no-sandbox'],defaultViewport:{width:1400,height:900}});
const p=await b.newPage();
await p.setRequestInterception(true);
const vtt='WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nمرحبا\n\n00:00:03.500 --> 00:00:06.000\nدرس جديد\n';
const m3u8='#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Arabic",LANGUAGE="ar",URI="sub.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000,SUBTITLES="s"\nv.m3u8\n';
const sub='#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nseg0.vtt\n#EXT-X-ENDLIST\n';
const mode=process.argv[2];
p.on('request',r=>{const u=r.url();
 if(u==='https://player.vimeo.com/video/1')return r.respond({status:200,contentType:'text/html',body:mode==='tt'?`<html><body><video controls width=300></video><script>const v=document.querySelector('video');const t=v.addTextTrack('captions','عربي','ar');t.mode='hidden';t.addCue(new VTTCue(1,3,'مرحبا'));t.addCue(new VTTCue(3.5,6,'درس جديد'))</script></body></html>`:mode==='track'?`<html><body><video controls width=300><track kind=subtitles srclang=ar label=عربي src="/s.vtt" default></video></body></html>`:`<html><body><video controls width=300></video><script>fetch('/master.m3u8').then(r=>r.text()).then(t=>{const m=t.match(/URI="([^"]+)"/);return fetch('/'+m[1])}).then(r=>r.text())</script></body></html>`});
 if(u.endsWith('/s.vtt')||u.endsWith('/seg0.vtt'))return r.respond({status:200,contentType:'text/vtt',body:vtt});
 if(u.endsWith('/master.m3u8'))return r.respond({status:200,contentType:'application/vnd.apple.mpegurl',body:m3u8});
 if(u.endsWith('/sub.m3u8'))return r.respond({status:200,contentType:'application/vnd.apple.mpegurl',body:sub});
 if(u.startsWith('https://player.vimeo.com/'))return r.respond({status:200,contentType:'text/plain',body:''});
 r.continue()});
const swt=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));
const cdp=await swt.createCDPSession();await cdp.send('Fetch.enable',{patterns:[{urlPattern:'https://ibnalazhar.com/*'}]});
cdp.on('Fetch.requestPaused',async e=>{const u=e.request.url;let body='',ct='text/plain';
 if(u.endsWith('/s.vtt')||u.endsWith('/seg0.vtt')){body=vtt;ct='text/vtt'}else if(u.endsWith('/master.m3u8')){body=m3u8;ct='application/vnd.apple.mpegurl'}else if(u.endsWith('/sub.m3u8')){body=sub;ct='application/vnd.apple.mpegurl'}
 await cdp.send('Fetch.fulfillRequest',{requestId:e.requestId,responseCode:200,responseHeaders:[{name:'content-type',value:ct},{name:'access-control-allow-origin',value:'*'}],body:Buffer.from(body).toString('base64')})});
await p.goto('https://player.vimeo.com/video/1',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,5000));
console.log(mode,'BUBBLE',await p.evaluate(()=>{const x=document.querySelector('.subex-bubble');return x&&x.innerText.replace(/\n/g,' ')}));
const bt=await p.$('.subex-bubble'); if(bt) await bt.click();
await new Promise(r=>setTimeout(r,3000));
const fr=p.frames().find(f=>f.url().includes('panel.html'));
if(fr){const btn=await fr.$('[data-act="extract"]'); if(btn){await btn.click();await new Promise(r=>setTimeout(r,8000));}
console.log((await fr.evaluate(()=>document.body.innerText)).split('\n').filter(x=>x.trim()).slice(6,30).join(' | ').slice(0,700));}
await b.close();

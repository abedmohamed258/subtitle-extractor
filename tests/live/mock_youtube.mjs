import puppeteer from 'puppeteer-core';
const mode=process.argv[2]||'caps';
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',pipe:true,enableExtensions:[process.env.EXT||'.'],args:['--no-sandbox'],defaultViewport:{width:1400,height:900}});
const p=await b.newPage();
await p.setRequestInterception(true);
const vtt='WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nمرحبا بكم في الدرس الأول\n\n00:00:03.500 --> 00:00:06.000\nاليوم نشرح التيار الكهربي\n';
p.on('console',m=>console.log('PAGE',m.text().slice(0,200)));p.on('request',r=>{const u=r.url();
 if(u.startsWith('https://www.youtube.com/watch'))return r.respond({status:200,contentType:'text/html',body:`<!doctype html><html><body><h1>mock</h1><video width=300 height=200></video><script>setTimeout(()=>{window.ytInitialPlayerResponse={videoDetails:{videoId:'mock1'},captions:${mode==='caps'?`{playerCaptionsTracklistRenderer:{captionTracks:[{baseUrl:'https://www.youtube.com/api/timedtext?v=mock1&lang=ar',languageCode:'ar',kind:'asr'}]}}`:'undefined'}}},500)</script></body></html>`});
 if(u.startsWith('https://www.youtube.com/api/timedtext'))return r.respond({status:200,contentType:'text/vtt',headers:{'access-control-allow-origin':'*'},body:vtt});
 if(u.startsWith('https://www.youtube.com/'))return r.respond({status:200,contentType:'text/plain',body:''});
 r.continue()});
const sw=await (await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'))).worker();
sw.on&&0;
const swt=b.targets().find(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));
const cdp=await swt.createCDPSession();await cdp.send('Runtime.enable');await cdp.send('Log.enable');
cdp.on('Runtime.exceptionThrown',e=>console.log('SWEXC',JSON.stringify(e.exceptionDetails).slice(0,400)));
cdp.on('Runtime.consoleAPICalled',e=>console.log('SWLOG',e.type,JSON.stringify(e.args.map(a=>a.value||a.description)).slice(0,300)));
await p.goto('https://www.youtube.com/watch?v=mock1',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,6000));
const bub=await p.evaluate(()=>{const x=document.querySelector('.subex-bubble');return x?x.innerText.replace(/\n/g,' '):null});
console.log(mode,'BUBBLE',bub);
if(bub){await p.click('.subex-bubble');}else{ // open panel via message
}
await new Promise(r=>setTimeout(r,3000));
const fr=p.frames().find(f=>f.url().includes('panel.html'));
console.log('PANELFRAME',!!fr);
if(fr){console.log((await fr.evaluate(()=>document.body.innerText)).split('\n').filter(x=>x.trim()).slice(0,14).join(' | '));
 const btn=await fr.$('[data-act="extract"]'); if(btn){await btn.click();await new Promise(r=>setTimeout(r,15000));console.log("AFTER",(await fr.evaluate(()=>document.body.innerText)).split('\n').filter(x=>x.trim()).slice(0,40).join(' | ').slice(0,900));}}
await p.screenshot({path:`/tmp/pt/${mode}.png`});
await b.close();

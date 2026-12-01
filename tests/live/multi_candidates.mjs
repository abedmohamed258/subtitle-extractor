import puppeteer from 'puppeteer-core';
import https from 'https';import fs from 'fs';
const CERT='/tmp/cert',PORT=8443;
const SCEN0=process.env.SCEN||'one';
const html=`<html><head><meta charset="utf-8"><title>اتزان 1 - العباقرة</title></head><body><h1>اتزان 1</h1><script>
const urls=[];
if(${JSON.stringify(SCEN0)}==='one'){for(let i=0;i<60;i++)urls.push('https://www.youtube.com/api/timedtext/JeCtjbdAabI.'+(i%2?'ar':'en')+'.'+(i%3?'auto':'manual')+'.vtt?n='+i);}
else{for(let l=0;l<40;l++){const id=('L'+l).padEnd(11,'x').replace(/[^\\w-]/g,'x');for(let k=0;k<3;k++)urls.push('https://www.youtube.com/api/timedtext/'+id+'.ar.auto.vtt?k='+k);}}
(async()=>{for(const u of urls){try{await fetch(u).then(r=>r.text())}catch(e){}}})();
</script></body></html>`;
const srv=https.createServer({key:fs.readFileSync(CERT+'/k.pem'),cert:fs.readFileSync(CERT+'/c.pem')},(req,res)=>{const host=(req.headers.host||'').split(':')[0];
 const h={'access-control-allow-origin':'*'};
 if(host==='elabakra.com'){res.writeHead(200,{...h,'content-type':'text/html; charset=utf-8'});return res.end(html)}
 if(req.url.includes('timedtext')){res.writeHead(200,{...h,'content-type':'text/vtt'});return res.end('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nمرحبا\n')}
 res.writeHead(200,h);res.end('<html></html>')}).listen(PORT);
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',pipe:true,enableExtensions:[process.env.EXT],args:['--no-sandbox','--ignore-certificate-errors',`--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT}, MAP elabakra.com 127.0.0.1:${PORT}`],defaultViewport:{width:1280,height:900}});
let fails=0; const ok=(n,c,x='')=>{console.log(c?'ok  ':'FAIL',n,x);if(!c)fails++};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const VTT='WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nمرحبا\n';
const SCEN=process.env.SCEN||'one';
const page=`<html><head><meta charset="utf-8"><title>اتزان 1 - العباقرة</title></head><body><h1>اتزان 1</h1><script>
const urls=[];
if(${JSON.stringify(SCEN)}==='one'){for(let i=0;i<60;i++)urls.push('https://www.youtube.com/api/timedtext/JeCtjbdAabI.'+(i%2?'ar':'en')+'.'+(i%3?'auto':'manual')+'.vtt?n='+i);}
else{for(let l=0;l<40;l++){const id=('L'+l).padEnd(11,'x').replace(/[^\\w-]/g,'x');for(let k=0;k<3;k++)urls.push('https://www.youtube.com/api/timedtext/'+id+'.ar.auto.vtt?k='+k);}}
(async()=>{for(const u of urls){try{await fetch(u).then(r=>r.text())}catch(e){}}})();
</script></body></html>`;
const p=await b.newPage();
await p.goto('https://elabakra.com/course/63',{waitUntil:'load'}); await sleep(5000);
console.log('fetch test',await p.evaluate(()=>fetch('https://www.youtube.com/api/timedtext?v=abc&lang=ar').then(r=>r.status+' '+r.headers.get('content-type')).catch(e=>String(e))));await sleep(2000);
const sw=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));const id=new URL(sw.url()).host;
const tid=await (await sw.worker()).evaluate(async()=>{const t=await chrome.tabs.query({url:'https://elabakra.com/*'});return t[0].id});
const op=await b.newPage();await op.goto(`chrome-extension://${id}/ui/options/options.html`);const st=await op.evaluate((t)=>new Promise(r=>chrome.runtime.sendMessage({type:'get-status',tabId:t,_t:1},r)),tid);console.log('cands',(st.candidates||[]).length,JSON.stringify((st.candidates||[]).slice(0,2)).slice(0,400));
await sleep(3000);
const pp=await b.newPage(); await pp.setViewport({width:420,height:1400});
await pp.goto(`chrome-extension://${id}/ui/panel/panel.html?tab=${tid}`); await sleep(2500);
const total=await pp.$$eval('#candidate-list [data-act="extract"]',e=>e.length);
const visible=await pp.$$eval('#candidate-list > .cand [data-act="extract"]:not(.btn-ghost)',e=>e.length);
const alts=await pp.$$eval('#candidate-list details.alts > summary',e=>e.map(x=>x.textContent.trim()));
const titles=await pp.$$eval('#candidate-list > .cand .cand-title',e=>e.map(x=>x.textContent));
console.log(SCEN,'primary rows',visible,'alts',JSON.stringify(alts),'titles',JSON.stringify(titles.slice(0,3)));
if(SCEN==='one'){ ok('one video -> exactly one primary extract button', visible===1, String(visible)); ok('title is the page title', titles[0]==='اتزان 1 - العباقرة', titles[0]); ok('alternates collapsed', alts.some(a=>a.includes('مصادر أخرى')), alts.join()); }
else { ok('course: at most 5 primary rows before the fold', visible<=5&&visible>=1, String(visible)); ok('rest under collapsed more-videos', alts.some(a=>a.includes('فيديوهات أخرى')), alts.join()); ok('titles use platform+id (not the page title)', titles[0].startsWith('YouTube'), titles[0]); }
await pp.evaluate(()=>{document.querySelector("#more-tools").scrollIntoView()});await pp.screenshot({path:`/tmp/pt/v_many2_${SCEN}.png`});await pp.evaluate(()=>document.querySelector("#more-tools").open=true);await pp.evaluate(()=>document.querySelector("#more-tools").scrollIntoView());await pp.screenshot({path:"/tmp/pt/v_more_open.png"});
await b.close(); console.log(fails?'FAILURES':'ALL OK'); srv.close();process.exit(fails?1:0);

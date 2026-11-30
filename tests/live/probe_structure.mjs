import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',pipe:true,enableExtensions:[process.env.EXT],args:['--no-sandbox'],defaultViewport:{width:1280,height:900}});
const p=await b.newPage();
await p.setRequestInterception(true);
const SECRET='SECRETTOKEN9f8e7d6c5b4a3921abcdef';
const html=`<html><head><meta charset="utf-8"><title>اتزان - الكيمياء</title></head><body>
<div id="__nuxt"><header><span class="user">ahmed@example.com</span><input type="hidden" name="csrf" value="${SECRET}"></header>
<main><ul class="lessons-list" data-token="${SECRET}">
${[1,2,3,4,5].map(i=>`<li class="lesson-item" data-auth="${SECRET}"><a href="/lesson/${i}0000${i}?token=${SECRET}" class="lesson-link">الدرس ${i} (اتزان)</a><span class="dur">12:0${i}</span></li>`).join('')}
</ul></main>
<div class="modal-dialog" role="dialog" style="position:fixed;top:50px;left:50px;width:400px;height:300px;background:#eee"><div class="plyr"><iframe src="https://www.youtube.com/embed/JeCtjbdAabI?token=${SECRET}&origin=x" width="300" height="200"></iframe></div></div>
</div><script>window.__NUXT__={state:{token:"${SECRET}"}}</script></body></html>`;
p.on('request',r=>{const u=r.url();if(u.startsWith('https://elabakra.com/'))return r.respond({status:200,contentType:'text/html; charset=utf-8',body:html});
 if(u.includes('youtube.com'))return r.respond({status:200,contentType:'text/html',body:'<html></html>'});r.continue()});
await p.goto('https://elabakra.com/course/63',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,2500));
const sw=await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));const id=new URL(sw.url()).host;
const tabId=await (await sw.worker()).evaluate(async()=>{const t=await chrome.tabs.query({url:'https://elabakra.com/*'});return t[0].id});
const pp=await b.newPage();await pp.setViewport({width:420,height:900});
await pp.goto(`chrome-extension://${id}/ui/panel/panel.html?tab=${tabId}`);await new Promise(r=>setTimeout(r,2000));
await pp.evaluate(()=>{document.getElementById('more-tools').open=true});await pp.click('#btn-probe');await new Promise(r=>setTimeout(r,1500));
const out=await pp.$eval('#probe-out',e=>e.value);
console.log(out.length,'chars');
const ok=(n,c)=>console.log(c?'ok  ':'FAIL',n);
ok('no secret',!out.includes(SECRET)&&!out.includes('ahmed@'));
ok('list found',out.includes('lesson-item')&&out.includes('الدرس 3')&&/"count": 5/.test(out));
ok('href path sanitized',out.includes('elabakra.com/lesson/')&&!out.includes('token='));
ok('dialog iframe id',out.includes('youtube.com/embed/')&&out.includes('modal-dialog'));
ok('no data- attrs',!out.includes('data-auth'));
await pp.screenshot({path:'/tmp/pt/v_probe.png'});
console.log(out.slice(0,1500));
await b.close();process.exit(0);

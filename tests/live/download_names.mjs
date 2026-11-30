import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const EXT='/tmp/se/subtitle-extractor'; const DL='/tmp/pt/dl2'; fs.rmSync(DL,{recursive:true,force:true}); fs.mkdirSync(DL,{recursive:true});
fs.mkdirSync('/tmp/pt/ud_dl/Default',{recursive:true}); fs.writeFileSync('/tmp/pt/ud_dl/Default/Preferences',JSON.stringify({download:{default_directory:DL,prompt_for_download:false},savefile:{default_directory:DL}}));
const b = await puppeteer.launch({ userDataDir:'/tmp/pt/ud_dl', executablePath:'/usr/bin/google-chrome', headless:'new', pipe:true, enableExtensions:[EXT], args:['--no-sandbox'] });
const t = await b.waitForTarget(t=>t.type()==='service_worker'&&t.url().includes('chrome-extension'));
const id = new URL(t.url()).host;
const p = await b.newPage();
await p.goto(`chrome-extension://${id}/ui/options/options.html`);
for (const n of ['a.vtt','b.ipynb','c.json','d.md','e.srt','f.csv']) { const r=await p.evaluate(async(n)=>{const m=await import('../../background/jobs.js'); try{await m.downloadTextFile(n,'{}','application/octet-stream','كورس ١'); return 'ok'}catch(e){return String(e)}},n); console.log(n,r); }
await new Promise(r=>setTimeout(r,2500));
const walk=(d)=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(d+'/'+e.name):[d+'/'+e.name]);
console.log(walk(DL));
await b.close();

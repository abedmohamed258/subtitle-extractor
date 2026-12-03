import fs from 'node:fs'; import vm from 'node:vm';
const posted=[];
const win={URL,location:{origin:'https://www.youtube.com'},CustomEvent:class{constructor(t,o){this.detail=o.detail}},dispatchEvent:e=>{posted.push(JSON.parse(e.detail))},
 ytInitialPlayerResponse:{videoDetails:{videoId:'abc'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{baseUrl:'https://www.youtube.com/api/timedtext?v=abc&lang=ar',languageCode:'ar',kind:'asr'},{baseUrl:'https://evil.example/x',languageCode:'en'}]}}},
 fetch:async(u)=>({ok:true,text:async()=>'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nمرحبا\n',_u:u})};
win.setInterval=(...a)=>{const t=setInterval(...a);if(t&&t.unref)t.unref();return t;};win.clearInterval=clearInterval;win.addEventListener=()=>{};win.document={querySelector:()=>null};win.window=win; vm.createContext(win);
vm.runInContext(fs.readFileSync('content/yt_embed.js','utf8'),win);
await new Promise(r=>setTimeout(r,100));
console.log(JSON.stringify(posted.map(p=>({url:p.url,len:p.body.length}))));

import * as L from '/tmp/se/subtitle-extractor/core/library.js';
const cues=[{start:1,end:2,text:'الْعِلْمُ نُورٌ وأَحمد ذهب إلى المدرسة'},{start:3,end:4,text:'Mixed English قانون نيوتن الأول'}];
const e=[L.makeEntry({title:'درس: الحركة/السرعة?*"<>|',course:'فيزياء',cues,videoId:'a1'}),L.makeEntry({title:'x'.repeat(400),cues,videoId:'a2'}),L.makeEntry({title:'',cues,videoId:'a3'})];
for(const q of ['العلم','نور','احمد','الي المدرسه','newton','نيوتن الاول','أحمد']) console.log(q,L.searchEntries(e,q).length);
const z=L.libToZipFiles(e,{naming:'numbered'}).map(f=>f.name||f.path||JSON.stringify(Object.keys(f)));console.log(z.map(n=>n.length+':'+n.slice(0,60)));
const z2=L.libToZipFiles(e,{naming:'title'}).map(f=>f.name||f.path);console.log(z2.map(n=>n.length+':'+n.slice(0,60)));

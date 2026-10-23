(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms));
const cv=document.createElement('canvas');cv.width=cv.height=1;const cx=cv.getContext('2d',{willReadFrequently:true});
const rgba=c=>{cx.clearRect(0,0,1,1);cx.fillStyle='#000';cx.fillStyle=c;cx.fillRect(0,0,1,1);const d=cx.getImageData(0,0,1,1).data;return [d[0],d[1],d[2],d[3]/255]};
const lum=([r,g,b])=>{const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b)};
const blend=(f,b)=>[0,1,2].map(i=>f[i]*f[3]+b[i]*(1-f[3]));
const bgOf=el=>{let e=el;const layers=[];while(e){const c=rgba(getComputedStyle(e).backgroundColor);if(c[3]>0)layers.push(c);if(c[3]>=1)break;e=e.parentElement}let base=[255,255,255];if(!layers.length||layers[layers.length-1][3]<1){base=rgba(getComputedStyle(document.body).backgroundColor).slice(0,3)}for(let i=layers.length-1;i>=0;i--){base=blend(layers[i],base)}return base};
const vis=e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&s.opacity!=='0'};
const name=e=>(e.getAttribute('aria-label')||'')||(e.getAttribute('aria-labelledby')&&document.getElementById(e.getAttribute('aria-labelledby'))?.textContent)||(e.textContent||'').trim()||e.title||e.placeholder||(e.closest('label')?.textContent||'').trim();
const out={theme:document.body.classList.contains('theme-dark')?'dark':'light',win:window.innerWidth,tabs:{}};
await app.commands.executeCommandById('type-to-remember:open-dashboard');await wait(800);
for(const t of ['Overview','Practise','Queue','Random']){[...document.querySelectorAll('.ttr-dash-tabs button')].find(b=>b.textContent===t).click();await wait(2200);
 const root=document.querySelector('.ttr-dash-column');const r={};
 r.hiddenButShown=[...root.querySelectorAll('.ttr-hidden')].filter(e=>getComputedStyle(e).display!=='none').map(e=>e.className).slice(0,5);
 r.strayRowChildren=[...root.querySelectorAll('tr')].filter(tr=>[...tr.children].some(c=>!/^(TD|TH)$/.test(c.tagName))).length;
 r.unnamed=[...root.querySelectorAll('button,input,select')].filter(vis).filter(e=>!name(e)).map(e=>e.tagName+'.'+e.className).slice(0,6);
 const col=root.getBoundingClientRect();
 r.spill=[...root.querySelectorAll('*')].filter(vis).filter(e=>{const b=e.getBoundingClientRect();return b.right>col.right+2||b.left<col.left-2}).filter(e=>!e.closest('.ttr-table-wrap')&&!e.closest('.ttr-popover')&&!e.closest('.ttr-heat-scroll')&&!e.closest('.ttr-tree')).map(e=>e.tagName+'.'+String(e.className).slice(0,40)).slice(0,6);
 const fails=[];const seen=new Set();
 for(const e of root.querySelectorAll('*')){if(!vis(e))continue;const own=[...e.childNodes].filter(n=>n.nodeType===3&&n.textContent.trim()).map(n=>n.textContent.trim()).join(' ');if(!own)continue;const s=getComputedStyle(e);const bg=bgOf(e);const fgc=rgba(s.color);const op=parseFloat(s.opacity);const fg=blend([fgc[0],fgc[1],fgc[2],fgc[3]*op],bg);const L1=lum(fg),L2=lum(bg);const ratio=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);const size=parseFloat(s.fontSize);const need=(size>=24||(size>=18.66&&parseInt(s.fontWeight)>=700))?3:4.5;if(ratio<need){const k=own.slice(0,24)+'|'+ratio.toFixed(1);if(!seen.has(k)){seen.add(k);fails.push(`${own.slice(0,28)} (${ratio.toFixed(2)}:1, ${size}px, .${String(e.className).split(' ')[0]})`)}}}
 r.lowContrast=fails.slice(0,8);
 out.tabs[t]=r}
return JSON.stringify(out)})()

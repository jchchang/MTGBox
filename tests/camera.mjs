// Live camera path, with Chromium fed a video of a real card in the frame.
import { chromium } from 'playwright-core';
import assert from 'node:assert';
import path from 'node:path';
const exe='/home/jchchang/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell';
const b=await chromium.launch({executablePath:exe,args:[
 '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',
 `--use-file-for-fake-video-capture=${path.resolve('test-results/card.mjpeg')}`]});
const ctx=await b.newContext({viewport:{width:390,height:844},permissions:['camera']});
const p=await ctx.newPage();
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto(process.env.MTGBOX_URL||'http://127.0.0.1:4173/',{waitUntil:'networkidle'});
await p.getByRole('button',{name:'Scan',exact:true}).last().click();
await p.getByRole('button',{name:'Start camera'}).click();
await p.waitForTimeout(3000);
console.log('video',await p.locator('video').evaluate(v=>[v.videoWidth,v.videoHeight,v.clientWidth,v.clientHeight]));
await p.screenshot({path:'test-results/camera-stage.png'});
for(let i=0;i<20;i++){await p.waitForTimeout(4000);
 const s=await p.locator('#pane-scan .scanstatus').innerText();
 console.log(i,s,'sheets',await p.locator('.sheet').count());
 if(await p.locator('.sheet .hero').count()) break;}
const body=await p.locator('.sheet').innerText();
assert.match(body,/Scanned Lightning Bolt/);
console.log('camera popup ok —',(body.match(/The camera read[^\n]*/) || [])[0]);
await p.screenshot({path:'test-results/camera.png'});
await b.close();

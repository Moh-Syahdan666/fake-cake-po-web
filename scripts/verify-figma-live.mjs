import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
try {
 const page=await browser.newPage({viewport:{width:412,height:920}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:5173',{waitUntil:'networkidle',timeout:30000});
 await page.locator('.customer-home').waitFor({timeout:20000});
 await page.getByRole('link',{name:'WhatsApp Fake Cake',exact:true}).waitFor();
 const contact=await page.getByRole('link',{name:'WhatsApp Fake Cake',exact:true}).getAttribute('href');
 assert.match(contact,/6285723191484/);
 assert.equal(await page.getByRole('link',{name:'Instagram Souffle Fake Cake'}).getAttribute('href'),'https://www.instagram.com/souffle_fakecake/');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await page.locator('header img,.hero img').evaluateAll(imgs=>imgs.every(i=>i.complete&&i.naturalWidth>0)),true);
 await page.screenshot({path:'docs/evidence/figma-live-local-412.png',fullPage:true});
 console.log(JSON.stringify({localPage:'passed',contact:'6285723191484',images:'loaded',overflow:false,errors}));
 assert.deepEqual(errors,[]);
 await page.goto('http://127.0.0.1:5173/#/admin');await page.getByRole('button',{name:/Masuk/}).waitFor();console.log('Admin login page loaded');
} finally {await browser.close();}

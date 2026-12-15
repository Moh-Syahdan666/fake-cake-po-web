import {it,expect} from 'vitest';
import {publicWebsite,reviewLinks} from '../src/lib/review-links';
const token='a'.repeat(64);
it('keeps localhost preview links out of customer WhatsApp messages',()=>{
  const links=reviewLinks(token,'','http://127.0.0.1:5173/#/admin');expect(links.share).toBeNull();expect(links.preview).toBe(`http://127.0.0.1:5173/#/ulasan/${token}`);
});
it('uses the configured public URL and keeps the token in a fragment',()=>{
  const links=reviewLinks(token,'https://fake-cake.pages.dev/','http://127.0.0.1:5173/#/admin');expect(links.share).toBe(`https://fake-cake.pages.dev/#/ulasan/${token}`);expect(new URL(links.share!).search).toBe('');
});
it('uses the deployed origin automatically',()=>expect(reviewLinks(token,'','https://cake.example/app/#/admin').share).toBe(`https://cake.example/app/#/ulasan/${token}`));
it('rejects private, credential-bearing and insecure URLs',()=>{
  for(const url of ['http://cake.example/','https://localhost/','https://192.168.1.2/','https://10.0.0.1/','https://user:pass@cake.example/','https://cake.example/?key=abc','https://cake.example/#fragment'])expect(publicWebsite(url)).toBeNull();
});

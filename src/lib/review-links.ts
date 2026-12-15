export function publicWebsite(value:string):string|null{
  try{
    const url=new URL(value.trim());const h=url.hostname.toLowerCase();
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||h==='localhost'||h.endsWith('.localhost')||h.endsWith('.local')||h==='[::1]'||/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h))return null;
    return url.origin+url.pathname.replace(/\/$/,'')+'/';
  }catch{return null;}
}
export function reviewLinks(token:string,website:string,currentURL:string){
  if(!/^[0-9a-f]{64}$/.test(token))throw new Error('TAUTAN_ULASAN_TIDAK_VALID');
  const current=new URL(currentURL);const fallback=current.origin+current.pathname.replace(/\/$/,'')+'/';
  const base=website.trim()?publicWebsite(website):publicWebsite(fallback);
  return {preview:`${base??fallback}#/ulasan/${token}`,share:base?`${base}#/ulasan/${token}`:null};
}

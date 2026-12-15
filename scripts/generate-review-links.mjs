import {readFile,writeFile} from 'node:fs/promises';
const source=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
const fn=name=>{const start=source.indexOf('create or replace function public.'+name+'(');const end=source.indexOf('end $$;',start);if(start<0||end<0)throw Error('Missing function '+name);return source.slice(start,end+7);};
const start=source.indexOf('create or replace view public.v_po_finance '),end=source.indexOf('\n-- ---------------------------------------------------------------------',start);
if(start<0||end<0)throw Error('Missing finance view');
const sql="-- Add the explicit received/completed status without rewriting existing orders.\nalter table public.orders drop constraint if exists orders_status_check;\nalter table public.orders add constraint orders_status_check check(status in ('baru','lunas','dimasak','diantar','selesai','dibatalkan'));\n"+fn('advance_status')+'\n'+fn('bulk_advance')+'\n'+source.slice(start,end)+'\n'+await readFile(new URL('../supabase/review-invitations.sql',import.meta.url),'utf8');
await writeFile(new URL('../supabase/review-links.sql',import.meta.url),sql);
console.log('Generated completion status and review-link installer.');

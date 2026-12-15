import {useEffect,useRef} from 'react';

export const navGroups = [
  { name: 'Operasional', pages: ['Ringkasan', 'Pesanan', 'Pengantaran', 'Scan Status', 'Cetak label', 'PO'] },
  { name: 'Dapur', pages: ['Bahan & belanja', 'Resep & stok'] },
  { name: 'Toko', pages: ['Keuangan', 'Ulasan', 'Menu & zona', 'Pengaturan'] },
] as const;
export type Tab = typeof navGroups[number]['pages'][number];

const shortcuts: readonly Tab[] = ['Ringkasan','Pesanan','Scan Status','Pengantaran'];
const paths: Record<Tab | 'Lainnya' | 'Tutup',string> = {
  Ringkasan:'M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z',
  'Scan Status':'M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M14 14h3v3h-3z M20 13v3 M13 21h4v-2 M20 20h1v1h-1',
  'Cetak label':'M6 8V3h12v5 M6 17H3V8h18v9h-3 M6 14h12v7H6z',
  Pesanan:'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6',
  Pengantaran:'M2 6h12v11H2z M14 9h4l4 4v4h-8 M5 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M16 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  PO:'M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18 M7 14h3',
  'Bahan & belanja':'M3 10h18l-2 10H5z M7 10l5-7 5 7 M9 14v3 M15 14v3',
  'Resep & stok':'M4 3h13a2 2 0 0 1 2 2v16H6a2 2 0 0 1-2-2z M4 17h15 M8 7h7 M8 11h5',
  Keuangan:'M3 7l14-4v4 M3 7h18v13H3z M21 11h-6v5h6 M17 13.5h.5',
  Ulasan:'M3 4h18v13H9l-6 4z M7 9h10 M7 12h6',
  'Menu & zona':'M12 22s8-8 8-13a8 8 0 1 0-16 0c0 5 8 13 8 13z M9 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  Pengaturan:'M3 6h6m5 0h7M3 12h11m5 0h2M3 18h2m5 0h11 M9 4h5v4H9z M14 10h5v4h-5z M5 16h5v4H5z',
  Lainnya:'M4 7h16 M4 12h16 M4 17h16',
  Tutup:'M6 6l12 12 M18 6L6 18',
};

function Icon({name}:{name:keyof typeof paths}) {
  return <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

export default function AdminNavigation({tab,busy,onSelect}:{tab:Tab;busy:boolean;onSelect:(page:Tab)=>void}) {
  const sheet=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const mobile=matchMedia('(max-width:760px)');
    const resize=()=>{if(!mobile.matches)sheet.current?.close();};
    mobile.addEventListener('change',resize);
    return ()=>mobile.removeEventListener('change',resize);
  },[]);
  function choose(page:Tab) {
    sheet.current?.close();
    onSelect(page);
    if(matchMedia('(max-width:760px)').matches)window.scrollTo(0,0);
  }
  function item(page:Tab) {
    return <button type="button" key={page} className={page==='Scan Status'?'scan-nav-button':undefined} aria-current={tab===page?'page':undefined}
      disabled={busy} onClick={()=>choose(page)}><Icon name={page}/><span>{page==='Scan Status'?'Scan':page}</span></button>;
  }
  return <>
    <nav className="admin-tabs" aria-label="Menu admin">
      {navGroups.map(group=><section key={group.name}><h2>{group.name}</h2>{group.pages.map(item)}</section>)}
    </nav>
    <nav className="admin-dock" aria-label="Halaman admin">
      {shortcuts.map(item)}
      <button type="button" disabled={busy} aria-haspopup="dialog" aria-controls="admin-more"
        className={shortcuts.includes(tab)?undefined:'contains-current'} onClick={()=>sheet.current?.showModal()}>
        <Icon name="Lainnya"/><span>Lainnya</span>
      </button>
    </nav>
    <dialog ref={sheet} id="admin-more" className="admin-sheet" aria-labelledby="admin-more-title"
      onClick={e=>{if(e.target===sheet.current)sheet.current?.close();}}>
      <div className="admin-sheet-body"><header><h2 id="admin-more-title">Menu lainnya</h2>
        <button type="button" aria-label="Tutup menu" onClick={()=>sheet.current?.close()}><Icon name="Tutup"/></button></header>
        {navGroups.map(group=><section key={group.name}><h3>{group.name}</h3><div>{group.pages.filter(page=>!shortcuts.includes(page)).map(item)}</div></section>)}
      </div>
    </dialog>
  </>;
}

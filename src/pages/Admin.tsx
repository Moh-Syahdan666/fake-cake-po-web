import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { configured, openAdminSession, closeAdminSession, requireDb, loadAdmin, rpc, upsert, saveRecipes, proofBucket } from '../lib/api';
import { money, friendlyError, downloadCsv, waLink } from '../lib/format';
import type { AdminData, Order, Status, RecipeInput, Menu, Zone } from '../lib/types';
import './admin.css';
import AdminNavigation, {type Tab} from './AdminNavigation';
import ReviewInvitation from '../components/ReviewInvitation';
import {publicWebsite} from '../lib/review-links';
import ScanStatus from './ScanStatus';
import OrderLabels from './OrderLabels';
import CourierAssignments from './CourierAssignments';
import ReviewsAdmin from './ReviewsAdmin';
import CakeOptionsAdmin, { CakeKitchenSummary, cakeSelectionText } from './CakeOptionsAdmin';

const statusNames: Record<Status, string> = { baru: 'Baru', lunas: 'Lunas', dimasak: 'Dimasak', diantar: 'Sedang diantar', selesai: 'Selesai', dibatalkan: 'Dibatalkan' };
const nextLabel: Partial<Record<Status, string>> = { baru: 'Tandai lunas' };
type Run = (work: () => Promise<unknown>, message?: string, refresh?: boolean) => Promise<boolean>;
class ValidationError extends Error {}
function adminError(e: unknown) {
  const message = e && typeof e === 'object' && 'message' in e ? String(e.message) : '';
  if (message.split(':')[0] === 'STOK_BERUBAH') return 'Stok bahan telah berubah sejak formulir dibuka. Muat ulang data, lalu masukkan kembali koreksi stok berdasarkan saldo terbaru. Perubahan belum disimpan.';
  return e instanceof ValidationError ? e.message : friendlyError(e);
}
function fields(e: FormEvent<HTMLFormElement>) { e.preventDefault(); return new FormData(e.currentTarget); }
function str(f: FormData, key: string) { return String(f.get(key) ?? '').trim(); }
function num(f: FormData, key: string) { const n = Number(f.get(key)); if (!Number.isFinite(n)) throw new ValidationError('Angka tidak valid.'); return n; }
const orderTime = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta',
});
function date(value: string) { return new Date(value).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }); }
function Label({ title, children }: { title: string; children: ReactNode }) { return <label className="field"><span>{title}</span>{children}</label>; }
function Empty({ children = 'Belum ada data untuk PO ini.' }: { children?: ReactNode }) { return <p className="muted admin-empty">{children}</p>; }
function Stat({ title, value }: { title: string; value: ReactNode }) { return <div className="card admin-stat"><span className="muted">{title}</span><strong>{value}</strong></div>; }
function itemText(order: Order, menus: Menu[], choices?: Pick<AdminData, 'glazes' | 'toppings'>) {
  const items = order.order_items.map(i => `${i.qty} × ${menus.find(m => m.id === i.menu_id)?.name ?? 'Menu arsip'}`).join(', ');
  return choices ? `${items} · ${cakeSelectionText(order, { ...choices, menus })}` : items;
}

export default function Admin() {
  const [user, setUser] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const authVersion = useRef(0);
  const verifiedUser = useRef<string | null>(null);
  const signedOut = useRef(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const adminDb = openAdminSession();
    if (!adminDb) { setChecking(false); setError('Koneksi belum diatur. Hubungi pengelola aplikasi.'); return; }
    let alive = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    async function verify(id: string | undefined, version: number) {
      if (!id) { if (alive && version === authVersion.current) { verifiedUser.current = null; setUser(null); setChecking(false); } return; }
      try {
        if (!await rpc<boolean>('is_admin', {}, adminDb)) throw new Error('BUKAN_ADMIN');
        if (alive && version === authVersion.current) { verifiedUser.current = id; setUser(id); setError(''); setChecking(false); }
      } catch (e) {
        if (alive && version === authVersion.current) { verifiedUser.current = null; setUser(null); setChecking(false); setError(friendlyError(e)); }
      }
    }
    // Keep the auth callback synchronous; database work runs after the auth lock is released.
    const { data: { subscription } } = adminDb.auth.onAuthStateChange((_event, session) => {
      const version = ++authVersion.current;
      if (signedOut.current) { verifiedUser.current = null; setUser(null); setChecking(false); return; }
      if (!session) { verifiedUser.current = null; setUser(null); setChecking(false); return; }
      if (session.user.id !== verifiedUser.current) { setUser(null); setChecking(true); }
      const timer = setTimeout(() => { timers.delete(timer); void verify(session.user.id, version); }, 0);
      timers.add(timer);
    });
    const version = ++authVersion.current;
    void adminDb.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) throw sessionError;
      return verify(data.session?.user.id, version);
    }).catch(e => { if (alive && version === authVersion.current) { setError(friendlyError(e)); setChecking(false); setUser(null); } });
    return () => { alive = false; mounted.current = false; ++authVersion.current; subscription.unsubscribe(); timers.forEach(clearTimeout); closeAdminSession(adminDb); };
  }, []);
  async function login(e: FormEvent<HTMLFormElement>) {
    const f = fields(e);
    if (lock.current) return;
    signedOut.current = false;
    lock.current = true; setBusy(true); setError('');
    const password = String(f.get('password') ?? '');
    e.currentTarget.reset();
    try { const result = await requireDb().auth.signInWithPassword({ email: str(f, 'email'), password }); if (result.error) throw result.error; }
    catch (e) { if (mounted.current) setError(friendlyError(e)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  async function logout() {
    if (lock.current) return;
    lock.current = true; signedOut.current = true; ++authVersion.current; verifiedUser.current = null; setUser(null); setBusy(true); setError('');
    try { const { error } = await requireDb().auth.signOut({ scope: 'local' }); if (error) throw error; }
    catch (e) { if (mounted.current) setError(`Data admin telah ditutup. Gagal keluar: ${friendlyError(e)}`); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  if (checking) return <main className="page admin-page"><p role="status">Memeriksa akses admin…</p></main>;
  if (user) return <AdminWorkspace key={user} onLogout={logout} />;
  return <main className="page admin-page"><section className="card admin-login stack"><p className="eyebrow">Fake Cake · ruang pengelola</p><h1>Masuk admin</h1><p className="muted">Gunakan akun pemilik yang sudah terdaftar.</p>{error && <p className="error" role="alert">{error}</p>}<form className="stack" onSubmit={login}><fieldset disabled={busy || !configured} className="stack"><Label title="Email"><input name="email" type="email" autoComplete="username" required /></Label><Label title="Kata sandi"><input name="password" type="password" autoComplete="current-password" required /></Label><button className="button" type="submit">{busy ? 'Memproses…' : 'Masuk'}</button></fieldset></form><a href="#/">Kembali ke halaman pemesanan</a></section></main>;
}

function AdminWorkspace({ onLogout }: { onLogout: () => Promise<void> }) {
  const [data, setData] = useState<AdminData | null>(null);
  const [poId, setPoId] = useState('');
  const [tab, setTab] = useState<Tab>('Ringkasan');
  const [orderFilter, setOrderFilter] = useState<Status | ''>('');
  function openPage(page: Tab, filter: Status | '' = '') {
    setOrderFilter(filter);
    setTab(page);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [revision, setRevision] = useState(0);
  const [stale, setStale] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const dirtyForms = useRef(new Set<string>());
  const reportDirty = useCallback((id: string, dirty: boolean) => {
    if (dirty) dirtyForms.current.add(id); else dirtyForms.current.delete(id);
  }, []);
  async function refresh() {
    const result = await loadAdmin();
    if (!alive.current) return;
    setData(result); setRevision(r => r + 1); setStale(false);
    setPoId(previous => result.pos.some(p => p.id === previous) ? previous : (result.pos.find(p => p.is_active)?.id ?? result.pos[0]?.id ?? ''));
  }
  const run: Run = async (work, message = '', reload = true) => {
    if (lock.current || !alive.current) return false;
    lock.current = true; setBusy(true); setError(''); setSuccess('');
    let written = false;
    try {
      await work(); written = true;
      if (reload) await refresh();
      if (alive.current) setSuccess(message);
      return true;
    } catch (e) {
      if (alive.current) {
        if (written && reload) setStale(true);
        setError(`${written && reload ? 'Tindakan berhasil, tetapi data terbaru belum termuat. Muat ulang sebelum bertindak lagi. ' : ''}${adminError(e)}`);
      }
      return false;
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  useEffect(() => { alive.current = true; void run(refresh, '', false); return () => { alive.current = false; }; }, []);
  const po = data?.pos.find(p => p.id === poId);
  const orders = data?.orders.filter(o => o.po_id === poId) ?? [];
  const active = orders.filter(o => o.status !== 'dibatalkan');
  const used = active.reduce((sum, o) => sum + o.order_items.reduce((n, i) => n + i.qty * i.quota_weight, 0), 0);
  const remaining = Math.max(0, (po?.quota ?? 0) - used);
  const pending = orders.filter(o => o.status === 'baru').length;
  const finance = data?.finance.find(f => f.po_id === poId);
  function exportOrders() {
    if (!data) return;
    downloadCsv('pesanan.csv', [['PO', 'Kode', 'Nama', 'WhatsApp', 'Zona', 'Alamat', 'Jam antar', 'Catatan', 'Status', 'Menu', 'Subtotal', 'Ongkir', 'Total'], ...orders.map(o => [po?.name ?? '', o.code, o.customer_name, o.wa, o.zone_name, o.address, o.delivery_slot, o.note ?? '', statusNames[o.status], itemText(o, data.menus, data), o.subtotal, o.shipping_fee, o.total])]);
  }
  return <main className="page admin-page"><header className="admin-header"><div><p className="eyebrow">Fake Cake · admin</p><h1>Kelola pre-order</h1></div><div className="row"><button className="button secondary" disabled={busy} onClick={() => void run(refresh, 'Data diperbarui.', false)}>Muat ulang</button><button className="button secondary" disabled={busy} onClick={() => { if (!dirtyForms.current.size || window.confirm('Masih ada draf resep yang belum disimpan. Keluar dan buang draf tersebut?')) void onLogout(); }}>Keluar</button></div></header>
    {error && <p className="error" role="alert">{error}</p>}{success && <p className="success" role="status">{success}</p>}{busy && <p role="status" className="notice">Memproses… tunggu sampai selesai.</p>}
    {!data ? <section className="card"><p>{busy ? 'Memuat data admin…' : 'Data belum dapat dimuat. Tekan Muat ulang untuk mencoba lagi.'}</p></section> : <>
      <div className="admin-layout">
        <AdminNavigation tab={tab} busy={busy} onSelect={openPage}/>
        <div className="admin-workarea">
          <div className="admin-context">
            <Label title="Sesi pre-order"><select value={poId} disabled={busy} onChange={e => setPoId(e.target.value)}>{!data.pos.length && <option value="">Belum ada PO</option>}{data.pos.map(p => <option key={p.id} value={p.id}>{p.name} · {p.finalized_at ? 'Final' : p.is_active ? 'Aktif' : 'Draf'}</option>)}</select></Label>
          </div>
      <fieldset className="admin-content stack" disabled={busy || stale} aria-busy={busy}><legend className="admin-sr">{tab}</legend>
      {tab === 'Ringkasan' && <><h2>Ringkasan {po?.name ?? 'PO'}</h2>{!po ? <Empty>Buat PO pertama di tab PO.</Empty> : <><section className="admin-inbox"><div><h3>Verifikasi pembayaran</h3><p>{pending ? `${pending} pesanan menunggu pemeriksaan bukti bayar.` : 'Semua bukti pembayaran sudah diperiksa.'}</p></div>{pending > 0 && <button type="button" onClick={() => openPage('Pesanan','baru')}>Periksa pesanan</button>}</section>
        <div className="admin-stats"><Stat title="Paket terpesan" value={`${used} / ${po.quota}`}/><Stat title="Sisa kuota" value={remaining}/><Stat title="Omzet menu terbayar" value={money(finance?.omzet_menu ?? 0)}/><Stat title="Ongkir terbayar" value={money(finance?.omzet_ongkir ?? 0)}/></div><section className="card"><h3>Jumlah yang disiapkan</h3>{data.menus.map(m => <p key={m.id}>{m.name}: <strong>{active.reduce((sum, o) => sum + o.order_items.filter(i => i.menu_id === m.id).reduce((n, i) => n + i.qty, 0), 0)} paket</strong></p>)}<p className="muted">Kebutuhan produksi mencakup pesanan baru, lunas, dimasak, diantar, dan selesai. Omzet hanya dari lunas ke atas.</p></section><CakeKitchenSummary data={data} orders={orders} poId={poId} /></>}</>}
      {tab === 'PO' && <><h2>Sesi pre-order</h2>{po && <section className="card stack"><h3>{po.name}</h3><p>{date(po.opens_at)} — {date(po.closes_at)}</p><p>{po.quota} paket · maks. {po.max_per_order} per order</p><p>Jam antar: {po.slots.join(', ')}</p><p className="badge">{po.finalized_at ? `Final · ${date(po.finalized_at)}` : po.is_active ? 'Aktif' : 'Draf'}</p>{!po.finalized_at && <div className="row"><button className="button" disabled={po.is_active || data.pos.some(p => p.is_active && p.id !== po.id)} onClick={() => void run(() => rpc('activate_po', { p_po: po.id }), 'PO diaktifkan.')}>Aktifkan PO</button><button className="button secondary" disabled={!po.is_active} onClick={() => { if (window.confirm('Tutup penerimaan pesanan untuk PO ini sekarang?')) void run(() => rpc('close_po_now', { p_po: po.id }), 'PO ditutup.'); }}>Tutup sekarang</button><button className="button danger" disabled={orders.some(o=>o.status!=='selesai'&&o.status!=='dibatalkan')} onClick={() => { if (window.confirm(`Finalisasi ${po.name}? Stok seluruh pesanan selain batal akan dikurangi sekali. Pesanan tidak dapat diubah setelah finalisasi.${orders.some(o => o.status === 'baru') ? ' Masih ada pesanan baru yang belum diverifikasi.' : ''}`)) void run(() => rpc('finalize_po', { p_po: po.id }), 'PO difinalisasi.'); }}>Finalisasi PO</button></div>}<p className="muted">Tandai seluruh pesanan Selesai sebelum finalisasi. Hanya satu PO aktif. Finalisasi PO sebelumnya sebelum mengaktifkan PO berikutnya.</p></section>}
        <form className="card stack" onSubmit={e => { const f = fields(e); void run(async () => { const opens = new Date(str(f, 'opens')); const closes = new Date(str(f, 'closes')); if (closes <= opens) throw new ValidationError('Jadwal tutup harus setelah jadwal buka.'); const slots = str(f, 'slots').split('\n').map(s => s.trim()).filter(Boolean); if (!slots.length) throw new ValidationError('Isi minimal satu jam antar.'); const id = await rpc<string>('create_po', { p_name: str(f, 'name'), p_opens_at: opens.toISOString(), p_closes_at: closes.toISOString(), p_quota: num(f, 'quota'), p_max_per_order: num(f, 'max'), p_slots: [...new Set(slots)] }); if (alive.current) setPoId(id); }, 'PO baru dibuat sebagai draf.'); }}><h3>Buat PO</h3><Label title="Nama PO"><input name="name" required maxLength={120} /></Label><div className="admin-grid"><Label title="Buka (waktu perangkat)"><input type="datetime-local" name="opens" required /></Label><Label title="Tutup (waktu perangkat)"><input type="datetime-local" name="closes" required /></Label><Label title="Kuota paket"><input type="number" name="quota" defaultValue={20} min={1} step={1} required /></Label><Label title="Maksimal paket per order"><input type="number" name="max" defaultValue={5} min={1} step={1} required /></Label></div><Label title="Jam antar (satu pilihan per baris)"><textarea name="slots" required rows={3} /></Label><button type="submit" className="button">Buat draf PO</button></form></>}
      {tab === 'Scan Status' && <ScanStatus onChanged={refresh}/>}
      {tab === 'Cetak label' && <OrderLabels orders={orders} data={data}/>}
      {tab === 'Pesanan' && <Orders key={poId} initialStatus={orderFilter} data={data} orders={orders} poId={poId} final={!!po?.finalized_at} run={run} exportOrders={exportOrders} />}
      {tab === 'Pengantaran' && <Delivery orders={orders} data={data} />}
      {tab === 'Bahan & belanja' && <Inventory key={poId} data={data} poId={poId} remaining={remaining} final={!!po?.finalized_at} run={run} />}
      <div className="stack" style={{ display: tab === 'Resep & stok' ? undefined : 'none' }} hidden={tab !== 'Resep & stok'}><Recipes data={data} run={run} onDirtyChange={reportDirty} /><CakeOptionsAdmin data={data} run={run} onDirtyChange={reportDirty} /></div>
      {tab === 'Keuangan' && <><h2>Keuangan {po?.name ?? 'PO'}</h2>{finance ? <><div className="admin-stats"><Stat title="Paket terjual (selain batal)" value={finance.paket_terjual} /><Stat title="Omzet menu terbayar" value={money(finance.omzet_menu)} /><Stat title="Ongkir terbayar" value={money(finance.omzet_ongkir)} /><Stat title="Pengeluaran" value={money(finance.pengeluaran)} /><Stat title="Laba bersih" value={money(finance.laba_bersih)} /></div><p className="muted">Omzet berasal dari pesanan lunas, dimasak, dan diantar. Ongkir ditampilkan terpisah. Belanja yang dicatat dengan biaya sudah masuk pengeluaran.</p><button className="button secondary" onClick={() => downloadCsv('keuangan.csv', [['PO', 'Paket terjual', 'Pesanan aktif', 'Pesanan terbayar', 'Omzet menu', 'Ongkir', 'Pengeluaran', 'Laba bersih'], [finance.name, finance.paket_terjual, finance.orders_active, finance.orders_paid, finance.omzet_menu, finance.omzet_ongkir, finance.pengeluaran, finance.laba_bersih], [], ['Rincian pengeluaran', 'Jumlah', 'Tanggal'], ...data.expenses.filter(x => x.po_id === poId).map(x => [x.description, x.amount, date(x.created_at)])])}>Ekspor keuangan CSV</button></> : <Empty />}
        <form className="card stack" onSubmit={e => { const f = fields(e); const form = e.currentTarget; void run(() => upsert('expenses', { po_id: poId, description: str(f, 'description'), amount: num(f, 'amount') }), 'Pengeluaran dicatat.').then(ok => { if (ok) form.reset(); }); }}><h3>Catat pengeluaran</h3><Label title="Keterangan"><input name="description" required maxLength={240} /></Label><Label title="Jumlah (Rp)"><input name="amount" type="number" min={1} step={1} required /></Label><button className="button" disabled={!poId || !!po?.finalized_at}>Catat pengeluaran</button><p className="muted">Jangan catat ulang biaya belanja yang sudah dimasukkan di Bahan & belanja.</p></form><section className="card stack"><h3>Pengeluaran PO ini</h3>{data.expenses.filter(x => x.po_id === poId).map(x => <div className="admin-line" key={x.id}><span>{x.description}<small className="muted">{date(x.created_at)}</small></span><strong>{money(x.amount)}</strong></div>)}{!data.expenses.some(x => x.po_id === poId) && <Empty />}</section><section className="card stack"><h3>Riwayat dan perbandingan PO</h3>{data.finance.map(f => <div className="admin-history" key={f.po_id}><button className="button secondary" onClick={() => setPoId(f.po_id)}>{f.name}</button><span>{date(f.opens_at)}<br />{f.paket_terjual} paket · menu {money(f.omzet_menu)} · ongkir {money(f.omzet_ongkir)}<br />Pengeluaran {money(f.pengeluaran)} · laba <strong>{money(f.laba_bersih)}</strong></span></div>)}</section></>}
      {tab === 'Menu & zona' && <Catalog key={revision} data={data} run={run} />}
      {tab === 'Pengaturan' && <SettingsForm key={revision} data={data} run={run} />}
      {tab === 'Ulasan' && <ReviewsAdmin key={revision} reviews={data.reviews} run={run} />}
      </fieldset></div></div>
    </>}
  </main>;
}

function Orders({ initialStatus, data, orders, poId, final, run, exportOrders }: { initialStatus: Status | ''; data: AdminData; orders: Order[]; poId: string; final: boolean; run: Run; exportOrders: () => void }) {
  const [status, setStatus] = useState<string>(initialStatus);
  const [search, setSearch] = useState('');
  const [zone, setZone] = useState('');
  const [from, setFrom] = useState<Status>('baru');
  const [proof, setProof] = useState<{ id: string; url: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (!proof) return; const timer = setTimeout(() => setProof(null), 60_000); return () => clearTimeout(timer); }, [proof]);
  const filtered = orders.filter(o => (!status || o.status === status) && (!zone || o.zone_id === zone) && [o.code,o.customer_name].some(s => s.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => Number(b.status === 'baru') - Number(a.status === 'baru')
      || Date.parse(b.created_at) - Date.parse(a.created_at) || b.seq - a.seq);
  const bulkCount = orders.filter(o => o.status === from && (!zone || o.zone_id === zone)).length;
  return <><div className="section-heading"><h2>Pesanan</h2><button type="button" className="button secondary" onClick={exportOrders} disabled={!poId}>Ekspor pesanan CSV</button></div><div className="admin-grid admin-filters"><Label title="Cari pesanan"><input type="search" placeholder="Kode atau nama pelanggan" value={search} onChange={e=>setSearch(e.target.value)}/></Label><Label title="Filter status"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">Semua status</option>{Object.entries(statusNames).map(([k, v]) => <option value={k} key={k}>{v}</option>)}</select></Label><Label title="Filter zona / sasaran aksi massal"><select value={zone} onChange={e => setZone(e.target.value)}><option value="">Semua zona</option>{data.zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Label></div>
    <details className="card admin-bulk"><summary>Aksi massal</summary><div className="stack"><Label title="Majukan pesanan dengan status"><select value={from} onChange={e => setFrom(e.target.value as Status)}><option value="baru">Baru → Lunas</option></select></Label><p>{bulkCount} pesanan · {zone ? data.zones.find(z => z.id === zone)?.name : 'semua zona'}. Aksi ini mencakup seluruh pesanan dengan status dan zona tersebut, termasuk yang tersembunyi oleh pencarian.</p><button className="button" disabled={final || !bulkCount || !poId} onClick={() => {
      const orderIds = orders.filter(o => o.status === from && (!zone || o.zone_id === zone)).map(o => o.id);
      if (!orderIds.length) return;
      if (window.confirm(`${nextLabel[from]} untuk ${orderIds.length} pesanan ${zone ? 'di zona terpilih' : 'di semua zona'}?${from === 'baru' ? ' Pastikan seluruh bukti pembayaran telah diperiksa.' : ''}`)) {
        void run(() => rpc('bulk_advance', { p_po: poId, p_from: from, p_zone: zone || null, p_order_ids: orderIds }), 'Status pesanan diperbarui.');
      }
    }}>{nextLabel[from]} ({bulkCount})</button></div></details>
    <p className="muted">{filtered.length} pesanan ditampilkan{final ? ' · PO final, status terkunci.' : ''}</p>
    {filtered.map(o => <details className="card admin-order" key={o.id}><summary><span><strong>{o.code} · {o.customer_name}</strong><small>{itemText(o, data.menus, data)} · {money(o.total)}</small><time className="order-received" dateTime={o.created_at}>Masuk {orderTime.format(new Date(o.created_at))} WIB</time></span><span className="badge" data-status={o.status}>{statusNames[o.status]}</span></summary><div className="stack admin-order-body"><dl className="admin-dl"><dt>Dibuat</dt><dd>{orderTime.format(new Date(o.created_at))} WIB</dd><dt>WhatsApp</dt><dd><a target="_blank" rel="noreferrer" href={waLink(o.wa, `Halo ${o.customer_name}, informasi pesanan Fake Cake ${o.code}: status ${statusNames[o.status]}.`)}>{o.wa} · Hubungi</a></dd><dt>Zona / jam</dt><dd>{o.zone_name} · {o.delivery_slot}</dd><dt>Alamat / patokan</dt><dd>{o.address}</dd><dt>Catatan</dt><dd>{o.note || 'Tidak ada'}</dd><dt>Menu</dt><dd>{itemText(o, data.menus, data)}</dd><dt>Subtotal / ongkir</dt><dd>{money(o.subtotal)} / {money(o.shipping_fee)}</dd><dt>Total</dt><dd><strong>{money(o.total)}</strong></dd></dl>
      <div className="row"><button type="button" className="button secondary" onClick={() => void run(async () => { setProof(null); const { data: signed, error } = await requireDb().storage.from(proofBucket).createSignedUrl(o.proof_path, 60); if (error) throw error; if (alive.current) setProof({ id: o.id, url: signed.signedUrl }); }, '', false)}>Lihat bukti bayar</button>{proof?.id === o.id && <a className="button secondary" href={proof.url} target="_blank" rel="noreferrer">Buka bukti · berlaku 60 detik</a>}</div>
      {!final && <div className="row">{nextLabel[o.status] && <button className="button" onClick={() => { if (o.status !== 'baru' || window.confirm(`Sudah memeriksa bukti bayar ${o.code}? Tandai lunas?`)) void run(() => rpc('advance_status', { p_order: o.id }), 'Status diperbarui.'); }}>{nextLabel[o.status]}</button>}{o.status !== 'dibatalkan' && <button className="button danger" onClick={() => { if (window.confirm(`Batalkan pesanan ${o.code}? Kuota akan dikembalikan.`)) void run(() => rpc('cancel_order', { p_order: o.id }), 'Pesanan dibatalkan.'); }}>Batalkan pesanan</button>}</div>}<ReviewInvitation order={o} website={data.settings?.website_url??''}/></div></details>)}{!filtered.length && <Empty />}
  </>;
}

function Delivery({ orders, data }: { orders: Order[]; data: AdminData }) {
  const groups = new Map<string, Order[]>();
  orders.filter(o => o.status !== 'dibatalkan').forEach(o => { const key = JSON.stringify([o.zone_id, o.delivery_slot]); groups.set(key, [...(groups.get(key) ?? []), o]); });
  return <><h2>Daftar pengantaran</h2><CourierAssignments orders={orders}/><p className="muted">Dikelompokkan menurut zona dan jam antar. Periksa status pembayaran sebelum mengantar.</p>{[...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => <section className="card stack" key={key}><h3>{group[0].zone_name} · {group[0].delivery_slot}</h3><p>{group.length} pesanan · {group.reduce((n, o) => n + o.order_items.reduce((s, i) => s + i.qty, 0), 0)} paket · total {money(group.reduce((n, o) => n + o.total, 0))}</p>{group.map(o => <article className="admin-delivery" key={o.id}><strong>{o.code} · {o.customer_name}</strong><span className="badge">{statusNames[o.status]}</span><p>{itemText(o, data.menus, data)}</p><p>{o.address}</p><p>Catatan: {o.note || 'Tidak ada'}</p><p>Total {money(o.total)} · ongkir {money(o.shipping_fee)}</p><a className="button secondary" href={waLink(o.wa, `Halo ${o.customer_name}, pesanan Fake Cake ${o.code} untuk jam ${o.delivery_slot}. Mohon konfirmasi alamat antar: ${o.address}.`)} target="_blank" rel="noreferrer">WhatsApp · {o.wa}</a></article>)}</section>)}{!groups.size && <Empty />}</>;
}

function Inventory({ data, poId, remaining, final, run }: { data: AdminData; poId: string; remaining: number; final: boolean; run: Run }) {
  const [anticipate, setAnticipate] = useState(false);
  const single = data.menus.find(m => m.slug === 'single');
  const needs = data.ingredients.filter(i => i.active || data.needs.some(n => n.po_id === poId && n.ingredient_id === i.id && (final || Number(n.need) > 0))).map(i => {
    const stock = Number(data.stock.find(s => s.ingredient_id === i.id)?.stock ?? 0);
    // The database retains finalized consumption; current recipes are only a fallback.
    const recorded = data.needs.find(n => n.po_id === poId && n.ingredient_id === i.id);
    const need = recorded ? Number(recorded.need) : final ? 0 : data.orders.filter(o => o.po_id === poId && o.status !== 'dibatalkan').reduce((sum, o) => sum + o.order_items.reduce((s, item) => s + item.qty * Number(data.recipes.find(r => r.ingredient_id === i.id && r.menu_id === item.menu_id)?.qty_per_unit ?? 0), 0), 0);
    const extra = anticipate && single && !final ? remaining * Number(data.recipes.find(r => r.ingredient_id === i.id && r.menu_id === single.id)?.qty_per_unit ?? 0) : 0;
    const shortage = Math.max(0, need + extra - stock);
    return { ...i, stock, need: need + extra, shortage, packs: i.pack_size > 0 ? Math.ceil(shortage / i.pack_size) : 0 };
  });
  return <><h2>Kebutuhan bahan & belanja</h2>{final && <p className="notice">PO sudah final: pemakaian telah dicatat dan stok sekarang sudah berkurang. Angka kebutuhan adalah rekap produksi, jangan dibelanjakan ulang sebagai kekurangan PO ini.</p>}<label className="admin-check"><input type="checkbox" checked={anticipate} disabled={!single || final || !poId} onChange={e => setAnticipate(e.target.checked)} /><span>Antisipasi sisa {remaining} paket terjual sebagai {single?.name ?? 'Single'}</span></label>{!single && <p className="notice">Menu dengan kode Single belum tersedia; antisipasi belum dapat dihitung.</p>}
    <div className="admin-grid">{needs.map(n => <section className="card stack" key={n.id}><h3>{n.name}</h3><p>Butuh <strong>{n.need}</strong> {n.unit} · stok {n.stock} {n.unit}</p><p className={n.shortage && !final ? 'error' : 'muted'}>{final ? 'Stok setelah finalisasi' : n.shortage ? `Kurang ${n.shortage} ${n.unit}` : `Sisa ${n.stock - n.need} ${n.unit}`}</p>{!final && n.shortage > 0 && <p>Daftar belanja: <strong>{n.packs} kemasan</strong> × {n.pack_size} {n.unit}</p>}</section>)}</div>{!needs.length && <Empty>Tambahkan bahan dan resep di tab Resep & stok.</Empty>}
    <form className="card stack" onSubmit={e => { const f = fields(e); const form = e.currentTarget; void run(() => rpc('record_purchase', { p_ingredient: str(f, 'ingredient'), p_qty: num(f, 'qty'), p_po: poId || null, p_cost: str(f, 'cost') ? num(f, 'cost') : null, p_note: str(f, 'note') || null }), 'Belanja dan stok dicatat.').then(ok => { if (ok) form.reset(); }); }}><h3>Catat belanja</h3><p className="muted">Jumlah masuk memakai satuan bahan, bukan jumlah kemasan. Biaya akan menjadi pengeluaran PO terpilih.</p><Label title="Bahan"><select name="ingredient" required><option value="">Pilih bahan</option>{data.ingredients.filter(i => i.active).map(i => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select></Label><Label title="Jumlah masuk (satuan bahan)"><input name="qty" type="number" min="0.001" step="any" required /></Label><Label title="Total biaya (Rp, opsional)"><input name="cost" type="number" min={0} step={1} /></Label><Label title="Catatan belanja"><input name="note" maxLength={240} /></Label><button className="button" disabled={!poId || final || !data.ingredients.some(i => i.active)}>Catat belanja untuk PO ini</button></form>
    <form className="card stack" onSubmit={e => { const f = fields(e); const form = e.currentTarget; if (!window.confirm('Ganti saldo stok bahan dengan jumlah baru ini? Koreksi akan dicatat.')) return; void run(() => rpc('adjust_stock', { p_ingredient: str(f, 'ingredient'), p_new_total: num(f, 'stock'), p_note: str(f, 'note') }), 'Stok dikoreksi.').then(ok => { if (ok) form.reset(); }); }}><h3>Koreksi stok</h3><Label title="Bahan"><select name="ingredient" required><option value="">Pilih bahan</option>{data.ingredients.map(i => <option key={i.id} value={i.id}>{i.name} ({i.unit}){i.active ? '' : ' · arsip'}</option>)}</select></Label><Label title="Saldo stok baru (satuan bahan)"><input name="stock" type="number" min={0} step="any" required /></Label><Label title="Alasan koreksi"><input name="note" required maxLength={240} /></Label><button className="button secondary" disabled={!data.ingredients.length}>Simpan koreksi stok</button></form>
  </>;
}

function Recipes({ data, run, onDirtyChange }: { data: AdminData; run: Run; onDirtyChange: (id: string, dirty: boolean) => void }) {
  type RecipeDraft = Omit<RecipeInput, 'stock'> & { key: string; stock: number; initialStock: number; stockEdited: boolean };
  function savedDrafts(): RecipeDraft[] { return data.ingredients.filter(i=>!(data.readySupplies??[]).some(s=>s.ingredient_id===i.id)).map(i => {
    const stock = Number(data.stock.find(s => s.ingredient_id === i.id)?.stock ?? 0);
    return { ...i, stock, initialStock: stock, stockEdited: false, key: i.id,
      recipes: data.recipes.filter(r => r.ingredient_id === i.id).map(r => ({ menu_id: r.menu_id, qty_per_unit: Number(r.qty_per_unit) })) };
  }); }
  const [drafts, setDrafts] = useState<RecipeDraft[]>(savedDrafts);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setDrafts(savedDrafts()); }, [data, dirty]);
  useEffect(() => { onDirtyChange('recipes', dirty); return () => onDirtyChange('recipes', false); }, [dirty, onDirtyChange]);
  useEffect(() => { const beforeUnload = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); }; window.addEventListener('beforeunload', beforeUnload); return () => window.removeEventListener('beforeunload', beforeUnload); }, [dirty]);
  function patch(key: string, value: Partial<RecipeDraft>) { setDirty(true); setDrafts(ds => ds.map(d => d.key === key ? { ...d, ...value } : d)); }
  return <><h2>Resep adonan cake & stok bahan</h2><p className="muted">Bagian ini untuk bahan adonan cake. Stok glaze dan topping siap pakai dikelola pada formulir di bawah.</p><p className="notice">Perubahan baru berlaku setelah Simpan resep. Bahan yang diarsipkan tetap menyimpan resepnya. Saldo stok hanya dikoreksi jika kolom stok diubah. Koreksi ditolak bila saldo telah berubah sejak formulir dibuka. Draf tetap tersimpan saat berpindah tab atau memuat ulang data. Simpan sebelum keluar.</p><form className="stack" onSubmit={e => { e.preventDefault(); void run(async () => { if (drafts.some(d => !d.name.trim() || !d.unit.trim() || !Number.isFinite(d.pack_size) || d.pack_size <= 0 || !Number.isFinite(d.stock) || ((!d.id || d.stockEdited) && d.stock < 0) || d.recipes.some(r => !Number.isFinite(r.qty_per_unit) || r.qty_per_unit < 0))) throw new ValidationError('Periksa nama, satuan, isi kemasan, stok, dan pemakaian bahan.');
      const payload: RecipeInput[] = drafts.map(({ key: _key, initialStock, stockEdited, ...d }) => ({
        ...d,
        stock: d.id && !stockEdited ? null : d.stock,
        ...(d.id && stockEdited ? { expected_stock: initialStock } : {}),
      }));
      await saveRecipes(payload); }, 'Resep dan stok disimpan bersama.').then(ok => { if (ok) setDirty(false); }); }}>
    {drafts.map(d => <section className={`card stack ${d.active ? '' : 'admin-archived'}`} key={d.key}><div className="section-heading"><h3>{d.name || 'Bahan baru'}{!d.active && ' · arsip'}</h3><button type="button" className="button secondary" onClick={() => { if (!d.id) { setDirty(true); setDrafts(ds => ds.filter(x => x.key !== d.key)); } else patch(d.key, { active: !d.active }); }}>{!d.id ? 'Hapus baris baru' : d.active ? 'Arsipkan bahan' : 'Aktifkan kembali'}</button></div><div className="admin-grid"><Label title="Nama bahan"><input value={d.name} onChange={e => patch(d.key, { name: e.target.value })} required maxLength={120} /></Label><Label title="Satuan (misalnya gram atau ml)"><input value={d.unit} onChange={e => patch(d.key, { unit: e.target.value })} required maxLength={40} /></Label><Label title="Isi per kemasan"><input type="number" min="0.001" step="any" required value={d.pack_size} onChange={e => patch(d.key, { pack_size: Number(e.target.value) })} /></Label><Label title={`Saldo stok (${d.unit || 'satuan bahan'})`}><input type="number" min={Math.min(0, d.initialStock)} step="any" required value={d.stock} onChange={e => patch(d.key, { stock: Number(e.target.value), stockEdited: true })} /></Label>{data.menus.map(m => <Label key={m.id} title={`Pemakaian per ${m.name} (${d.unit || 'satuan bahan'})`}><input type="number" min={0} step="any" required value={d.recipes.find(r => r.menu_id === m.id)?.qty_per_unit ?? 0} onChange={e => { const existing = d.recipes.filter(r => r.menu_id !== m.id); patch(d.key, { recipes: [...existing, { menu_id: m.id, qty_per_unit: Number(e.target.value) }] }); }} /></Label>)}</div></section>)}{!drafts.length && <Empty>Belum ada bahan. Tambahkan bahan pertama untuk menyusun resep.</Empty>}<div className="row"><button className="button secondary" type="button" onClick={() => { setDirty(true); setDrafts(ds => [...ds, { key: crypto.randomUUID(), id: null, name: '', unit: '', pack_size: 1, stock: 0, initialStock: 0, stockEdited: false, active: true, recipes: [] }]); }}>Tambah bahan</button><button className="button" type="submit" disabled={!dirty}>Simpan resep</button></div></form></>;
}

function Catalog({ data, run }: { data: AdminData; run: Run }) {
  function menuForm(m?: Menu) { return <form key={m?.id ?? 'new-menu'} className="card stack" onSubmit={e => { const f = fields(e); void run(() => upsert('menu_items', { ...(m ? { id: m.id } : {}), name: str(f, 'name'), slug: str(f, 'slug'), price: num(f, 'price'), quota_weight: 1, sort: num(f, 'sort'), active: f.has('active') }), 'Menu disimpan.'); }}><h3>{m ? m.name : 'Tambah menu'}</h3><div className="admin-grid"><Label title="Nama menu"><input name="name" defaultValue={m?.name} required maxLength={120} /></Label><Label title="Kode menu (single / couple)"><input name="slug" defaultValue={m?.slug} pattern="[a-z0-9-]+" required readOnly={!!m} /></Label><Label title="Harga (Rp)"><input type="number" name="price" min={0} step={1} defaultValue={m?.price} required /></Label><Label title="Urutan tampil"><input type="number" name="sort" step={1} defaultValue={m?.sort ?? 0} required /></Label></div><label className="admin-check"><input name="active" type="checkbox" defaultChecked={m?.active ?? true} /><span>Menu aktif (nonaktifkan untuk mengarsipkan)</span></label><p className="muted">Setiap paket menu memakai satu paket kuota. Harga lama pada pesanan tetap tersimpan.</p><button className="button">Simpan menu</button></form>; }
  function zoneForm(z?: Zone) { return <form key={z?.id ?? 'new-zone'} className="card stack" onSubmit={e => { const f = fields(e); void run(() => upsert('zones', { ...(z ? { id: z.id } : {}), name: str(f, 'name'), fee: num(f, 'fee'), sort: num(f, 'sort'), active: f.has('active') }), 'Zona disimpan.'); }}><h3>{z ? z.name : 'Tambah zona'}</h3><Label title="Nama zona"><input name="name" defaultValue={z?.name} required maxLength={120} /></Label><Label title="Ongkir (Rp)"><input type="number" name="fee" min={0} step={1} defaultValue={z?.fee} required /></Label><Label title="Urutan tampil"><input type="number" name="sort" step={1} defaultValue={z?.sort ?? 0} required /></Label><label className="admin-check"><input type="checkbox" name="active" defaultChecked={z?.active ?? true} /><span>Zona aktif (nonaktifkan untuk mengarsipkan)</span></label><button className="button">Simpan zona</button></form>; }
  return <><h2>Menu & harga</h2>{data.menus.map(m => menuForm(m))}<details><summary className="admin-add">Tambah menu</summary>{menuForm()}</details><h2>Zona & ongkir</h2>{data.zones.map(z => zoneForm(z))}<details><summary className="admin-add">Tambah zona antar</summary>{zoneForm()}</details></>;
}

function SettingsForm({ data, run }: { data: AdminData; run: Run }) {
  const s = data.settings;
  return <><h2>Pengaturan pembayaran & kontak</h2><p className="muted">Isi rekening bank, QRIS, atau keduanya, serta nomor WhatsApp usaha yang sebenarnya. Jika memakai transfer bank, lengkapi ketiga kolom rekening. Informasi ini tampil di halaman pelanggan.</p>
    <form className="card stack" onSubmit={e => {
      const f = fields(e);
      void run(async () => {
        const bank = { bank_name: str(f, 'bank_name'), bank_account: str(f, 'bank_account'), bank_holder: str(f, 'bank_holder') };
        const bankFields = Object.values(bank);
        const hasBank = bankFields.every(Boolean);
        if (bankFields.some(Boolean) && !hasBank) throw new ValidationError('Lengkapi nama bank, nomor rekening, dan atas nama rekening, atau kosongkan ketiganya untuk memakai QRIS saja.');
        const qris = str(f, 'qris_url');
        if (!hasBank && !qris) throw new ValidationError('Isi rekening bank lengkap atau alamat gambar QRIS agar pelanggan dapat membayar.');
        if (qris) {
          let url: URL;
          try { url = new URL(qris); } catch { throw new ValidationError('Isi alamat gambar QRIS yang valid dan memakai HTTPS.'); }
          if (url.protocol !== 'https:') throw new ValidationError('Alamat QRIS harus memakai HTTPS.');
        }
        const wa = str(f, 'admin_wa').replace(/\D/g, '');
        if (!/^(?:62|0)\d{8,13}$/.test(wa)) throw new ValidationError('Isi nomor WhatsApp Indonesia yang valid, diawali 62 atau 0.');
        const website=str(f,'website_url');
        if(website&&!publicWebsite(website))throw new ValidationError('Isi URL website publik dengan HTTPS, tanpa parameter atau fragmen. Alamat localhost tidak dapat dikirim ke pelanggan.');
        await upsert('shop_settings', { id: true, ...bank, qris_url: qris, admin_wa: wa,website_url:website?publicWebsite(website):'' });
      }, 'Pengaturan disimpan.');
    }}>
      <Label title="Nama bank (opsional jika memakai QRIS saja)"><input name="bank_name" defaultValue={s?.bank_name ?? ''} maxLength={100} /></Label>
      <Label title="Nomor rekening"><input name="bank_account" inputMode="numeric" defaultValue={s?.bank_account ?? ''} maxLength={80} /></Label>
      <Label title="Atas nama rekening"><input name="bank_holder" defaultValue={s?.bank_holder ?? ''} maxLength={120} /></Label>
      <Label title="Alamat gambar QRIS (HTTPS, opsional jika rekening lengkap)"><input name="qris_url" type="url" defaultValue={s?.qris_url ?? ''} /></Label>
      <Label title="Nomor WhatsApp admin"><input name="admin_wa" type="tel" inputMode="tel" defaultValue={s?.admin_wa ?? ''} required /></Label>
      <Label title="URL website publik (untuk tautan ulasan)"><input name="website_url" type="url" placeholder="https://nama-website.pages.dev/" defaultValue={s?.website_url??''}/></Label><p className="muted">Isi setelah website dipublikasikan. Alamat localhost hanya dapat dipakai untuk pratinjau di komputer ini.</p>
      <button className="button">Simpan pengaturan</button>
    </form></>;
}

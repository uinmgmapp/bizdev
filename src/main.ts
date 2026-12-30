import './shared/fonts';
import './shared/styles.css';
import './app.css';
import { sb, whoami, errText, type Whoami, can } from './shared/supabase';
import { requireSession, signOut, notice, ensureMfa } from './shared/auth';
import { h, mount, toast, fmtDate, fmtDateTime } from './shared/ui';
import { t, lang } from './shared/i18n';
import { shell, card, field, sheet } from './shared/shell';
import { navGroups } from './shared/nav';
import { tx, type TKey } from './text';

type Cust = { id: string; code: string; name: string; name_th: string | null; status: 'prospect' | 'customer' | 'inactive'; industry: string | null; size: string | null;
  company_no: string | null; website: string | null; phone: string | null; email: string | null; address: string | null; province: string | null; source: string | null;
  owner_id: string | null; owner_name: string | null; notes: string | null; created_at: string; open_leads: number; open_value: number; last_contact: string | null };
type Contact = { id: string; customer_id: string; customer_name: string; full_name: string; position: string | null; email: string | null; phone: string | null;
  line_id: string | null; is_primary: boolean; notes: string | null; active: boolean };
type Lead = { id: string; ref: string; customer_id: string; customer_code: string; customer_name: string; contact_id: string | null; contact_name: string | null;
  contact_phone: string | null; contact_email: string | null; title: string; products: string | null; source: string | null; stage: Stage; value: number | null;
  probability: number | null; expected_close: string | null; owner_id: string | null; owner_name: string | null; next_action: string | null; next_on: string | null;
  lost_reason: string | null; notes: string | null; closed_at: string | null; created_at: string; created_by: string | null; lost_category: string | null; lost_to: string | null };
type Act = { id: string; customer_id: string; customer_name: string; lead_id: string | null; lead_ref: string | null; lead_title: string | null; contact_id: string | null;
  contact_name: string | null; kind: string; happened_at: string; summary: string; next_step: string | null; next_on: string | null; by_id: string; by_name: string };
type Person = { id: string; full_name: string; role: string | null; supervisor_id: string | null; unit: string | null };
type Stage = 'new' | 'contacted' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';

const TABS = ['dashboard', 'work', 'leads', 'quotes', 'contracts', 'salesadmin', 'catalog', 'customers', 'activities', 'settings'] as const;
const SIDE: readonly string[] = ['dashboard', 'work'];
type Tab = typeof TABS[number];
const OPEN: Stage[] = ['new', 'contacted', 'qualified', 'proposal', 'negotiation'];
const SOURCES = ['website', 'referral', 'event', 'cold_call', 'partner', 'existing', 'social', 'other'];
const KINDS = ['call', 'visit', 'meeting', 'email', 'demo', 'note'];

const root = document.getElementById('app')!;
let me: Whoami;
/** The page in the address: Self/Team in the menu opens the overview, shown as #team (old #dashboard links still work). */
const hashKey = () => { const k = location.hash.slice(1); return k === 'team' ? 'dashboard' : k; };
let tab: Tab = (TABS as readonly string[]).includes(hashKey()) ? hashKey() as Tab : 'dashboard';
let custs: Cust[] = [], contacts: Contact[] = [], leads: Lead[] = [], acts: Act[] = [], people: Person[] = [];
let custOpen: Cust | null = null;
let lTab: 'board' | 'list' | 'closed' = 'board';
let q = '', fOwner = '', fStatus = '';

const role = () => (me.access.admin ? 'head' : me.access.bizdev ?? '');
// what the person may do here (Admin > Users Management > Roles & rights)
const may = (r: string) => can(me, 'bizdev', r);
const seesAll = () => may('see.all');
const canSell = () => may('lead.edit') || may('customer.edit') || may('quote.edit');
/** delivery only: sees handed-over work, not the sales pipeline */
const isImpl = () => !may('see.all') && !may('see.team');
const myId = () => me.employee!.id;
const opt = (v: string, label: string, sel = false) => h('option', { value: v, selected: sel || undefined }, label);
const d = (iso: string | null) => (iso ? fmtDate(iso.slice(0, 10), lang) : '');
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const money = (n: number | null | undefined) => (n == null ? '—' : '฿' + Number(n).toLocaleString(lang === 'th' ? 'th-TH' : 'en-US', { maximumFractionDigits: 0 }));
const cname = (c: Cust) => (lang === 'th' && c.name_th ? c.name_th : c.name);
const isTeam = (owner: string | null) => owner === myId() || people.some((p) => p.id === owner && p.supervisor_id === myId());
const canEdit = (owner: string | null) => seesAll() || owner === null || isTeam(owner);
const stagePill = (s: Stage) => h('span', { class: `pill ${s === 'won' ? 'grn' : s === 'lost' ? 'red' : s === 'new' ? '' : 'amb'}` }, tx(('s_' + s) as TKey));
const goTab = (k: Tab) => { tab = k; custOpen = null; quoteOpen = null; qEdit = null; contractOpen = null; history.replaceState(null, '', '#' + k); render(); };
const kpi = (v: string | number, l: string, tone = '', go?: () => void) =>
  h(go ? 'button' : 'div', { class: `kpi ${tone}`, onclick: go }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));
const srcLabel = (s: string | null) => (s ? (SOURCES.includes(s) ? tx(('src_' + s) as TKey) : s) : '—');

/** Follow-ups that wait on me: my open leads with a next step due within a week, and my activities' next steps. */
const myFollowUps = () => leads.filter((l) => OPEN.includes(l.stage) && l.owner_id === myId() && l.next_on && l.next_on <= addDays(7))
  .sort((a, b) => a.next_on!.localeCompare(b.next_on!));
const dueCount = () => myFollowUps().filter((l) => l.next_on! <= today()).length + quoteForMe().length + contractForMe().length + saDue();
function addDays(n: number) { return new Date(Date.now() + 7 * 3600e3 + n * 864e5).toISOString().slice(0, 10); }

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) { toast(errText(error), 'err'); throw error; }
  return data as T;
}

async function start() {
  await requireSession(root);
  try { me = await whoami(); } catch (e) { notice(root, tx('title'), errText(e)); return; }
  if (!me.employee) { notice(root, tx('title'), t('notLinked'), h('button', { class: 'go', onclick: signOut }, t('signOut'))); return; }
  if (!role()) { notice(root, tx('title'), tx('noAccess'), h('a', { class: 'go', href: '../' }, '← ' + t('appName'))); return; }
  if (isImpl() && ['leads', 'quotes', 'catalog', 'settings'].includes(tab)) tab = 'contracts';
  if (tab === 'settings' && !may('settings')) tab = 'dashboard';
  await loadAll();
  // Search opens a lead, customer or contract with #open=l:<id> / c:<id> / k:<id>
  const om = /^#open=([lck]):([0-9a-f-]{36})$/.exec(location.hash);
  let ol: Lead | undefined;
  if (om) {
    if (om[1] === 'c') { custOpen = custs.find((c) => c.id === om[2]) ?? null; tab = 'customers'; }
    else if (om[1] === 'k') { contractOpen = contracts.find((k) => k.id === om[2]) ?? null; tab = 'contracts'; }
    else { ol = leads.find((l) => l.id === om[2]); tab = 'leads'; }
    history.replaceState(null, '', '#' + tab);
  }
  render();
  if (ol) showLead(ol);
}

async function loadAll() {
  const [c, x, l, a, p, qq, ql, st, ci, cp, kk, dd, ff, fb] = await Promise.all([
    sb.from('bd_customers').select('*').order('name').limit(5000),
    sb.from('bd_contacts').select('*').order('full_name').limit(10000),
    sb.from('bd_leads').select('*').order('created_at', { ascending: false }).limit(5000),
    sb.from('bd_activities').select('*').order('happened_at', { ascending: false }).limit(2000),
    sb.rpc('bd_people'),
    sb.from('bd_quotes').select('*').order('created_at', { ascending: false }).limit(2000),
    sb.from('bd_quote_lines').select('*').limit(20000),
    sb.rpc('bd_settings'),
    sb.from('bd_catalog').select('*').order('name').limit(5000),
    sb.from('bd_catalog_parts').select('*').limit(20000),
    sb.from('bd_contracts').select('*').order('created_at', { ascending: false }).limit(2000),
    sb.from('bd_documents').select('*').order('created_at', { ascending: false }).limit(5000),
    sb.from('bd_followups').select('*').order('due_on').limit(5000),
    sb.from('bd_feedback').select('*').order('collected_on', { ascending: false }).limit(5000),
  ]);
  for (const r of [c, x, l, a, p, qq, ql, st, ci, cp, kk, dd, ff, fb]) if (r.error) throw r.error;
  docs = dd.data as Doc[]; fus = ff.data as Fu[]; fbs = fb.data as Fb[];
  contracts = (kk.data as Contract[]).map((k) => ({ ...k, value: Number(k.value) }));
  if (contractOpen) contractOpen = contracts.find((v) => v.id === contractOpen!.id) ?? null;
  items = ci.data as Item[]; parts = cp.data as Part[];
  quotes = qq.data as Quote[]; qlines = ql.data as QLine[]; cfg = st.data as Settings;
  if (quoteOpen) quoteOpen = quotes.find((v) => v.id === quoteOpen!.id) ?? null;
  custs = c.data as Cust[]; contacts = x.data as Contact[]; acts = a.data as Act[]; people = p.data as Person[];
  leads = (l.data as Lead[]).map((v) => ({ ...v, value: v.value == null ? null : Number(v.value) }));
  if (custOpen) custOpen = custs.find((v) => v.id === custOpen!.id) ?? null;
}
async function refresh() { await loadAll(); render(); }

function render() {
  const tabs = TABS.filter((k) => !SIDE.includes(k) && (!['leads', 'quotes', 'catalog'].includes(k) || !isImpl()) && (k !== 'settings' || may('settings')));
  const view = shell({
    root, active: tab === 'dashboard' ? 'dash' : tab === 'work' ? 'work' : 'bd', brand: tx('title'),
    groups: navGroups(me, '../', { dash: { href: undefined, onclick: () => goTab('dashboard') }, work: { href: undefined, onclick: () => goTab('work'), count: dueCount() || undefined } }),
    title: contractOpen ? `${contractOpen.ref} · ${contractOpen.title}` : qEdit ? tx('editQuote') : quoteOpen ? `${qLabel(quoteOpen)} · ${quoteOpen.title}` : custOpen ? `${custOpen.code} · ${cname(custOpen)}` : tx(tab), crumb: tx('title'), user: me.employee?.email ?? '', onLang: render, tab,
    acts: tab === 'settings' || tab === 'contracts' || tab === 'salesadmin' || qEdit || quoteOpen || contractOpen ? [] : canSell() ? [tab === 'catalog' ? (canCatalog() ? h('button', { class: 'btn p', onclick: () => editItem() }, '+ ' + tx('newItem')) : null) : tab === 'quotes' ? h('button', { class: 'btn p', onclick: () => newQuote() }, '+ ' + tx('newQuote'))
      : tab === 'customers' && !custOpen ? h('button', { class: 'btn p', onclick: () => editCustomer() }, '+ ' + tx('newCustomer'))
      : tab === 'activities' ? h('button', { class: 'btn p', onclick: () => logActivity() }, '+ ' + tx('logActivity'))
      : h('button', { class: 'btn p', onclick: () => editLead() }, '+ ' + tx('newLead'))].filter((x): x is HTMLButtonElement => Boolean(x))
      : [h('button', { class: 'btn p', onclick: () => logActivity() }, '+ ' + tx('logActivity'))],
    tabs: tabs.map((k) => ({ key: k, label: tx(k), onclick: () => goTab(k) })),
  });
  mount(view, contractOpen ? contractView(contractOpen) : tab === 'contracts' ? contractsView() : tab === 'salesadmin' ? salesAdminView() : qEdit ? quoteEditor() : quoteOpen ? quoteView(quoteOpen) : tab === 'quotes' ? quotesView() : tab === 'catalog' ? catalogView() : tab === 'settings' ? settingsView() : custOpen ? customerView(custOpen) : tab === 'dashboard' ? dashboardView() : tab === 'work' ? workView() : tab === 'leads' ? leadsView()
    : tab === 'customers' ? customersView() : activitiesView());
}

// ---------- dashboard ----------
function dashboardView() {
  const open = leads.filter((l) => OPEN.includes(l.stage));
  const pipe = open.reduce((s, l) => s + (l.value ?? 0), 0);
  const weighted = open.reduce((s, l) => s + (l.value ?? 0) * (l.probability ?? 0) / 100, 0);
  const month = today().slice(0, 7);
  const won = leads.filter((l) => l.stage === 'won' && l.closed_at?.slice(0, 7) === month);
  const closedAll = leads.filter((l) => l.stage === 'won' || l.stage === 'lost');
  const rate = closedAll.length ? Math.round(leads.filter((l) => l.stage === 'won').length / closedAll.length * 100) : null;
  const overdue = open.filter((l) => l.next_on && l.next_on < today());
  const bar = (label: string, n: number, v: number, max: number) => h('li', null, h('div', { class: 'grow' }, h('div', null, label, h('span', { class: 'xs mut' }, ` · ${n} · ${money(v)}`)),
    h('div', { class: 'bar' }, h('i', { 'data-w': String(max ? Math.round(v / max * 100) : 0) }))));
  const byStage = OPEN.map((s) => { const ls = open.filter((l) => l.stage === s); return [s, ls.length, ls.reduce((a, l) => a + (l.value ?? 0), 0)] as const; });
  const maxS = Math.max(0, ...byStage.map((x) => x[2]));
  const srcs = [...new Set(leads.map((l) => l.source ?? ''))].map((s) => { const ls = leads.filter((l) => (l.source ?? '') === s); return [s, ls.length, ls.filter((l) => l.stage === 'won').length] as const; })
    .sort((a, b) => b[1] - a[1]);
  const out = [
    h('div', { class: 'kpis' },
      !isImpl() ? kpi(open.length, tx('kpiOpen'), '', () => goTab('leads')) : null,
      !isImpl() ? kpi(money(pipe), tx('kpiPipe')) : null,
      !isImpl() ? kpi(money(weighted), tx('kpiWeighted')) : null,
      !isImpl() ? kpi(money(won.reduce((s, l) => s + (l.value ?? 0), 0)), `${tx('kpiWon')} (${won.length})`, 'grn') : null,
      !isImpl() ? kpi(rate == null ? '—' : rate + '%', tx('kpiRate')) : null,
      !isImpl() ? kpi(overdue.length, tx('kpiOverdue'), overdue.length ? 'red' : '', () => goTab('work')) : null,
      kpi(money(contracts.filter((k) => k.live_status === 'active').reduce((s, k) => s + num(k.value), 0)), tx('kpiContracts'), '', () => goTab('contracts')),
      kpi(contracts.filter(renewDue).length, tx('kpiRenew'), contracts.some(renewDue) ? 'amb' : '', () => { kTab = 'renew'; goTab('contracts'); }),
      kpi(custs.filter((c) => c.status === 'customer').length, tx('kpiCustomers'), '', () => goTab('customers')),
      kpi(custs.filter((c) => c.status === 'prospect').length, tx('kpiProspects'), '', () => goTab('customers'))),
    !isImpl() ? h('div', { class: 'grid2' },
      card(tx('byStage'), h('ul', { class: 'list' }, byStage.map(([s, n, v]) => bar(tx(('s_' + s) as TKey), n, v, maxS))), { flush: true }),
      card(tx('bySource'), srcs.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, [tx('source'), tx('leadsN'), tx('wonN'), tx('rate')].map((x) => h('th', null, x)))),
        h('tbody', null, srcs.map(([s, n, w]) => h('tr', null, h('td', null, srcLabel(s || null)), h('td', { class: 'sm' }, String(n)), h('td', { class: 'sm' }, String(w)),
          h('td', { class: 'sm' }, n ? Math.round(w / n * 100) + '%' : '—')))))) : h('div', { class: 'empty' }, tx('nothing')), { flush: true })) : null,
    !isImpl() && leads.some((l) => l.stage === 'lost') ? card(tx('lostWhyCard'), h('ul', { class: 'list' }, LOST.map((k) => [k, leads.filter((l) => l.stage === 'lost' && (l.lost_category ?? 'other') === k)] as const)
      .filter(([, ls]) => ls.length).sort((a, b) => b[1].length - a[1].length).map(([k, ls]) => h('li', null, h('div', { class: 'grow' }, tx(('lc_' + k) as TKey)),
        h('span', { class: 'sm' }, `${ls.length} · ${money(ls.reduce((s, l) => s + (l.value ?? 0), 0))}`)))), { flush: true }) : null,
    card(tx('recentActs'), actList(acts.slice(0, 8)), { flush: true }),
  ];
  requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('.bar i').forEach((i) => { i.style.width = (i.dataset.w ?? '0') + '%'; }));
  return out;
}

// ---------- my work ----------
function workView() {
  const fu = myFollowUps();
  const stale = leads.filter((l) => OPEN.includes(l.stage) && l.owner_id === myId() && !l.next_on);
  const qa = quoteForMe(), ka = contractForMe(), sf = myFusDue(), sd = myDocsDue(), fd = seesAll() ? fbDue() : [];
  if (!fu.length && !stale.length && !qa.length && !ka.length && !sf.length && !sd.length && !fd.length) return h('div', { class: 'empty' }, tx('allClear'));
  return [
    qa.length ? card(`${tx('quotesForYou')} (${qa.length})`, quoteList(qa), { flush: true }) : null,
    ka.length ? card(`${tx('contractsForYou')} (${ka.length})`, contractList(ka), { flush: true }) : null,
    sf.length ? card(`${tx('followUpsTab')} (${sf.length})`, fuList(sf), { flush: true }) : null,
    sd.length ? card(`${tx('docsForYou')} (${sd.length})`, docList(sd), { flush: true }) : null,
    fd.length ? card(`${tx('fbDue')} (${fd.length})`, h('ul', { class: 'list' }, fd.map((k) => h('li', null, h('div', { class: 'grow' }, h('div', null, h('span', { class: 'ref' }, k.ref), ' ', h('b', null, k.title), ` · ${k.customer_name}`)), h('button', { class: 'btn sm p', onclick: () => editFb({ contract: k }) }, tx('recordFeedback'))))), { flush: true }) : null,
    fu.length ? card(`${tx('followUps')} (${fu.length})`, leadList(fu, true), { flush: true }) : null,
    stale.length ? card(`${tx('noNext')} (${stale.length})`, leadList(stale), { flush: true }) : null,
  ];
}

// ---------- leads ----------
function leadList(list: Lead[], showNext = false) {
  if (!list.length) return h('div', { class: 'empty' }, tx('nothing'));
  return h('ul', { class: 'list' }, list.map((l) => h('li', { class: 'r', onclick: () => showLead(l) },
    h('div', { class: 'grow' },
      h('div', null, h('span', { class: 'ref' }, l.ref), ' ', h('b', null, l.title), ` · ${l.customer_name}`),
      h('div', { class: 'xs mut' }, [money(l.value), l.probability != null ? l.probability + '%' : null, l.owner_name,
        showNext && l.next_on ? `${l.next_on < today() ? tx('overdue') + ' ' : ''}${d(l.next_on)}${l.next_action ? ': ' + l.next_action : ''}` : null,
        l.stage === 'lost' && l.lost_reason ? l.lost_reason : null].filter(Boolean).join(' · '))),
    stagePill(l.stage))));
}

function leadFilters() {
  const search = h('input', { type: 'search', placeholder: tx('searchLeads'), value: q });
  search.addEventListener('input', () => { q = search.value; const pos = search.selectionStart; render(); const s2 = document.querySelector<HTMLInputElement>('.filters input'); s2?.focus(); s2?.setSelectionRange(pos, pos); });
  const owners = people.filter((p) => seesAll() || isTeam(p.id));
  return h('div', { class: 'filters' }, search,
    owners.length > 1 ? h('select', { onchange: (e: Event) => { fOwner = (e.target as HTMLSelectElement).value; render(); } },
      opt('', tx('allOwners'), !fOwner), opt('me', tx('mine'), fOwner === 'me'), owners.map((p) => opt(p.id, p.full_name, fOwner === p.id))) : null);
}
function filtered(list: Lead[]) {
  const ql = q.toLowerCase();
  return list.filter((l) => (!fOwner || (fOwner === 'me' ? l.owner_id === myId() : l.owner_id === fOwner))
    && (!ql || [l.ref, l.title, l.customer_name, l.contact_name ?? '', l.products ?? ''].some((v) => v.toLowerCase().includes(ql))));
}

function leadsView() {
  const open = filtered(leads.filter((l) => OPEN.includes(l.stage)));
  const closed = filtered(leads.filter((l) => !OPEN.includes(l.stage)));
  const tabs: [typeof lTab, string, number][] = [['board', tx('board'), open.length], ['list', tx('list'), open.length], ['closed', tx('closed'), closed.length]];
  const strip = h('div', { class: 'ptabs' }, tabs.map(([k, l, n]) => h('button', { class: lTab === k ? 'on' : '', onclick: () => { lTab = k; render(); } }, l, h('span', { class: 'n' }, String(n)))));
  if (lTab === 'board') {
    return [strip, leadFilters(), h('div', { class: 'board' }, OPEN.map((s) => {
      const col = open.filter((l) => l.stage === s);
      return h('div', { class: 'col' },
        h('div', { class: 'colhd' }, h('b', null, tx(('s_' + s) as TKey)), h('span', { class: 'xs mut' }, `${col.length} · ${money(col.reduce((a, l) => a + (l.value ?? 0), 0))}`)),
        col.map((l) => h('button', { class: 'lcard', onclick: () => showLead(l) },
          h('div', { class: 'xs mut' }, l.ref), h('div', { class: 'b' }, l.title), h('div', { class: 'sm' }, l.customer_name),
          h('div', { class: 'xs mut' }, [money(l.value), l.owner_name].filter(Boolean).join(' · ')),
          l.next_on ? h('div', { class: `xs ${l.next_on < today() ? 'red' : 'mut'}` }, `${tx('next')} ${d(l.next_on)}`) : null)));
    }))];
  }
  if (lTab === 'list') {
    return [strip, leadFilters(), card(null, open.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('lead'), tx('customer'), tx('stage'), tx('value'), tx('owner'), tx('next')].map((x) => h('th', null, x)))),
      h('tbody', null, open.map((l) => h('tr', { class: 'r', onclick: () => showLead(l) },
        h('td', null, h('span', { class: 'ref' }, l.ref), ' ', l.title), h('td', { class: 'sm' }, l.customer_name), h('td', null, stagePill(l.stage)),
        h('td', { class: 'sm' }, money(l.value)), h('td', { class: 'sm' }, l.owner_name ?? '—'),
        h('td', { class: `sm ${l.next_on && l.next_on < today() ? 'red' : ''}` }, l.next_on ? d(l.next_on) : '—')))))) : h('div', { class: 'empty' }, tx('nothing')), { flush: true })];
  }
  return [strip, leadFilters(), card(null, leadList(closed), { flush: true })];
}

function showLead(l: Lead) {
  const mine = canEdit(l.owner_id) && may('lead.edit');
  const row = (label: string, v: Node | string | null) => (v ? h('div', { class: 'fl' }, h('label', null, label), h('div', null, v)) : null);
  const la = acts.filter((a) => a.lead_id === l.id);
  const lq = quotes.filter((q) => q.lead_id === l.id && q.status !== 'superseded');
  const lk = contracts.filter((k) => k.lead_id === l.id);
  const idx = OPEN.indexOf(l.stage);
  const { close } = sheet(`${l.ref} · ${l.title}`, [
    h('div', { class: 'stages' }, [...OPEN, 'won' as Stage].map((s, i) => h('button', { type: 'button', class: `st ${s === l.stage ? 'on' : i < idx || l.stage === 'won' ? 'done' : ''}`,
      disabled: !mine || s === l.stage || undefined, onclick: async () => {
        try { await rpc('bd_lead_stage', { p_id: l.id, p_stage: s }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
      } }, tx(('s_' + s) as TKey)))),
    l.stage === 'lost' ? h('div', { class: 'banner warn' }, `${tx('s_lost')}: ${l.lost_category ? tx(('lc_' + l.lost_category) as TKey) + ' · ' : ''}${l.lost_reason ?? ''}${l.lost_to ? ' · ' + tx('lostTo') + ' ' + l.lost_to : ''}`) : null,
    h('div', { class: 'fg' },
      row(tx('customer'), h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); close(); openCustomer(l.customer_id); } }, `${l.customer_code} · ${l.customer_name}`)),
      row(tx('contact'), l.contact_name ? [l.contact_name, l.contact_phone, l.contact_email].filter(Boolean).join(' · ') : null),
      row(tx('value'), money(l.value)), row(tx('probability'), l.probability != null ? l.probability + '%' : null),
      row(tx('expectedClose'), l.expected_close ? d(l.expected_close) : null), row(tx('source'), srcLabel(l.source)),
      row(tx('owner'), l.owner_name), row(tx('next'), l.next_on ? `${d(l.next_on)}${l.next_action ? ': ' + l.next_action : ''}` : null),
      l.products ? h('div', { class: 'fl full' }, h('label', null, tx('products')), h('div', { class: 'pre' }, l.products)) : null,
      l.notes ? h('div', { class: 'fl full' }, h('label', null, tx('notes')), h('div', { class: 'pre' }, l.notes)) : null),
    h('div', { class: 'dsec' }, `${tx('quotes')} (${lq.length})`),
    lq.length ? h('ul', { class: 'list' }, lq.map((q) => h('li', { class: 'r', onclick: () => { close(); tab = 'quotes'; custOpen = null; quoteOpen = q; render(); } },
      h('div', { class: 'grow' }, h('span', { class: 'ref' }, qLabel(q)), ' ', q.title, h('div', { class: 'xs mut' }, `${money(num(q.net_price))} · ${tx('margin')} ${pct(q.margin_pct)}`)), qPill(q)))) : h('div', { class: 'empty' }, tx('noQuotes')),
    lk.length ? [h('div', { class: 'dsec' }, `${tx('contracts')} (${lk.length})`), contractList(lk)] : null,
    h('div', { class: 'dsec' }, `${tx('activities')} (${la.length})`),
    actList(la),
  ] as Node[], [
    mine && OPEN.includes(l.stage) ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); newQuote(l.id); } }, '+ ' + tx('newQuote')) : null,
    mine && OPEN.includes(l.stage) ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); editContract(undefined, l.id); } }, tx('closeWon')) : null,
    mine && OPEN.includes(l.stage) ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { close(); markLost(l); } }, tx('markLost')) : null,
    mine ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); editLead(l); } }, t('edit')) : null,
    h('button', { type: 'button', class: 'btn p', onclick: () => { close(); logActivity({ lead: l }); } }, tx('logActivity')),
  ] as Node[]);
}

function markLost(l: Lead) {
  const cat = h('select', { required: true }, opt('', '—', true), LOST.map((k) => opt(k, tx(('lc_' + k) as TKey)))) as HTMLSelectElement;
  const why = h('textarea', { rows: 2, required: true }) as HTMLTextAreaElement;
  const to = h('input', { placeholder: tx('lostToHint') }) as HTMLInputElement;
  const { close } = sheet(`${tx('markLost')} · ${l.ref}`, [h('div', { class: 'fg' }, field(tx('lostCategory'), cat), field(tx('lostTo'), to)), field(tx('lostWhy'), why, { full: true, help: tx('lostHelp') })],
    [h('button', { type: 'submit', class: 'btn p' }, tx('markLost'))], async () => {
      try { await rpc('bd_lead_lost', { p_id: l.id, p_category: cat.value, p_reason: why.value.trim(), p_lost_to: to.value.trim() || null }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
    });
}

function ownerSelect(cur: string | null) {
  const list = people.filter((p) => seesAll() || isTeam(p.id));
  if (!list.some((p) => p.id === myId())) list.unshift({ id: myId(), full_name: me.employee!.full_name ?? '', role: role(), supervisor_id: null, unit: null } as Person);
  return h('select', null, list.map((p) => opt(p.id, p.id === myId() ? `${p.full_name} (${tx('me')})` : p.full_name, p.id === (cur ?? myId()))));
}

function editLead(l?: Lead, custId?: string) {
  if (!custs.length) { toast(tx('addCustomerFirst'), 'err'); editCustomer(); return; }
  const cust = h('select', { required: true }, custs.map((c) => opt(c.id, `${c.code} · ${cname(c)}`, c.id === (l?.customer_id ?? custId)))) as HTMLSelectElement;
  const contact = h('select') as HTMLSelectElement;
  const fillContacts = () => { contact.replaceChildren(opt('', '—', true), ...contacts.filter((x) => x.customer_id === cust.value && x.active).map((x) => opt(x.id, x.full_name + (x.position ? ` · ${x.position}` : ''), x.id === l?.contact_id))); };
  cust.addEventListener('change', fillContacts); fillContacts();
  const title = h('input', { required: true, value: l?.title ?? '', placeholder: tx('leadHint') });
  const products = h('textarea', { rows: 2 }, l?.products ?? '');
  const source = h('select', null, opt('', '—', !l?.source), SOURCES.map((s) => opt(s, tx(('src_' + s) as TKey), s === l?.source)));
  const stage = h('select', null, [...OPEN, 'won' as Stage].map((s) => opt(s, tx(('s_' + s) as TKey), s === (l?.stage ?? 'new'))));
  const value = h('input', { type: 'number', min: 0, step: 1000, value: l?.value ?? '' });
  const prob = h('input', { type: 'number', min: 0, max: 100, step: 5, value: l?.probability ?? '' });
  const close_ = h('input', { type: 'date', value: l?.expected_close ?? '' });
  const owner = ownerSelect(l?.owner_id ?? null);
  const nextA = h('input', { value: l?.next_action ?? '', placeholder: tx('nextHint') });
  const nextOn = h('input', { type: 'date', value: l?.next_on ?? '' });
  const notes = h('textarea', { rows: 2 }, l?.notes ?? '');
  const { close } = sheet(l ? `${t('edit')} · ${l.ref}` : tx('newLead'), [
    h('div', { class: 'fg' }, field(tx('customer'), cust), field(tx('contact'), contact), field(tx('leadTitle'), title, { full: true }),
      field(tx('source'), source), field(tx('stage'), stage), field(tx('value'), value, { help: tx('valueHelp') }), field(tx('probability'), prob),
      field(tx('expectedClose'), close_), field(tx('owner'), owner), field(tx('nextAction'), nextA), field(tx('nextOn'), nextOn)),
    field(tx('products'), products, { full: true }), field(tx('notes'), notes, { full: true }),
    h('div', null, h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { close(); editCustomer(); } }, '+ ' + tx('newCustomer'))),
  ] as Node[], [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try {
      await rpc('bd_lead_save', { p: { id: l?.id ?? '', customer_id: cust.value, contact_id: contact.value, title: title.value, products: products.value, source: source.value,
        stage: stage.value, value: value.value, probability: prob.value, expected_close: close_.value, owner_id: owner.value, next_action: nextA.value, next_on: nextOn.value,
        notes: notes.value } });
      close(); toast(tx('saved')); await refresh();
    } catch { /* shown */ }
  });
}

// ---------- customers ----------
function customersView() {
  const ql = q.toLowerCase();
  const list = custs.filter((c) => (!fStatus || c.status === fStatus) && (!ql || [c.code, c.name, c.name_th ?? '', c.industry ?? '', c.province ?? ''].some((v) => v.toLowerCase().includes(ql))));
  const search = h('input', { type: 'search', placeholder: tx('searchCust'), value: q });
  search.addEventListener('input', () => { q = search.value; const pos = search.selectionStart; render(); const s2 = document.querySelector<HTMLInputElement>('.filters input'); s2?.focus(); s2?.setSelectionRange(pos, pos); });
  return [
    h('div', { class: 'filters' }, search, h('select', { onchange: (e: Event) => { fStatus = (e.target as HTMLSelectElement).value; render(); } },
      opt('', tx('allStatus'), !fStatus), ['prospect', 'customer', 'inactive'].map((s) => opt(s, tx(('cs_' + s) as TKey), s === fStatus)))),
    card(`${tx('customers')} (${list.length})`, list.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('customer'), tx('status'), tx('industry'), tx('openLeads'), tx('owner'), tx('lastContact')].map((x) => h('th', null, x)))),
      h('tbody', null, list.map((c) => h('tr', { class: 'r', onclick: () => { custOpen = c; render(); } },
        h('td', null, h('span', { class: 'ref' }, c.code), ' ', cname(c), c.province ? h('div', { class: 'xs mut' }, c.province) : null),
        h('td', null, h('span', { class: `pill ${c.status === 'customer' ? 'grn' : c.status === 'prospect' ? 'amb' : ''}` }, tx(('cs_' + c.status) as TKey))),
        h('td', { class: 'sm' }, c.industry ?? '—'), h('td', { class: 'sm' }, c.open_leads ? `${c.open_leads} · ${money(Number(c.open_value))}` : '—'),
        h('td', { class: 'sm' }, c.owner_name ?? '—'), h('td', { class: 'sm' }, c.last_contact ? d(c.last_contact) : '—')))))) : h('div', { class: 'empty' }, custs.length ? tx('nothing') : tx('noCustomers')), { flush: true }),
  ];
}

function openCustomer(id: string) { const c = custs.find((x) => x.id === id); if (c) { tab = 'customers'; custOpen = c; history.replaceState(null, '', '#customers'); render(); } }

function customerView(c: Cust) {
  const cx = contacts.filter((x) => x.customer_id === c.id);
  const cl = leads.filter((l) => l.customer_id === c.id);
  const ca = acts.filter((a) => a.customer_id === c.id);
  const row = (label: string, v: string | null) => (v ? [h('dt', null, label), h('dd', null, v)] : null);
  const edit = may('customer.edit') && canEdit(c.owner_id);
  return [
    h('div', { class: 'filters' }, h('button', { class: 'btn', onclick: () => { custOpen = null; render(); } }, '← ' + tx('customers')),
      edit ? h('button', { class: 'btn', onclick: () => editCustomer(c) }, t('edit')) : null,
      may('lead.edit') ? h('button', { class: 'btn', onclick: () => editLead(undefined, c.id) }, '+ ' + tx('newLead')) : null,
      h('button', { class: 'btn p', onclick: () => logActivity({ customerId: c.id }) }, '+ ' + tx('logActivity'))),
    h('div', { class: 'grid2' },
      card(tx('details'), h('dl', { class: 'dl' },
        row(tx('status'), tx(('cs_' + c.status) as TKey)), row(tx('nameTh'), c.name_th), row(tx('industry'), c.industry), row(tx('size'), c.size ? tx(('sz_' + c.size) as TKey) : null),
        row(tx('companyNo'), c.company_no), row(tx('phone'), c.phone), row(tx('email'), c.email), row(tx('website'), c.website), row(tx('address'), [c.address, c.province].filter(Boolean).join(', ') || null),
        row(tx('source'), c.source ? srcLabel(c.source) : null), row(tx('owner'), c.owner_name), row(tx('notes'), c.notes))),
      card(`${tx('contacts')} (${cx.length})`, cx.length ? h('ul', { class: 'list' }, cx.map((x) => h('li', { class: edit ? 'r' : '', onclick: edit ? () => editContact(c, x) : undefined },
        h('div', { class: 'grow' }, h('div', null, h('b', null, x.full_name), x.position ? ` · ${x.position}` : '', x.is_primary ? [' ', h('span', { class: 'pill grn' }, tx('primary'))] : null,
          !x.active ? [' ', h('span', { class: 'pill' }, tx('inactiveC'))] : null),
          h('div', { class: 'xs mut' }, [x.phone, x.email, x.line_id ? 'LINE ' + x.line_id : null].filter(Boolean).join(' · ')))))) : h('div', { class: 'empty' }, tx('noContacts')), {
        flush: true, acts: may('customer.edit') ? [h('button', { class: 'btn sm', onclick: () => editContact(c) }, '+ ' + tx('addContact'))] : [],
      })),
    !isImpl() ? card(`${tx('leads')} (${cl.length})`, leadList(cl), { flush: true }) : null,
    card(`${tx('documents')} (${docs.filter((x) => x.customer_id === c.id).length})`, docList(docs.filter((x) => x.customer_id === c.id)), { flush: true,
      acts: [h('button', { class: 'btn sm', onclick: () => editDoc(undefined, { customer: c.id }) }, '+ ' + tx('addDocument'))] }),
    fbs.some((b) => b.customer_id === c.id) ? card(tx('feedback'), fbList(fbs.filter((b) => b.customer_id === c.id)), { flush: true }) : null,
    card(`${tx('activities')} (${ca.length})`, actList(ca), { flush: true }),
  ];
}

function editCustomer(c?: Cust) {
  const name = h('input', { required: true, value: c?.name ?? '', placeholder: tx('nameHint') });
  const nameTh = h('input', { value: c?.name_th ?? '' });
  const status = h('select', null, ['prospect', 'customer', 'inactive'].map((s) => opt(s, tx(('cs_' + s) as TKey), s === (c?.status ?? 'prospect'))));
  const industry = h('input', { value: c?.industry ?? '', list: 'industries' });
  const size = h('select', null, opt('', '—', !c?.size), ['small', 'medium', 'large', 'enterprise'].map((s) => opt(s, tx(('sz_' + s) as TKey), s === c?.size)));
  const companyNo = h('input', { value: c?.company_no ?? '' });
  const phone = h('input', { type: 'tel', value: c?.phone ?? '' });
  const email = h('input', { type: 'email', value: c?.email ?? '' });
  const website = h('input', { value: c?.website ?? '' });
  const address = h('textarea', { rows: 2 }, c?.address ?? '');
  const province = h('input', { value: c?.province ?? '' });
  const source = h('select', null, opt('', '—', !c?.source), SOURCES.map((s) => opt(s, tx(('src_' + s) as TKey), s === c?.source)));
  const owner = ownerSelect(c?.owner_id ?? null);
  const notes = h('textarea', { rows: 2 }, c?.notes ?? '');
  const { close } = sheet(c ? `${t('edit')} · ${c.code}` : tx('newCustomer'), [
    h('div', { class: 'fg' }, field(tx('companyName'), name), field(tx('nameTh'), nameTh), field(tx('status'), status), field(tx('industry'), industry),
      field(tx('size'), size), field(tx('companyNo'), companyNo, { help: tx('companyNoHelp') }), field(tx('phone'), phone), field(tx('email'), email),
      field(tx('website'), website), field(tx('province'), province), field(tx('source'), source), field(tx('owner'), owner)),
    field(tx('address'), address, { full: true }), field(tx('notes'), notes, { full: true }),
    h('datalist', { id: 'industries' }, [...new Set(custs.map((x) => x.industry).filter(Boolean))].map((v) => h('option', { value: v as string }))),
  ] as Node[], [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try {
      const r = await rpc<Cust>('bd_customer_save', { p: { id: c?.id ?? '', name: name.value, name_th: nameTh.value, status: status.value, industry: industry.value,
        size: size.value, company_no: companyNo.value, phone: phone.value, email: email.value, website: website.value, address: address.value, province: province.value,
        source: source.value, owner_id: owner.value, notes: notes.value } });
      close(); toast(tx('saved')); await loadAll(); tab = 'customers'; custOpen = custs.find((x) => x.id === r.id) ?? null; render();
    } catch { /* shown */ }
  });
}

function editContact(c: Cust, x?: Contact) {
  const name = h('input', { required: true, value: x?.full_name ?? '' });
  const pos = h('input', { value: x?.position ?? '' });
  const phone = h('input', { type: 'tel', value: x?.phone ?? '' });
  const email = h('input', { type: 'email', value: x?.email ?? '' });
  const line = h('input', { value: x?.line_id ?? '' });
  const primary = h('input', { type: 'checkbox', checked: x?.is_primary ?? !contacts.some((y) => y.customer_id === c.id) }) as HTMLInputElement;
  const active = h('input', { type: 'checkbox', checked: x?.active ?? true }) as HTMLInputElement;
  const notes = h('textarea', { rows: 2 }, x?.notes ?? '');
  const { close } = sheet(x ? `${t('edit')} · ${x.full_name}` : `${tx('addContact')} · ${cname(c)}`, [
    h('div', { class: 'mut sm' }, tx('contactHelp')),
    h('div', { class: 'fg' }, field(tx('contactName'), name), field(tx('position'), pos), field(tx('phone'), phone), field(tx('email'), email), field('LINE', line),
      h('label', { class: 'chk' }, primary, ' ', tx('primary')), x ? h('label', { class: 'chk' }, active, ' ', tx('stillThere')) : null),
    field(tx('notes'), notes, { full: true }),
  ] as Node[], [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try {
      await rpc('bd_contact_save', { p: { id: x?.id ?? '', customer_id: c.id, full_name: name.value, position: pos.value, phone: phone.value, email: email.value,
        line_id: line.value, is_primary: primary.checked, active: active.checked, notes: notes.value } });
      close(); toast(tx('saved')); await refresh();
    } catch { /* shown */ }
  });
}

// ---------- activities ----------
const kindIcon = (k: string) => ({ call: '☎', visit: '⌂', meeting: '◎', email: '✉', demo: '▶', note: '✎' } as Record<string, string>)[k] ?? '•';

function actList(list: Act[]) {
  if (!list.length) return h('div', { class: 'empty' }, tx('noActs'));
  return h('ul', { class: 'list' }, list.map((a) => h('li', { class: a.by_id === myId() || seesAll() ? 'r' : '', onclick: a.by_id === myId() || seesAll() ? () => logActivity({ act: a }) : undefined },
    h('span', { class: 'kico' }, kindIcon(a.kind)),
    h('div', { class: 'grow' },
      h('div', null, h('b', null, tx(('k_' + a.kind) as TKey)), ` · ${a.customer_name}`, a.lead_ref ? h('span', { class: 'xs mut' }, ` · ${a.lead_ref}`) : null, a.contact_name ? ` · ${a.contact_name}` : ''),
      h('div', { class: 'sm pre' }, a.summary),
      h('div', { class: 'xs mut' }, [`${a.by_name} · ${fmtDateTime(a.happened_at, lang)}`, a.next_on ? `${tx('next')} ${d(a.next_on)}${a.next_step ? ': ' + a.next_step : ''}` : null].filter(Boolean).join(' · '))))));
}

function activitiesView() {
  const [fk, fm] = [fStatus, fOwner];
  const list = acts.filter((a) => (!fk || a.kind === fk) && (fm !== 'me' || a.by_id === myId()));
  return [
    h('div', { class: 'filters' },
      h('select', { onchange: (e: Event) => { fStatus = (e.target as HTMLSelectElement).value; render(); } }, opt('', tx('allKinds'), !fk), KINDS.map((k) => opt(k, tx(('k_' + k) as TKey), k === fk))),
      h('select', { onchange: (e: Event) => { fOwner = (e.target as HTMLSelectElement).value; render(); } }, opt('', tx('everyone'), fm !== 'me'), opt('me', tx('mine'), fm === 'me'))),
    card(`${tx('activities')} (${list.length})`, actList(list), { flush: true }),
  ];
}

function logActivity(o: { lead?: Lead; customerId?: string; act?: Act } = {}) {
  if (!custs.length) { toast(tx('addCustomerFirst'), 'err'); return; }
  const a = o.act;
  const custId = a?.customer_id ?? o.lead?.customer_id ?? o.customerId ?? custOpen?.id;
  const cust = h('select', { required: true, disabled: Boolean(a || o.lead) || undefined }, custs.map((c) => opt(c.id, `${c.code} · ${cname(c)}`, c.id === custId))) as HTMLSelectElement;
  const lead = h('select', { disabled: Boolean(a) || undefined }) as HTMLSelectElement;
  const contact = h('select') as HTMLSelectElement;
  const fill = () => {
    lead.replaceChildren(opt('', tx('noLead'), !(a?.lead_id ?? o.lead?.id)), ...leads.filter((l) => l.customer_id === cust.value && (OPEN.includes(l.stage) || l.id === (a?.lead_id ?? o.lead?.id)))
      .map((l) => opt(l.id, `${l.ref} · ${l.title}`, l.id === (a?.lead_id ?? o.lead?.id))));
    contact.replaceChildren(opt('', '—', true), ...contacts.filter((x) => x.customer_id === cust.value && x.active).map((x) => opt(x.id, x.full_name, x.id === (a?.contact_id ?? o.lead?.contact_id))));
  };
  cust.addEventListener('change', fill); fill();
  const kind = h('select', null, KINDS.map((k) => opt(k, tx(('k_' + k) as TKey), k === (a?.kind ?? 'call'))));
  const local = (iso: string) => { const x = new Date(iso); return new Date(x.getTime() - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
  const when = h('input', { type: 'datetime-local', value: local(a?.happened_at ?? new Date().toISOString()) }) as HTMLInputElement;
  const summary = h('textarea', { rows: 3, required: true }, a?.summary ?? '');
  const nextStep = h('input', { value: a?.next_step ?? '', placeholder: tx('nextHint') });
  const nextOn = h('input', { type: 'date', value: a?.next_on ?? '' });
  const { close } = sheet(a ? t('edit') : tx('logActivity'), [
    h('div', { class: 'fg' }, field(tx('customer'), cust), field(tx('lead'), lead), field(tx('kind'), kind), field(tx('when'), when), field(tx('contact'), contact)),
    field(tx('whatHappened'), summary, { full: true }),
    h('div', { class: 'fg' }, field(tx('nextAction'), nextStep), field(tx('nextOn'), nextOn, { help: tx('nextOnHelp') })),
  ] as Node[], [
    a ? h('button', { type: 'button', class: 'btn d', onclick: async () => {
      if (!confirm(tx('removeActAsk'))) return;
      try { await rpc('bd_activity_delete', { p_id: a.id }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
    } }, tx('remove')) : null,
    h('button', { type: 'submit', class: 'btn p' }, t('save'))] as Node[], async () => {
    try {
      await rpc('bd_activity_save', { p: { id: a?.id ?? '', customer_id: cust.value, lead_id: lead.value, contact_id: contact.value, kind: kind.value,
        happened_at: when.value ? new Date(when.value).toISOString() : '', summary: summary.value, next_step: nextStep.value, next_on: nextOn.value } });
      close(); toast(tx('saved')); await refresh();
    } catch { /* shown */ }
  });
}

// ---------- quotations ----------
type Cat = { key: string; en: string; th?: string; unit?: string; rate?: number };
type Settings = { categories: Cat[]; overhead_pct: number; target_margin_pct: number; approve_below_margin_pct: number; approve_above_amount: number; vat_pct: number;
  valid_days: number; payment_terms: string; terms: string; company_name: string; company_address: string; company_tax_no: string; company_phone: string;
  payment_terms_th: string; terms_th: string; company_name_th: string; company_address_th: string; print_lang: PLang };
type Quote = { id: string; ref: string; version: number; lead_id: string; lead_ref: string; lead_title: string; customer_id: string; customer_code: string; customer_name: string;
  customer_address: string | null; customer_company_no: string | null; contact_id: string | null; contact_name: string | null; contact_position: string | null;
  contact_email: string | null; contact_phone: string | null; owner_id: string | null; owner_name: string | null; title: string; title_th: string | null;
  payment_terms_th: string | null; delivery_th: string | null; terms_th: string | null; customer_name_th: string | null;
  status: 'draft' | 'approval' | 'approved' | 'rejected' | 'sent' | 'accepted' | 'declined' | 'superseded'; quote_date: string; valid_until: string | null;
  payment_terms: string | null; delivery: string | null; terms: string | null; notes: string | null; discount: number; overhead_pct: number; vat_pct: number;
  cost_total: number; price_total: number; margin_pct: number | null; needs_approval: boolean; approval_why: string | null; created_by: string; created_by_name: string;
  submitted_at: string | null; approved_by: string | null; approved_by_name: string | null; approved_at: string | null; approval_note: string | null; sent_at: string | null;
  decided_at: string | null; decision_note: string | null; net_price: number; vat_amount: number; grand_total: number; created_at: string };
type QLine = { id?: string; quote_id?: string; sort?: number; category: string; description: string; qty: number; unit: string | null; unit_cost: number; unit_price: number;
  supplier: string | null; show_on_quote: boolean; catalog_id?: string | null; grp?: string | null; description_th?: string | null; grp_th?: string | null };
let quotes: Quote[] = [], qlines: QLine[] = [];
let cfg: Settings;
let quoteOpen: Quote | null = null;
let qEdit: { q?: Quote; leadId: string; lines: QLine[] } | null = null;
let qTab: 'draft' | 'approval' | 'out' | 'closed' = 'draft';

const num = (v: unknown) => Number(v ?? 0);
const catName = (k: string) => { const c = cfg.categories.find((x) => x.key === k); return c ? (lang === 'th' && c.th ? c.th : c.en) : k; };
const qLabel = (q: Quote) => `${q.ref}${q.version > 1 ? ' v' + q.version : ''}`;
const qPill = (q: Quote) => h('span', { class: `pill ${['approved', 'sent', 'accepted'].includes(q.status) ? 'grn' : ['rejected', 'declined'].includes(q.status) ? 'red' : q.status === 'approval' ? 'amb' : ''}` }, tx(('q_' + q.status) as TKey));
const canApproveQ = (q: Quote) => q.status === 'approval' && may('quote.approve') && q.created_by !== myId();
const canEditQ = (q: Quote) => may('quote.edit') && (q.created_by === myId() || canEdit(q.owner_id));
const quoteForMe = () => quotes.filter((q) => canApproveQ(q) || (q.status === 'rejected' && q.created_by === myId()));
const pct = (n: number | null) => (n == null ? '—' : `${Number(n).toFixed(1)}%`);

function linesFor(id: string) { return qlines.filter((l) => l.quote_id === id).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)); }

function quoteList(list: Quote[]) {
  if (!list.length) return h('div', { class: 'empty' }, tx('nothing'));
  return h('ul', { class: 'list' }, list.map((q) => h('li', { class: 'r', onclick: () => { quoteOpen = q; qEdit = null; render(); } },
    h('div', { class: 'grow' },
      h('div', null, h('span', { class: 'ref' }, qLabel(q)), ' ', h('b', null, q.title), ` · ${q.customer_name}`),
      h('div', { class: 'xs mut' }, [money(num(q.net_price)), `${tx('margin')} ${pct(q.margin_pct)}`, q.owner_name, d(q.quote_date),
        q.status === 'approval' && q.approval_why ? q.approval_why : null].filter(Boolean).join(' · '))),
    qPill(q))));
}

function quotesView() {
  const live = quotes.filter((q) => q.status !== 'superseded');
  const groups: Record<typeof qTab, Quote[]> = {
    draft: live.filter((q) => q.status === 'draft' || q.status === 'rejected'),
    approval: live.filter((q) => q.status === 'approval'),
    out: live.filter((q) => q.status === 'approved' || q.status === 'sent'),
    closed: live.filter((q) => q.status === 'accepted' || q.status === 'declined'),
  };
  const tabs: [typeof qTab, string][] = [['draft', tx('qDrafts')], ['approval', tx('qWaiting')], ['out', tx('qOut')], ['closed', tx('qClosed')]];
  return [h('div', { class: 'ptabs' }, tabs.map(([k, l]) => h('button', { class: qTab === k ? 'on' : '', onclick: () => { qTab = k; render(); } }, l, h('span', { class: 'n' }, String(groups[k].length))))),
    qTab === 'draft' ? h('div', { class: 'banner info' }, tx('quoteHelp')
      .replace('{m}', String(cfg.approve_below_margin_pct)).replace('{a}', money(cfg.approve_above_amount))) : null,
    card(null, quoteList(groups[qTab]), { flush: true })];
}

function newQuote(leadId?: string) {
  const open = leads.filter((l) => OPEN.includes(l.stage) && canEdit(l.owner_id));
  if (!open.length) { toast(tx('needLead'), 'err'); return; }
  const go = (id: string) => { qEdit = { leadId: id, lines: [{ category: cfg.categories[0].key, description: '', qty: 1, unit: cfg.categories[0].unit ?? null, unit_cost: 0, unit_price: 0, supplier: null, show_on_quote: true }] };
    quoteOpen = null; tab = 'quotes'; custOpen = null; history.replaceState(null, '', '#quotes'); render(); };
  if (leadId) { go(leadId); return; }
  const sel = h('select', null, open.map((l) => opt(l.id, `${l.ref} · ${l.title} · ${l.customer_name}`))) as HTMLSelectElement;
  const { close } = sheet(tx('newQuote'), [field(tx('lead'), sel, { full: true, help: tx('quoteLeadHelp') })], [h('button', { type: 'submit', class: 'btn p' }, tx('next'))],
    () => { close(); go(sel.value); });
}

/** Selling price that gives the target margin after overhead. */
function priceFor(cost: number) { const m = cfg.target_margin_pct / 100; return Math.round(cost * (1 + cfg.overhead_pct / 100) / (1 - m)); }

function quoteEditor() {
  const e = qEdit!;
  const lead = leads.find((l) => l.id === e.leadId);
  const q = e.q;
  const title = h('input', { required: true, value: q?.title ?? lead?.title ?? '' }) as HTMLInputElement;
  const custId = q?.customer_id ?? lead?.customer_id;
  const contact = h('select', null, opt('', '—', true), contacts.filter((x) => x.customer_id === custId && x.active).map((x) => opt(x.id, x.full_name, x.id === (q?.contact_id ?? lead?.contact_id)))) as HTMLSelectElement;
  const valid = h('input', { type: 'date', value: q?.valid_until ?? addDays(cfg.valid_days) }) as HTMLInputElement;
  const pay = h('input', { value: q?.payment_terms ?? cfg.payment_terms }) as HTMLInputElement;
  const titleTh = h('input', { value: q?.title_th ?? '' }) as HTMLInputElement;
  const payTh = h('input', { value: q?.payment_terms_th ?? cfg.payment_terms_th ?? '' }) as HTMLInputElement;
  const deliveryTh = h('input', { value: q?.delivery_th ?? '' }) as HTMLInputElement;
  const termsTh = h('textarea', { rows: 3 }, q?.terms_th ?? cfg.terms_th ?? '') as HTMLTextAreaElement;
  const delivery = h('input', { value: q?.delivery ?? '', placeholder: tx('deliveryHint') }) as HTMLInputElement;
  const discount = h('input', { type: 'number', min: 0, step: 100, value: q?.discount ?? 0 }) as HTMLInputElement;
  const terms = h('textarea', { rows: 3 }, q?.terms ?? cfg.terms) as HTMLTextAreaElement;
  const notes = h('textarea', { rows: 2, placeholder: tx('internalNotes') }, q?.notes ?? '') as HTMLTextAreaElement;
  const overhead = q?.overhead_pct ?? cfg.overhead_pct, vat = q?.vat_pct ?? cfg.vat_pct;
  const body = h('tbody');
  const totals = h('div', { class: 'qtot' });
  const recalc = () => {
    const cost = e.lines.reduce((s, l) => s + l.qty * l.unit_cost, 0), price = e.lines.reduce((s, l) => s + l.qty * l.unit_price, 0);
    const net = price - num(discount.value), full = cost * (1 + overhead / 100), m = net > 0 ? (net - full) / net * 100 : null;
    const why = [m == null || m < cfg.approve_below_margin_pct ? tx('whyMargin').replace('{m}', String(cfg.approve_below_margin_pct)) : null,
      net > cfg.approve_above_amount ? tx('whyAmount').replace('{a}', money(cfg.approve_above_amount)) : null].filter(Boolean);
    const r = (l: string, v: string, cls = '') => h('div', { class: 'tr ' + cls }, h('span', null, l), h('b', null, v));
    totals.replaceChildren(r(tx('costTotal'), money(cost)), r(`${tx('overhead')} ${overhead}%`, money(cost * overhead / 100)), r(tx('fullCost'), money(full), 'sep'),
      r(tx('priceTotal'), money(price)), r(tx('discount'), '−' + money(num(discount.value))), r(tx('netPrice'), money(net), 'sep'),
      r(tx('margin'), pct(m), m != null && m >= cfg.target_margin_pct ? 'ok' : 'warn'), r(`VAT ${vat}%`, money(net * vat / 100)), r(tx('grandTotal'), money(net * (1 + vat / 100)), 'sep'),
      why.length ? h('div', { class: 'banner warn' }, `${tx('needsApproval')}: ${why.join(', ')}`) : h('div', { class: 'banner info' }, tx('noApproval')));
  };
  const drawLines = () => {
    body.replaceChildren(...e.lines.map((l, i) => {
      const cat = h('select', { onchange: (ev: Event) => { l.category = (ev.target as HTMLSelectElement).value; const c = cfg.categories.find((x) => x.key === l.category);
        if (c?.unit && !l.unit) l.unit = c.unit; if (c?.rate && !l.unit_cost) l.unit_cost = c.rate; drawLines(); } },
        cfg.categories.map((c) => opt(c.key, lang === 'th' && c.th ? c.th : c.en, c.key === l.category)));
      const inp = (k: 'description' | 'description_th' | 'unit' | 'supplier', ph = '') => { const x = h('input', { value: (l[k] as string | null) ?? '', placeholder: ph }) as HTMLInputElement;
        x.addEventListener('input', () => { (l as Record<string, unknown>)[k] = x.value; }); return x; };
      const n = (k: 'qty' | 'unit_cost' | 'unit_price') => { const x = h('input', { type: 'number', min: 0, step: 'any', value: l[k], class: 'qn' }) as HTMLInputElement;
        x.addEventListener('input', () => { l[k] = num(x.value); lineCost.textContent = money(l.qty * l.unit_cost); lineTot.textContent = money(l.qty * l.unit_price); lineM.textContent = lm(); recalc2(); });
        return x; };
      const lm = () => (l.unit_price > 0 ? pct((l.unit_price - l.unit_cost * (1 + overhead / 100)) / l.unit_price * 100) : '—');
      const lineTot = h('span', null, money(l.qty * l.unit_price)), lineM = h('span', { class: 'xs mut' }, lm()), lineCost = h('span', { class: 'xs mut' }, money(l.qty * l.unit_cost));
      const show = h('input', { type: 'checkbox', checked: l.show_on_quote, title: tx('showOnQuote') }) as HTMLInputElement;
      show.addEventListener('change', () => { l.show_on_quote = show.checked; });
      return h('tr', null, h('td', null, cat), h('td', null, l.grp ? h('div', { class: 'grptag' }, l.grp) : null, inp('description', tx('descHint')), inp('description_th', tx('descThHint')), inp('supplier', tx('supplierHint'))), h('td', null, n('qty')), h('td', null, inp('unit')),
        h('td', null, n('unit_cost')), h('td', null, n('unit_price')), h('td', { class: 'num' }, lineCost), h('td', { class: 'num' }, lineTot, h('br'), lineM), h('td', null, show),
        h('td', null, h('button', { type: 'button', class: 'btn sm ghost', title: tx('removeLine'), onclick: () => { e.lines.splice(i, 1); drawLines(); } }, '×')));
    }));
    recalc(); showCost();
  };
  const costBox = h('div', { class: 'kpis' });
  const totalPrice = h('input', { type: 'number', min: 0, step: 1000, placeholder: tx('totalPriceHint') }) as HTMLInputElement;
  const showCost = () => {
    const cost = e.lines.reduce((s, l) => s + l.qty * l.unit_cost, 0), full = cost * (1 + overhead / 100);
    costBox.replaceChildren(kpi(money(cost), tx('costTotal')), kpi(money(full), `${tx('fullCost')} (+${overhead}%)`),
      kpi(money(Math.round(full / (1 - cfg.target_margin_pct / 100))), tx('priceAtTarget').replace('{m}', String(cfg.target_margin_pct))),
      kpi(money(full / (1 - cfg.approve_below_margin_pct / 100)), tx('lowestNoApproval').replace('{m}', String(cfg.approve_below_margin_pct))));
  };
  const oldRecalc = recalc;
  const recalc2 = () => { oldRecalc(); showCost(); };
  const useMargin = () => { for (const l of e.lines) l.unit_price = priceFor(l.unit_cost); drawLines(); };
  const spread = () => {
    const want = num(totalPrice.value) + num(discount.value); const cost = e.lines.reduce((s, l) => s + l.qty * l.unit_cost, 0);
    if (!want || !cost) { toast(tx('spreadNeed'), 'err'); return; }
    for (const l of e.lines) l.unit_price = l.qty ? Math.round(l.unit_cost * want / cost * 100) / 100 : 0;
    drawLines();
  };
  const addFromCatalog = () => pickCatalog((rows) => { e.lines.push(...rows); drawLines(); });
  discount.addEventListener('input', recalc2);
  drawLines();
  const save = async (submit: boolean) => {
    if (!title.value.trim()) { toast(tx('needTitle'), 'err'); return; }
    try {
      const r = await rpc<Quote>('bd_quote_save', { p: { id: q?.id ?? '', lead_id: e.leadId, title: title.value, contact_id: contact.value, valid_until: valid.value,
        payment_terms: pay.value, delivery: delivery.value, discount: discount.value, terms: terms.value, notes: notes.value,
        title_th: titleTh.value, payment_terms_th: payTh.value, delivery_th: deliveryTh.value, terms_th: termsTh.value,
        lines: e.lines.map((l) => ({ ...l, unit: l.unit ?? '', supplier: l.supplier ?? '', catalog_id: l.catalog_id ?? '', grp: l.grp ?? '', description_th: l.description_th ?? '', grp_th: l.grp_th ?? '' })) } });
      let s = r;
      if (submit) s = await rpc<Quote>('bd_quote_submit', { p_id: r.id });
      toast(submit ? (s.status === 'approval' ? tx('sentForApproval') : tx('approvedAuto')) : tx('saved'));
      qEdit = null; await loadAll(); quoteOpen = quotes.find((x) => x.id === r.id) ?? null; render();
    } catch { /* shown */ }
  };
  return [
    h('div', { class: 'filters' }, h('button', { class: 'btn', onclick: () => { qEdit = null; render(); } }, '← ' + tx('cancel')),
      h('span', { class: 'grow' }), h('button', { class: 'btn', onclick: () => save(false) }, tx('saveDraft')), may('quote.submit') ? h('button', { class: 'btn p', onclick: () => save(true) }, tx('submitQuote')) : null),
    card(`${q ? qLabel(q) : tx('newQuote')} · ${lead?.customer_name ?? ''}`, h('div', { class: 'fg' }, field(tx('quoteTitle'), title), field(tx('quoteTitleTh'), titleTh), field(tx('contact'), contact),
      field(tx('validUntil'), valid), field(tx('paymentTerms'), pay), field(tx('paymentTermsTh'), payTh), field(tx('delivery'), delivery), field(tx('deliveryTh'), deliveryTh))),
    card(tx('costLines'), [h('div', { class: 'tw' }, h('table', { class: 't qlines' },
      h('thead', null, h('tr', null, [tx('category'), tx('description'), tx('qty'), tx('unit'), tx('unitCost'), tx('unitPrice'), tx('lineCost'), tx('amount'), tx('onQuote'), ''].map((x) => h('th', null, x)))), body)),
      h('div', { class: 'row pad' }, h('button', { type: 'button', class: 'btn sm p', onclick: addFromCatalog }, '+ ' + tx('addFromCatalog')),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { const c = cfg.categories[0];
        e.lines.push({ category: c.key, description: '', qty: 1, unit: c.unit ?? null, unit_cost: c.rate ?? 0, unit_price: 0, supplier: null, show_on_quote: true }); drawLines(); } }, '+ ' + tx('addLine')),
        h('span', { class: 'xs mut' }, tx('costFirstHelp')))], { flush: true }),
    card(tx('costAndPricing'), [costBox, h('div', { class: 'row pad0' },
      h('button', { type: 'button', class: 'btn sm', onclick: useMargin }, tx('useTarget').replace('{m}', String(cfg.target_margin_pct))),
      h('span', { class: 'xs mut' }, tx('or')), totalPrice, h('button', { type: 'button', class: 'btn sm', onclick: spread }, tx('spreadPrice'))),
      h('div', { class: 'xs mut' }, tx('pricingHelp'))]),
    h('div', { class: 'grid2' }, card(tx('termsNotes'), [field(tx('discount'), discount), field(tx('terms'), terms, { full: true }), field(tx('termsTh'), termsTh, { full: true }), field(tx('notes'), notes, { full: true })]), card(tx('totals'), totals)),
  ];
}

function quoteView(q: Quote) {
  const ls = linesFor(q.id);
  const versions = quotes.filter((x) => x.ref === q.ref).sort((a, b) => b.version - a.version);
  const act = async (fn: string, args: Record<string, unknown>, msg: string) => {
    try { const r = await rpc<Quote>(fn, args); toast(msg); await loadAll(); quoteOpen = quotes.find((x) => x.id === (r?.id ?? q.id)) ?? null; render(); } catch { /* shown */ }
  };
  const decide = (ok: boolean) => {
    const note = h('textarea', { rows: 2, required: !ok || undefined });
    const { close } = sheet(`${ok ? tx('approve') : tx('sendBack')} · ${qLabel(q)}`, [h('div', { class: 'sm' }, `${q.title} · ${money(num(q.net_price))} · ${tx('margin')} ${pct(q.margin_pct)}`),
      field(ok ? tx('note') : tx('whatChange'), note, { full: true })], [h('button', { type: 'submit', class: 'btn p' }, ok ? tx('approve') : tx('sendBack'))], async () => {
      if (!(await ensureMfa(root, render))) return; close(); await act('bd_quote_decide', { p_id: q.id, p_approve: ok, p_note: note.value.trim() || null }, tx('saved'));
    });
  };
  const result = (status: 'accepted' | 'declined') => {
    const note = h('textarea', { rows: 2 });
    const { close } = sheet(`${tx(status === 'accepted' ? 'markAccepted' : 'markDeclined')} · ${qLabel(q)}`, [field(tx('note'), note, { full: true })],
      [h('button', { type: 'submit', class: 'btn p' }, tx(status === 'accepted' ? 'markAccepted' : 'markDeclined'))], async () => {
        close(); await act('bd_quote_mark', { p_id: q.id, p_status: status, p_note: note.value.trim() || null }, tx('saved'));
        if (status === 'accepted') toast(tx('acceptedHint'));
      });
  };
  const edit = canEditQ(q);
  return [
    h('div', { class: 'filters' }, h('button', { class: 'btn', onclick: () => { quoteOpen = null; render(); } }, '← ' + tx('quotes')),
      h('button', { class: 'btn', onclick: () => askPrint(q, ls) }, tx('print')),
      edit && (q.status === 'draft' || q.status === 'rejected') ? [h('button', { class: 'btn', onclick: () => { qEdit = { q, leadId: q.lead_id, lines: ls.map((l) => ({ ...l, qty: num(l.qty), unit_cost: num(l.unit_cost), unit_price: num(l.unit_price) })) }; render(); } }, t('edit')),
        may('quote.submit') ? h('button', { class: 'btn p', onclick: () => act('bd_quote_submit', { p_id: q.id }, tx('sentForApproval')) }, tx('submitQuote')) : null] : null,
      edit && q.status === 'draft' ? h('button', { class: 'btn ghost', onclick: () => { if (confirm(tx('removeDraftAsk'))) void act('bd_quote_delete', { p_id: q.id }, tx('saved')).then(() => { quoteOpen = null; render(); }); } }, tx('remove')) : null,
      canApproveQ(q) ? [h('button', { class: 'btn', onclick: () => decide(false) }, tx('sendBack')), h('button', { class: 'btn p', onclick: () => decide(true) }, tx('approve'))] : null,
      edit && may('quote.mark') && q.status === 'approved' ? h('button', { class: 'btn p', onclick: () => act('bd_quote_mark', { p_id: q.id, p_status: 'sent' }, tx('saved')) }, tx('markSent')) : null,
      edit && may('quote.mark') && q.status === 'sent' ? [h('button', { class: 'btn', onclick: () => result('declined') }, tx('markDeclined')), h('button', { class: 'btn p', onclick: () => result('accepted') }, tx('markAccepted'))] : null,
      edit && ['approved', 'sent', 'rejected', 'declined', 'approval'].includes(q.status) && versions[0].id === q.id ? h('button', { class: 'btn', onclick: () => act('bd_quote_revise', { p_id: q.id }, tx('newVersionMade')) }, tx('newVersion')) : null),
    h('div', { class: 'kpis' }, kpi(money(num(q.net_price)), tx('netPrice')), kpi(money(num(q.cost_total) * (1 + num(q.overhead_pct) / 100)), tx('fullCost')),
      kpi(pct(q.margin_pct), tx('margin'), q.margin_pct != null && q.margin_pct < cfg.approve_below_margin_pct ? 'red' : ''), kpi(money(num(q.grand_total)), tx('grandTotal'))),
    h('div', { class: 'row' }, qPill(q), q.approval_why && q.status === 'approval' ? h('span', { class: 'sm' }, `${tx('needsApproval')}: ${q.approval_why}`) : null),
    q.approval_note && q.approved_by_name ? h('div', { class: `banner ${q.status === 'rejected' ? 'warn' : 'info'}` }, `${q.approved_by_name}: ${q.approval_note}`) : null,
    q.decision_note ? h('div', { class: 'banner info' }, q.decision_note) : null,
    card(`${q.title} · ${q.customer_name}`, h('dl', { class: 'dl' },
      [[tx('lead'), `${q.lead_ref} · ${q.lead_title}`], [tx('contact'), q.contact_name], [tx('owner'), q.owner_name], [tx('quoteDate'), d(q.quote_date)], [tx('validUntil'), d(q.valid_until)],
        [tx('paymentTerms'), q.payment_terms], [tx('delivery'), q.delivery], [tx('madeBy'), `${q.created_by_name} · ${fmtDateTime(q.created_at, lang)}`],
        [tx('approvedBy'), q.approved_by_name && q.status !== 'rejected' ? `${q.approved_by_name} · ${fmtDateTime(q.approved_at!, lang)}` : q.approved_at ? tx('noApprovalNeeded') : null],
        [tx('notes'), q.notes]].filter(([, v]) => v).flatMap(([k, v]) => [h('dt', null, k as string), h('dd', null, v as string)]))),
    card(tx('costLines'), h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('category'), tx('description'), tx('qty'), tx('unitCost'), tx('unitPrice'), tx('amount'), tx('margin')].map((x) => h('th', null, x)))),
      h('tbody', null, ls.map((l) => h('tr', null, h('td', { class: 'sm' }, catName(l.category)),
        h('td', null, l.grp ? h('div', { class: 'grptag' }, l.grp) : null, l.description, l.supplier ? h('div', { class: 'xs mut' }, l.supplier) : null, !l.show_on_quote ? h('div', { class: 'xs mut' }, tx('hiddenOnQuote')) : null),
        h('td', { class: 'sm' }, `${num(l.qty)} ${l.unit ?? ''}`), h('td', { class: 'sm num' }, money(num(l.unit_cost))), h('td', { class: 'sm num' }, money(num(l.unit_price))),
        h('td', { class: 'sm num' }, money(num(l.qty) * num(l.unit_price))),
        h('td', { class: 'sm num' }, num(l.unit_price) > 0 ? pct((num(l.unit_price) - num(l.unit_cost) * (1 + num(q.overhead_pct) / 100)) / num(l.unit_price) * 100) : '—')))))), { flush: true }),
    versions.length > 1 ? card(tx('versions'), quoteList(versions), { flush: true }) : null,
  ];
}

type PLang = 'en' | 'th' | 'both';
const PL: Record<string, [string, string]> = {
  title: ['QUOTATION', 'ใบเสนอราคา'], no: ['No.', 'เลขที่'], date: ['Date', 'วันที่'], valid: ['Valid until', 'ยืนราคาถึง'], tax: ['Tax ID', 'เลขประจำตัวผู้เสียภาษี'],
  to: ['To', 'เรียน'], attn: ['Attn', 'ถึง'], subject: ['Subject', 'เรื่อง'], desc: ['Description', 'รายการ'], qty: ['Qty', 'จำนวน'], unit: ['Unit', 'หน่วย'],
  price: ['Unit price', 'ราคาต่อหน่วย'], amount: ['Amount', 'จำนวนเงิน'], subtotal: ['Subtotal', 'รวมเป็นเงิน'], discount: ['Discount', 'ส่วนลด'], net: ['Net', 'ยอดสุทธิ'],
  vat: ['VAT', 'ภาษีมูลค่าเพิ่ม'], grand: ['Grand total (THB)', 'รวมทั้งสิ้น (บาท)'], payment: ['Payment', 'การชำระเงิน'], delivery: ['Delivery', 'การส่งมอบ'],
  terms: ['Terms and conditions', 'ข้อกำหนดและเงื่อนไข'], prepared: ['Prepared by', 'ผู้จัดทำ'], authorised: ['Authorised signature', 'ผู้มีอำนาจลงนาม'],
  accepted: ['Accepted by customer', 'ผู้ยืนยันการสั่งซื้อ'], services: ['Services and other costs', 'ค่าบริการและค่าใช้จ่ายอื่น'], set: ['set', 'ชุด'], lot: ['lot', 'งาน'],
};

/** Ask which language to print in, then print. */
function askPrint(q: Quote, ls: QLine[]) {
  const sel = h('select', null, opt('en', 'English', cfg.print_lang === 'en'), opt('th', 'ภาษาไทย', cfg.print_lang === 'th'), opt('both', 'English + ภาษาไทย', (cfg.print_lang ?? 'both') === 'both')) as HTMLSelectElement;
  const missing = (!q.title_th || ls.some((l) => l.show_on_quote && !l.description_th && !l.grp_th) || !cfg.company_name_th);
  const { close } = sheet(tx('print'), [field(tx('printLang'), sel), missing ? h('div', { class: 'mut sm' }, tx('thaiMissing')) : null] as Node[],
    [h('button', { type: 'submit', class: 'btn p' }, tx('print'))], () => { close(); printQuote(q, ls, sel.value as PLang); });
}

function printQuote(q: Quote, ls: QLine[], lang2: PLang) {
  document.querySelector('.printdoc')?.remove();
  const L = (k: string) => (lang2 === 'en' ? PL[k][0] : lang2 === 'th' ? PL[k][1] : `${PL[k][0]} / ${PL[k][1]}`);
  /** Text in the chosen language; both shows English with the Thai under it. */
  const T = (en: string | null | undefined, th: string | null | undefined): Node | string => {
    if (lang2 === 'en') return en ?? '';
    if (lang2 === 'th') return th || en || '';
    return th && th !== en ? h('span', null, en ?? '', h('br'), h('span', { class: 'pth' }, th)) : en ?? '';
  };
  const rowsP: { key: string; en: string; th: string | null; qty: number; unit: string; unit_price: number; amount: number }[] = [];
  for (const l of ls.filter((x) => x.show_on_quote)) {
    const amt = num(l.qty) * num(l.unit_price);
    const g = l.grp ? rowsP.find((r) => r.key === 'g:' + l.grp) : undefined;
    if (g) { g.amount += amt; g.unit_price = g.amount; }
    else rowsP.push(l.grp ? { key: 'g:' + l.grp, en: l.grp, th: l.grp_th ?? null, qty: 1, unit: L('set'), unit_price: amt, amount: amt }
      : { key: 'l:' + rowsP.length, en: l.description, th: l.description_th ?? null, qty: num(l.qty), unit: l.unit ?? '', unit_price: num(l.unit_price), amount: amt });
  }
  const hiddenTotal = ls.filter((l) => !l.show_on_quote).reduce((s, l) => s + num(l.qty) * num(l.unit_price), 0);
  const m = (n: number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dd = (iso: string | null) => (iso ? fmtDate(iso, lang2 === 'th' ? 'th' : 'en') : '');
  const pay = lang2 === 'th' ? q.payment_terms_th || q.payment_terms : q.payment_terms;
  const doc = h('div', { class: 'printdoc' },
    h('div', { class: 'phd' }, h('div', null,
      h('div', { class: 'pco' }, T(cfg.company_name || cfg.company_name_th || ' ', cfg.company_name_th)),
      h('div', { class: 'pre sm' }, T(cfg.company_address || cfg.company_address_th, cfg.company_address_th)),
      cfg.company_tax_no ? h('div', { class: 'sm' }, `${L('tax')} ${cfg.company_tax_no}`) : null, cfg.company_phone ? h('div', { class: 'sm' }, cfg.company_phone) : null),
      h('div', { class: 'pttl' }, h('div', null, L('title')), h('div', { class: 'sm' }, `${L('no')} ${qLabel(q)}`), h('div', { class: 'sm' }, `${L('date')} ${dd(q.quote_date)}`),
        q.valid_until ? h('div', { class: 'sm' }, `${L('valid')} ${dd(q.valid_until)}`) : null)),
    h('div', { class: 'pto' }, h('div', { class: 'xs' }, L('to')), h('b', null, T(q.customer_name, q.customer_name_th)), q.customer_address ? h('div', { class: 'pre' }, q.customer_address) : null,
      q.customer_company_no ? h('div', null, `${L('tax')} ${q.customer_company_no}`) : null,
      q.contact_name ? h('div', null, `${L('attn')}: ${q.contact_name}${q.contact_position ? ', ' + q.contact_position : ''}`) : null),
    h('div', { class: 'psub' }, `${L('subject')}: `, T(q.title, q.title_th)),
    h('table', { class: 'ptab' }, h('thead', null, h('tr', null, ['#', L('desc'), L('qty'), L('unit'), L('price'), L('amount')].map((x) => h('th', null, x)))),
      h('tbody', null, rowsP.map((l, i) => h('tr', null, h('td', null, String(i + 1)), h('td', null, T(l.en, l.th)), h('td', { class: 'num' }, String(l.qty)), h('td', null, l.unit),
        h('td', { class: 'num' }, m(l.unit_price)), h('td', { class: 'num' }, m(l.amount)))),
        hiddenTotal ? h('tr', null, h('td', null, String(rowsP.length + 1)), h('td', null, L('services')), h('td', { class: 'num' }, '1'), h('td', null, L('lot')),
          h('td', { class: 'num' }, m(hiddenTotal)), h('td', { class: 'num' }, m(hiddenTotal))) : null)),
    h('div', { class: 'ptot' }, [[L('subtotal'), num(q.price_total)], ...(num(q.discount) ? [[L('discount'), -num(q.discount)]] : []), [L('net'), num(q.net_price)],
      [`${L('vat')} ${num(q.vat_pct)}%`, num(q.vat_amount)], [L('grand'), num(q.grand_total)]].map(([l, v]) => h('div', null, h('span', null, l as string), h('b', null, m(v as number))))),
    pay ? h('div', { class: 'sm' }, `${L('payment')}: `, lang2 === 'both' ? T(q.payment_terms, q.payment_terms_th) : pay) : null,
    q.delivery || q.delivery_th ? h('div', { class: 'sm' }, `${L('delivery')}: `, T(q.delivery || q.delivery_th, q.delivery_th)) : null,
    q.terms || q.terms_th ? h('div', { class: 'sm pterms' }, h('b', null, L('terms')), h('div', { class: 'pre' }, T(q.terms || q.terms_th, q.terms_th))) : null,
    h('div', { class: 'psig' }, h('div', null, h('div', { class: 'line' }), `${L('prepared')}: ${q.owner_name ?? q.created_by_name}`),
      h('div', null, h('div', { class: 'line' }), L('authorised')), h('div', null, h('div', { class: 'line' }), L('accepted'))));
  document.body.append(doc);
  window.print();
  setTimeout(() => doc.remove(), 1000);
}

// ---------- settings ----------
function settingsView() {
  const s = cfg;
  const n = (v: number, step = 1) => h('input', { type: 'number', min: 0, step, value: v }) as HTMLInputElement;
  const f = { overhead: n(s.overhead_pct, 0.5), target: n(s.target_margin_pct, 0.5), below: n(s.approve_below_margin_pct, 0.5), above: n(s.approve_above_amount, 10000),
    vat: n(s.vat_pct, 0.5), valid: n(s.valid_days), pay: h('input', { value: s.payment_terms }) as HTMLInputElement, terms: h('textarea', { rows: 4 }, s.terms) as HTMLTextAreaElement,
    co: h('input', { value: s.company_name }) as HTMLInputElement, addr: h('textarea', { rows: 2 }, s.company_address) as HTMLTextAreaElement,
    tax: h('input', { value: s.company_tax_no }) as HTMLInputElement, phone: h('input', { value: s.company_phone }) as HTMLInputElement,
    coTh: h('input', { value: s.company_name_th ?? '' }) as HTMLInputElement, addrTh: h('textarea', { rows: 2 }, s.company_address_th ?? '') as HTMLTextAreaElement,
    payTh: h('input', { value: s.payment_terms_th ?? '' }) as HTMLInputElement, termsTh: h('textarea', { rows: 4 }, s.terms_th ?? '') as HTMLTextAreaElement,
    plang: h('select', null, opt('en', 'English', s.print_lang === 'en'), opt('th', 'ภาษาไทย', s.print_lang === 'th'), opt('both', 'English + ภาษาไทย', (s.print_lang ?? 'both') === 'both')) as HTMLSelectElement };
  const save = async () => {
    if (!(await ensureMfa(root, render))) return;
    try {
      cfg = await rpc<Settings>('bd_settings_save', { p: { categories: cfg.categories, overhead_pct: num(f.overhead.value), target_margin_pct: num(f.target.value),
        approve_below_margin_pct: num(f.below.value), approve_above_amount: num(f.above.value), vat_pct: num(f.vat.value), valid_days: num(f.valid.value),
        payment_terms: f.pay.value, terms: f.terms.value, company_name: f.co.value, company_address: f.addr.value, company_tax_no: f.tax.value, company_phone: f.phone.value,
        company_name_th: f.coTh.value, company_address_th: f.addrTh.value, payment_terms_th: f.payTh.value, terms_th: f.termsTh.value, print_lang: f.plang.value } });
      toast(tx('saved')); render();
    } catch { /* shown */ }
  };
  return [
    h('div', { class: 'banner info' }, tx('settingsHelp')),
    card(tx('marginsApproval'), h('div', { class: 'fg' }, field(tx('overheadPct'), f.overhead, { help: tx('overheadHelp') }), field(tx('targetMargin'), f.target, { help: tx('targetHelp') }),
      field(tx('approveBelow'), f.below, { help: tx('approveBelowHelp') }), field(tx('approveAbove'), f.above, { help: tx('approveAboveHelp') }),
      field(tx('vatPct'), f.vat), field(tx('validDays'), f.valid))),
    card(tx('printHeader'), [h('div', { class: 'fg' }, field(tx('companyName'), f.co), field(tx('companyNameTh'), f.coTh), field(tx('address'), f.addr), field(tx('addressTh'), f.addrTh),
      field(tx('taxNo'), f.tax), field(tx('phone'), f.phone), field(tx('paymentTerms'), f.pay), field(tx('paymentTermsTh'), f.payTh), field(tx('defaultPrintLang'), f.plang)),
      field(tx('defaultTerms'), f.terms, { full: true }), field(tx('defaultTermsTh'), f.termsTh, { full: true })]),
    h('div', { class: 'filters' }, h('button', { class: 'btn p', onclick: save }, t('save'))),
  ];
}

// ---------- catalog ----------
type Item = { id: string; code: string; kind: 'product' | 'service'; name: string; name_th: string | null; category: string; unit: string | null; cost: number;
  list_price: number | null; supplier: string | null; description: string | null; active: boolean; parts: number; used_in: number };
type Part = { id?: string; item_id?: string; sort?: number; category: string; description: string; description_th?: string | null; qty: number; unit: string | null; unit_cost: number; supplier: string | null };
let items: Item[] = [], parts: Part[] = [];
let cq = '', cKind = '';
let catTab: 'items' | 'types' = 'items';
const canCatalog = () => may('catalog.edit');
const iname = (i: Item) => (lang === 'th' && i.name_th ? i.name_th : i.name);
const partsOf = (id: string) => parts.filter((p) => p.item_id === id).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

function catalogView() {
  const strip = h('div', { class: 'ptabs' }, ([['items', tx('itemsTab'), items.length], ['types', tx('costCategories'), cfg.categories.length]] as [typeof catTab, string, number][])
    .map(([k, l, n]) => h('button', { class: catTab === k ? 'on' : '', onclick: () => { catTab = k; render(); } }, l, h('span', { class: 'n' }, String(n)))));
  if (catTab === 'types') return [strip, costTypesView()];
  const ql = cq.toLowerCase();
  const list = items.filter((i) => (!cKind || i.kind === cKind) && (!ql || [i.code, i.name, i.name_th ?? '', i.supplier ?? '', catName(i.category)].some((v) => v.toLowerCase().includes(ql))));
  const search = h('input', { type: 'search', placeholder: tx('searchCatalog'), value: cq });
  search.addEventListener('input', () => { cq = search.value; const pos = search.selectionStart; render(); const s2 = document.querySelector<HTMLInputElement>('.filters input'); s2?.focus(); s2?.setSelectionRange(pos, pos); });
  return [strip,
    h('div', { class: 'filters' }, search, h('select', { onchange: (e: Event) => { cKind = (e.target as HTMLSelectElement).value; render(); } },
      opt('', tx('allKinds2'), !cKind), opt('product', tx('kProduct'), cKind === 'product'), opt('service', tx('kService'), cKind === 'service'))),
    h('div', { class: 'banner info' }, tx('catalogHelp')),
    card(`${tx('catalog')} (${list.length})`, list.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
      h('thead', null, h('tr', null, [tx('item'), tx('category'), tx('unit'), tx('itemCost'), tx('listPrice'), tx('usedIn')].map((x) => h('th', null, x)))),
      h('tbody', null, list.map((i) => h('tr', { class: 'r', onclick: () => editItem(i) },
        h('td', null, h('span', { class: 'ref' }, i.code), ' ', iname(i), !i.active ? [' ', h('span', { class: 'pill' }, tx('inactiveItem'))] : null,
          h('div', { class: 'xs mut' }, [i.kind === 'service' ? tx('kService') : tx('kProduct'), i.parts ? `${i.parts} ${tx('partsN')}` : null, i.supplier].filter(Boolean).join(' · '))),
        h('td', { class: 'sm' }, catName(i.category)), h('td', { class: 'sm' }, i.unit ?? '—'), h('td', { class: 'sm num' }, money(num(i.cost))),
        h('td', { class: 'sm num' }, i.list_price == null ? '—' : money(num(i.list_price))), h('td', { class: 'sm' }, String(i.used_in))))))) :
      h('div', { class: 'empty' }, items.length ? tx('nothing') : tx('noItems')), { flush: true }),
  ];
}

function editItem(i?: Item) {
  const ro = !canCatalog();
  const name = h('input', { required: true, value: i?.name ?? '', disabled: ro || undefined }) as HTMLInputElement;
  const nameTh = h('input', { value: i?.name_th ?? '', disabled: ro || undefined }) as HTMLInputElement;
  const kind = h('select', { disabled: ro || undefined }, opt('product', tx('kProduct'), (i?.kind ?? 'product') === 'product'), opt('service', tx('kService'), i?.kind === 'service')) as HTMLSelectElement;
  const cat = h('select', { disabled: ro || undefined }, cfg.categories.map((c) => opt(c.key, lang === 'th' && c.th ? c.th : c.en, c.key === i?.category))) as HTMLSelectElement;
  const unit = h('input', { value: i?.unit ?? '', disabled: ro || undefined }) as HTMLInputElement;
  const cost = h('input', { type: 'number', min: 0, step: 'any', value: i?.cost ?? 0, disabled: ro || undefined }) as HTMLInputElement;
  const list = h('input', { type: 'number', min: 0, step: 'any', value: i?.list_price ?? '', disabled: ro || undefined }) as HTMLInputElement;
  const supplier = h('input', { value: i?.supplier ?? '', disabled: ro || undefined }) as HTMLInputElement;
  const desc = h('textarea', { rows: 2, disabled: ro || undefined }, i?.description ?? '') as HTMLTextAreaElement;
  const active = h('input', { type: 'checkbox', checked: i?.active ?? true, disabled: ro || undefined }) as HTMLInputElement;
  const ps: Part[] = i ? partsOf(i.id).map((p) => ({ ...p, qty: num(p.qty), unit_cost: num(p.unit_cost) })) : [];
  const tbody = h('tbody'), sum = h('b');
  const total = () => { const t = ps.reduce((s, p) => s + p.qty * p.unit_cost, 0); sum.textContent = money(t); cost.disabled = ro || ps.length > 0; if (ps.length) cost.value = String(t); };
  const draw = () => { tbody.replaceChildren(...ps.map((p, k) => {
    const c = h('select', { disabled: ro || undefined, onchange: (e: Event) => { p.category = (e.target as HTMLSelectElement).value; const cc = cfg.categories.find((x) => x.key === p.category);
      if (cc?.unit && !p.unit) p.unit = cc.unit; if (cc?.rate && !p.unit_cost) p.unit_cost = cc.rate; draw(); } },
      cfg.categories.map((x) => opt(x.key, lang === 'th' && x.th ? x.th : x.en, x.key === p.category)));
    const t = (key: 'description' | 'description_th' | 'unit' | 'supplier') => { const x = h('input', { value: p[key] ?? '', disabled: ro || undefined }) as HTMLInputElement; x.addEventListener('input', () => { p[key] = x.value; }); return x; };
    const n = (key: 'qty' | 'unit_cost') => { const x = h('input', { type: 'number', min: 0, step: 'any', value: p[key], class: 'qn', disabled: ro || undefined }) as HTMLInputElement;
      x.addEventListener('input', () => { p[key] = num(x.value); lc.textContent = money(p.qty * p.unit_cost); total(); }); return x; };
    const lc = h('span', null, money(p.qty * p.unit_cost));
    return h('tr', null, h('td', null, c), h('td', null, t('description'), t('description_th')), h('td', null, n('qty')), h('td', null, t('unit')), h('td', null, n('unit_cost')), h('td', { class: 'num' }, lc),
      h('td', null, t('supplier')), h('td', null, ro ? null : h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { ps.splice(k, 1); draw(); } }, '×')));
  })); total(); };
  draw();
  const { close } = sheet(i ? `${i.code} · ${iname(i)}` : tx('newItem'), [
    h('div', { class: 'fg' }, field(tx('itemName'), name), field(tx('nameTh'), nameTh), field(tx('kind'), kind), field(tx('category'), cat), field(tx('unit'), unit),
      field(tx('supplier'), supplier), field(tx('itemCost'), cost, { help: tx('itemCostHelp') }), field(tx('listPrice'), list, { help: tx('listPriceHelp') })),
    field(tx('description'), desc, { full: true }),
    h('div', { class: 'dsec' }, tx('breakdown')), h('div', { class: 'xs mut' }, tx('breakdownHelp')),
    h('div', { class: 'tw' }, h('table', { class: 't qlines' }, h('thead', null, h('tr', null, [tx('category'), tx('description'), tx('qty'), tx('unit'), tx('unitCost'), tx('lineCost'), tx('supplier'), ''].map((x) => h('th', null, x)))), tbody)),
    h('div', { class: 'row' }, ro ? null : h('button', { type: 'button', class: 'btn sm', onclick: () => { const c = cfg.categories[0]; ps.push({ category: c.key, description: '', qty: 1, unit: c.unit ?? null, unit_cost: c.rate ?? 0, supplier: null }); draw(); } }, '+ ' + tx('addPart')),
      h('span', { class: 'grow' }), h('span', { class: 'sm' }, tx('itemCost') + ': '), sum),
    i ? h('label', { class: 'chk' }, active, ' ', tx('activeItem')) : null,
  ] as Node[], ro ? [] : [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try {
      await rpc('bd_catalog_save', { p: { id: i?.id ?? '', name: name.value, name_th: nameTh.value, kind: kind.value, category: cat.value, unit: unit.value, cost: cost.value,
        list_price: list.value, supplier: supplier.value, description: desc.value, active: active.checked, parts: ps } });
      close(); toast(tx('saved')); await refresh();
    } catch { /* shown */ }
  });
}

function costTypesView() {
  const ro = !may('settings');
  const cats = cfg.categories.map((c) => ({ ...c }));
  const used = (k: string) => items.filter((i) => i.category === k).length + parts.filter((p) => p.category === k).length;
  const tbody = h('tbody');
  const draw = () => tbody.replaceChildren(...cats.map((c, i) => {
    const inp = (k: 'en' | 'th' | 'unit') => { const x = h('input', { value: c[k] ?? '', disabled: ro || undefined }) as HTMLInputElement; x.addEventListener('input', () => { c[k] = x.value; }); return x; };
    const rate = h('input', { type: 'number', min: 0, step: 100, value: c.rate ?? '', disabled: ro || undefined }) as HTMLInputElement;
    rate.addEventListener('input', () => { c.rate = rate.value ? num(rate.value) : undefined; });
    const n = c.key ? used(c.key) : 0;
    return h('tr', null, h('td', null, inp('en')), h('td', null, inp('th')), h('td', null, inp('unit')), h('td', null, rate), h('td', { class: 'sm' }, String(n)),
      h('td', null, ro || cats.length < 2 ? null : h('button', { type: 'button', class: 'btn sm ghost', title: n ? tx('typeInUse') : tx('remove'), disabled: n > 0 || undefined,
        onclick: () => { cats.splice(i, 1); draw(); } }, '×')));
  }));
  draw();
  const save = async () => {
    if (!(await ensureMfa(root, render))) return;
    const out = cats.map((c) => ({ ...c, key: c.key || (c.en || 'cat').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'cat' + Math.random().toString(36).slice(2, 6) }));
    try { cfg = await rpc<Settings>('bd_settings_save', { p: { ...cfg, categories: out } }); toast(tx('saved')); render(); } catch { /* shown */ }
  };
  return [
    h('div', { class: 'banner info' }, ro ? tx('typesHelpRo') : tx('typesHelp')),
    card(null, [h('div', { class: 'tw' }, h('table', { class: 't qlines' }, h('thead', null, h('tr', null, [tx('nameEn'), tx('nameTh'), tx('defaultUnit'), tx('standardCost'), tx('usedByItems'), ''].map((x) => h('th', null, x)))), tbody)),
      ro ? null : h('div', { class: 'row pad' }, h('button', { type: 'button', class: 'btn sm', onclick: () => { cats.push({ key: '', en: '', th: '', unit: '' }); draw(); } }, '+ ' + tx('addCategory')),
        h('span', { class: 'grow' }), h('button', { type: 'button', class: 'btn p', onclick: save }, t('save')))] as Node[], { flush: true }),
  ];
}

/** Pick catalog items for a quotation. An item with parts becomes one line per part, grouped under the item's name. */
function pickCatalog(done: (rows: QLine[]) => void) {
  const live = items.filter((i) => i.active);
  if (!live.length) { toast(canCatalog() ? tx('noItemsYou') : tx('noItemsAsk'), 'err'); return; }
  const qty = new Map<string, number>();
  const search = h('input', { type: 'search', placeholder: tx('searchCatalog') }) as HTMLInputElement;
  const ul = h('ul', { class: 'list pick' }), tot = h('b', null, money(0));
  const sumUp = () => { tot.textContent = money([...qty].reduce((s, [id, n]) => s + n * num(live.find((x) => x.id === id)?.cost), 0)); };
  const draw = () => {
    const ql = search.value.toLowerCase();
    ul.replaceChildren(...live.filter((i) => !ql || [i.code, i.name, i.name_th ?? '', catName(i.category)].some((v) => v.toLowerCase().includes(ql))).map((i) => {
      const n = h('input', { type: 'number', min: 0, step: 'any', value: qty.get(i.id) ?? '', placeholder: '0', class: 'qn' }) as HTMLInputElement;
      n.addEventListener('input', () => { const v = num(n.value); if (v > 0) qty.set(i.id, v); else qty.delete(i.id); sumUp(); });
      return h('li', null, h('div', { class: 'grow' }, h('div', null, h('span', { class: 'ref' }, i.code), ' ', iname(i)),
        h('div', { class: 'xs mut' }, [catName(i.category), `${money(num(i.cost))} / ${i.unit ?? tx('unitWord')}`, i.parts ? `${i.parts} ${tx('partsN')}` : null].filter(Boolean).join(' · '))), n);
    }));
  };
  search.addEventListener('input', draw); draw();
  const { close } = sheet(tx('addFromCatalog'), [search, ul, h('div', { class: 'row' }, h('span', { class: 'grow sm' }, tx('pickCost')), tot)],
    [h('button', { type: 'submit', class: 'btn p' }, tx('addSelected'))], () => {
      const rows: QLine[] = [];
      for (const [id, n] of qty) {
        const i = live.find((x) => x.id === id)!; const ps = partsOf(id);
        if (!ps.length) rows.push({ category: i.category, description: i.name, description_th: i.name_th, qty: n, unit: i.unit, unit_cost: num(i.cost), unit_price: i.list_price == null ? 0 : num(i.list_price),
          supplier: i.supplier, show_on_quote: true, catalog_id: i.id, grp: null });
        else for (const p of ps) rows.push({ category: p.category, description: p.description, description_th: p.description_th ?? null, qty: num(p.qty) * n, unit: p.unit, unit_cost: num(p.unit_cost), unit_price: 0,
          supplier: p.supplier, show_on_quote: true, catalog_id: i.id, grp: n === 1 ? i.name : `${i.name} × ${n}`, grp_th: i.name_th ? (n === 1 ? i.name_th : `${i.name_th} × ${n}`) : null });
      }
      if (!rows.length) { toast(tx('pickNone'), 'err'); return; }
      close(); done(rows);
    });
}

// ---------- contracts ----------
type Contract = { id: string; ref: string; lead_id: string; lead_ref: string; lead_title: string; customer_id: string; customer_code: string; customer_name: string;
  quote_id: string | null; quote_ref: string | null; quote_version: number | null; owner_id: string | null; owner_name: string | null; title: string; customer_ref: string | null;
  value: number; payment_terms: string | null; signed_on: string | null; start_on: string | null; end_on: string | null; notice_days: number; auto_renew: boolean;
  file_path: string | null; status: 'draft' | 'signed' | 'ended' | 'renewed' | 'cancelled'; live_status: string; renew_by: string | null; end_note: string | null;
  renewed_from: string | null; handover_to: string | null; handover_name: string | null; handover_notes: string | null; handover_at: string | null; handover_by_name: string | null;
  accepted_at: string | null; accepted_note: string | null; notes: string | null; created_by: string; created_at: string };
let contracts: Contract[] = [];
let contractOpen: Contract | null = null;
let kTab: 'draft' | 'live' | 'renew' | 'handover' | 'ended' = 'live';
const LOST = ['price', 'competitor', 'timing', 'budget', 'no_decision', 'scope', 'other'];

const kLabel = (k: Contract) => tx(('ks_' + k.live_status) as TKey);
const kPill = (k: Contract) => h('span', { class: `pill ${['active', 'upcoming'].includes(k.live_status) ? 'grn' : k.live_status === 'expired' ? 'red' : k.live_status === 'draft' ? 'amb' : ''}` }, kLabel(k));
const canEditK = (k: Contract) => may('contract.edit') && (k.created_by === myId() || canEdit(k.owner_id));
const renewDue = (k: Contract) => k.status === 'signed' && k.renew_by != null && k.renew_by <= addDays(30);
const handoverWaiting = (k: Contract) => k.handover_at != null && !k.accepted_at;
const contractForMe = () => contracts.filter((k) => (handoverWaiting(k) && may('contract.accept') && (k.handover_to === myId() || (may('contract.accept_any') && k.handover_to == null)))
  || (k.status === 'draft' && k.owner_id === myId()) || (renewDue(k) && (k.owner_id === myId() || seesAll()))
  || (k.status === 'signed' && !k.handover_at && k.owner_id === myId()));

function contractList(list: Contract[]) {
  if (!list.length) return h('div', { class: 'empty' }, tx('nothing'));
  return h('ul', { class: 'list' }, list.map((k) => h('li', { class: 'r', onclick: () => { contractOpen = k; tab = 'contracts'; custOpen = null; quoteOpen = null; qEdit = null; render(); } },
    h('div', { class: 'grow' },
      h('div', null, h('span', { class: 'ref' }, k.ref), ' ', h('b', null, k.title), ` · ${k.customer_name}`),
      h('div', { class: 'xs mut' }, [money(num(k.value)), k.start_on || k.end_on ? `${d(k.start_on)} – ${d(k.end_on)}` : null, k.owner_name,
        renewDue(k) ? `${tx('renewBy')} ${d(k.renew_by)}` : null,
        handoverWaiting(k) ? `${tx('handedTo')} ${k.handover_name ?? '—'}` : k.accepted_at ? tx('handoverAccepted') : null].filter(Boolean).join(' · '))),
    renewDue(k) ? h('span', { class: 'pill amb' }, tx('renewSoon')) : kPill(k))));
}

function contractsView() {
  const g: Record<typeof kTab, Contract[]> = {
    draft: contracts.filter((k) => k.status === 'draft'),
    live: contracts.filter((k) => k.status === 'signed'),
    renew: contracts.filter((k) => renewDue(k)).sort((a, b) => (a.renew_by ?? '').localeCompare(b.renew_by ?? '')),
    handover: contracts.filter((k) => handoverWaiting(k) || (k.status === 'signed' && !k.handover_at)),
    ended: contracts.filter((k) => ['ended', 'renewed', 'cancelled'].includes(k.status)),
  };
  const tabs: [typeof kTab, string][] = [['live', tx('kLive')], ['draft', tx('kDraft')], ['renew', tx('kRenew')], ['handover', tx('kHandover')], ['ended', tx('kEnded')]];
  return [h('div', { class: 'ptabs' }, tabs.map(([k, l]) => h('button', { class: kTab === k ? 'on' : '', onclick: () => { kTab = k; render(); } }, l, h('span', { class: 'n' }, String(g[k].length))))),
    kTab === 'live' ? h('div', { class: 'banner info' }, tx('contractHelp')) : null,
    card(null, contractList(g[kTab]), { flush: true })];
}

async function openFile(path: string) {
  const { data, error } = await sb.storage.from('bd-contracts').download(path);
  if (error || !data) { toast(tx('fileFail'), 'err'); return; }
  const a = h('a', { href: URL.createObjectURL(data), target: '_blank', rel: 'noopener' }); document.body.append(a); a.click(); a.remove();
}

function contractView(k: Contract) {
  const edit = canEditK(k);
  const rowsK: [string, string | null][] = [[tx('customer'), `${k.customer_code} · ${k.customer_name}`], [tx('lead'), `${k.lead_ref} · ${k.lead_title}`],
    [tx('quotation'), k.quote_ref ? `${k.quote_ref}${(k.quote_version ?? 1) > 1 ? ' v' + k.quote_version : ''}` : null], [tx('customerRef'), k.customer_ref],
    [tx('value'), money(num(k.value))], [tx('paymentTerms'), k.payment_terms], [tx('signedOn'), d(k.signed_on) || null], [tx('period'), k.start_on || k.end_on ? `${d(k.start_on)} – ${d(k.end_on)}` : null],
    [tx('renewBy'), k.renew_by ? `${d(k.renew_by)} (${k.notice_days} ${tx('daysBefore')})${k.auto_renew ? ' · ' + tx('autoRenew') : ''}` : null], [tx('owner'), k.owner_name], [tx('notes'), k.notes],
    [tx('endNote'), k.end_note]];
  return [
    h('div', { class: 'filters' }, h('button', { class: 'btn', onclick: () => { contractOpen = null; render(); } }, '← ' + tx('contracts')),
      k.file_path ? h('button', { class: 'btn', onclick: () => openFile(k.file_path!) }, tx('openFile')) : null,
      edit && ['draft', 'signed'].includes(k.status) ? h('button', { class: 'btn', onclick: () => editContract(k) }, t('edit')) : null,
      edit && ['draft', 'signed'].includes(k.status) ? h('button', { class: k.status === 'draft' ? 'btn p' : 'btn', onclick: () => signContract(k) }, k.status === 'draft' ? tx('recordSigned') : tx('replaceFile')) : null,
      edit && may('contract.handover') && k.status === 'signed' ? h('button', { class: !k.handover_at ? 'btn p' : 'btn', onclick: () => handover(k) }, k.handover_at ? tx('handoverAgain') : tx('handoverBtn')) : null,
      handoverWaiting(k) && may('contract.accept') && (k.handover_to === myId() || may('contract.accept_any')) ? h('button', { class: 'btn p', onclick: () => acceptHandover(k) }, tx('acceptHandover')) : null,
      edit && k.status === 'signed' ? h('button', { class: 'btn', onclick: () => endContract(k, 'renewed') }, tx('renew')) : null,
      edit && k.status === 'signed' ? h('button', { class: 'btn ghost', onclick: () => endContract(k, 'ended') }, tx('endContract')) : null,
      edit && k.status === 'draft' ? h('button', { class: 'btn ghost', onclick: () => endContract(k, 'cancelled') }, tx('cancelDraft')) : null),
    h('div', { class: 'row' }, renewDue(k) ? h('span', { class: 'pill amb' }, tx('renewSoon')) : null, kPill(k)),
    renewDue(k) ? h('div', { class: 'banner warn' }, tx('renewBanner').replace('{d}', d(k.renew_by)).replace('{e}', d(k.end_on))) : null,
    card(k.title, h('dl', { class: 'dl' }, rowsK.filter(([, v]) => v).flatMap(([a, b]) => [h('dt', null, a), h('dd', null, b as string)]))),
    card(tx('handoverTitle'), k.handover_at ? h('dl', { class: 'dl' },
      h('dt', null, tx('handedTo')), h('dd', null, `${k.handover_name ?? '—'} · ${fmtDateTime(k.handover_at, lang)} · ${tx('by')} ${k.handover_by_name ?? ''}`),
      h('dt', null, tx('handoverNotes')), h('dd', null, k.handover_notes ?? ''),
      h('dt', null, tx('status')), h('dd', null, k.accepted_at ? `${tx('handoverAccepted')} · ${fmtDateTime(k.accepted_at, lang)}${k.accepted_note ? ' · ' + k.accepted_note : ''}` : tx('handoverWaiting')))
      : h('div', { class: 'empty' }, k.status === 'signed' ? tx('noHandoverYet') : tx('handoverAfterSign'))),
    card(`${tx('documents')} (${docs.filter((x) => x.contract_id === k.id).length})`, docList(docs.filter((x) => x.contract_id === k.id)), { flush: true,
      acts: [h('button', { class: 'btn sm', onclick: () => editDoc(undefined, { customer: k.customer_id, lead: k.lead_id, contract: k.id }) }, '+ ' + tx('addDocument'))] }),
    card(tx('feedback'), fbList(fbs.filter((b) => b.contract_id === k.id)), { flush: true,
      acts: k.status !== 'draft' ? [h('button', { class: 'btn sm', onclick: () => editFb({ contract: k }) }, '+ ' + tx('recordFeedback'))] : [] }),
  ];
}

function editContract(k?: Contract, leadId?: string) {
  const lead = leads.find((l) => l.id === (k?.lead_id ?? leadId));
  const qs = quotes.filter((q) => q.lead_id === lead?.id && ['sent', 'accepted'].includes(q.status));
  const quoteSel = h('select', { disabled: Boolean(k) || undefined }, opt('', tx('noQuote'), !k?.quote_id && !qs.length), qs.map((q, i) => opt(q.id, `${qLabel(q)} · ${money(num(q.net_price))}`, k ? q.id === k.quote_id : i === 0))) as HTMLSelectElement;
  const title = h('input', { required: true, value: k?.title ?? lead?.title ?? '' }) as HTMLInputElement;
  const cref = h('input', { value: k?.customer_ref ?? '', placeholder: tx('customerRefHint') }) as HTMLInputElement;
  const value = h('input', { type: 'number', min: 0, step: 1000, value: k?.value ?? '' , placeholder: tx('valueFromQuote') }) as HTMLInputElement;
  const pay = h('input', { value: k?.payment_terms ?? '' }) as HTMLInputElement;
  const start = h('input', { type: 'date', value: k?.start_on ?? '' }) as HTMLInputElement;
  const end = h('input', { type: 'date', value: k?.end_on ?? '' }) as HTMLInputElement;
  const notice = h('input', { type: 'number', min: 0, max: 365, value: k?.notice_days ?? 60 }) as HTMLInputElement;
  const auto = h('input', { type: 'checkbox', checked: k?.auto_renew ?? false }) as HTMLInputElement;
  const notes = h('textarea', { rows: 2 }, k?.notes ?? '') as HTMLTextAreaElement;
  const { close } = sheet(k ? `${t('edit')} · ${k.ref}` : tx('closeWon'), [
    !k ? h('div', { class: 'mut sm' }, tx('closeWonHelp')) : null,
    h('div', { class: 'fg' }, field(tx('quotation'), quoteSel), field(tx('contractTitle'), title), field(tx('customerRef'), cref), field(tx('value'), value),
      field(tx('paymentTerms'), pay), field(tx('startOn'), start), field(tx('endOn'), end), field(tx('noticeDays'), notice, { help: tx('noticeHelp') }),
      h('label', { class: 'chk' }, auto, ' ', tx('autoRenew'))),
    field(tx('notes'), notes, { full: true }),
  ] as Node[], [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try {
      const r = await rpc<Contract>('bd_contract_save', { p: { id: k?.id ?? '', lead_id: lead?.id ?? '', quote_id: quoteSel.value, title: title.value, customer_ref: cref.value,
        value: value.value, payment_terms: pay.value, start_on: start.value, end_on: end.value, notice_days: notice.value, auto_renew: auto.checked, notes: notes.value } });
      close(); toast(tx('saved')); await loadAll(); tab = 'contracts'; custOpen = null; quoteOpen = null; contractOpen = contracts.find((x) => x.id === r.id) ?? null; render();
    } catch { /* shown */ }
  });
}

function signContract(k: Contract) {
  const on = h('input', { type: 'date', required: true, value: k.signed_on ?? today(), max: today() }) as HTMLInputElement;
  const file = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg', required: !k.file_path || undefined }) as HTMLInputElement;
  const { close } = sheet(`${tx('recordSigned')} · ${k.ref}`, [h('div', { class: 'mut sm' }, tx('signHelp')),
    h('div', { class: 'fg' }, field(tx('signedOn'), on), field(tx('signedFile'), file, { help: k.file_path ? tx('fileReplaceHelp') : tx('fileHelp') }))] as Node[],
  [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    let path: string | null = null;
    const f = file.files?.[0];
    if (f) {
      if (f.size > 20e6) { toast(tx('fileBig'), 'err'); return; }
      const ext = f.type === 'application/pdf' ? 'pdf' : f.type === 'image/png' ? 'png' : 'jpg';
      path = `${k.id}/${crypto.randomUUID()}.${ext}`;
      const up = await sb.storage.from('bd-contracts').upload(path, f, { contentType: f.type, upsert: false });
      if (up.error) { toast(errText(up.error), 'err'); return; }
    }
    try { await rpc('bd_contract_sign', { p_id: k.id, p_signed_on: on.value, p_file: path }); close(); toast(tx('signedSaved')); await loadAll(); contractOpen = contracts.find((x) => x.id === k.id) ?? null; render(); } catch { /* shown */ }
  });
}

function handover(k: Contract) {
  const impl = people.filter((p) => p.role === 'implementation' || p.role === 'head');
  if (!impl.length) { toast(tx('noImpl'), 'err'); return; }
  const who = h('select', null, impl.map((p) => opt(p.id, `${p.full_name}${p.role === 'head' ? ' (' + tx('bdHead') + ')' : ''}`, p.id === k.handover_to))) as HTMLSelectElement;
  const q = quotes.find((x) => x.id === k.quote_id);
  const scope = q ? linesFor(q.id).filter((l) => l.show_on_quote).map((l) => `- ${l.grp ?? l.description} × ${num(l.qty)} ${l.unit ?? ''}`).filter((v, i, a) => a.indexOf(v) === i).join('\n') : '';
  const notes = h('textarea', { rows: 8, required: true }, k.handover_notes ?? tx('handoverTemplate').replace('{scope}', scope || '-').replace('{start}', d(k.start_on) || '-')) as HTMLTextAreaElement;
  const { close } = sheet(`${tx('handoverBtn')} · ${k.ref}`, [h('div', { class: 'mut sm' }, tx('handoverHelp')), field(tx('handedTo'), who), field(tx('handoverNotes'), notes, { full: true })],
    [h('button', { type: 'submit', class: 'btn p' }, tx('handoverBtn'))], async () => {
      try { await rpc('bd_contract_handover', { p_id: k.id, p_to: who.value, p_notes: notes.value }); close(); toast(tx('handedOver')); await loadAll(); contractOpen = contracts.find((x) => x.id === k.id) ?? null; render(); } catch { /* shown */ }
    });
}

function acceptHandover(k: Contract) {
  const note = h('textarea', { rows: 2, placeholder: tx('acceptHint') });
  const { close } = sheet(`${tx('acceptHandover')} · ${k.ref}`, [h('div', { class: 'sm pre' }, k.handover_notes ?? ''), field(tx('note'), note, { full: true })],
    [h('button', { type: 'submit', class: 'btn p' }, tx('acceptHandover'))], async () => {
      try { await rpc('bd_contract_accept', { p_id: k.id, p_note: note.value.trim() || null }); close(); toast(tx('saved')); await loadAll(); contractOpen = contracts.find((x) => x.id === k.id) ?? null; render(); } catch { /* shown */ }
    });
}

function endContract(k: Contract, how: 'ended' | 'renewed' | 'cancelled') {
  const note = h('textarea', { rows: 2 });
  const label = how === 'renewed' ? tx('renew') : how === 'ended' ? tx('endContract') : tx('cancelDraft');
  const { close } = sheet(`${label} · ${k.ref}`, [h('div', { class: 'mut sm' }, how === 'renewed' ? tx('renewHelp') : how === 'ended' ? tx('endHelp') : tx('cancelHelp')), field(tx('note'), note, { full: true })],
    [h('button', { type: 'submit', class: how === 'renewed' ? 'btn p' : 'btn d' }, label)], async () => {
      try { const r = await rpc<Contract>('bd_contract_end', { p_id: k.id, p_how: how, p_note: note.value.trim() || null }); close(); toast(tx('saved')); await loadAll();
        contractOpen = contracts.find((x) => x.id === r.id) ?? null; render(); } catch { /* shown */ }
    });
}

// ---------- sales administration ----------
type Doc = { id: string; customer_id: string; customer_code: string; customer_name: string; lead_id: string | null; lead_ref: string | null; contract_id: string | null; contract_ref: string | null;
  owner_id: string | null; owner_name: string | null; doc_type: string; title: string; direction: 'from_customer' | 'to_customer' | 'internal';
  status: 'needed' | 'requested' | 'received' | 'sent' | 'done' | 'not_needed'; due_on: string | null; assigned_to: string | null; assigned_name: string | null;
  file_path: string | null; note: string | null; created_by: string; updated_at: string };
type Fu = { id: string; customer_id: string | null; customer_name: string | null; lead_id: string | null; lead_ref: string | null; contract_id: string | null; contract_ref: string | null;
  document_id: string | null; document_title: string | null; title: string; due_on: string; assigned_to: string; assigned_name: string; done_at: string | null; done_note: string | null;
  created_by: string; created_by_name: string };
type Fb = { id: string; customer_id: string; customer_code: string; customer_name: string; contract_id: string | null; contract_ref: string | null; contact_name: string | null;
  stage: string; how: string; overall: number | null; recommend: number | null; sales_score: number | null; comments: string | null; follow_up: string | null;
  collected_on: string; collected_by_name: string };
let docs: Doc[] = [], fus: Fu[] = [], fbs: Fb[] = [];
let saTab: 'docs' | 'follow' | 'feedback' | 'analysis' = 'docs';
let docAll = false, fuAll = false, period: 'month' | 'quarter' | 'year' | 'all' = 'quarter';
const DOC_OPEN = ['needed', 'requested'];
const DOC_STATUS = ['needed', 'requested', 'received', 'sent', 'done', 'not_needed'];
const DOC_TYPES = ['dt_company_cert', 'dt_vat_cert', 'dt_po', 'dt_contract', 'dt_nda', 'dt_invoice', 'dt_receipt', 'dt_delivery', 'dt_acceptance', 'dt_vendor_form'] as const;
const FB_STAGES = ['after_sale', 'after_handover', 'after_golive', 'periodic'];
const FB_HOW = ['phone', 'email', 'meeting', 'form', 'other'];
const docOpen = (x: Doc) => DOC_OPEN.includes(x.status);
const canEditDoc = (x: Doc) => seesAll() || x.created_by === myId() || x.assigned_to === myId() || canEdit(x.owner_id);
const docPill = (x: Doc) => h('span', { class: `pill ${['received', 'sent', 'done'].includes(x.status) ? 'grn' : x.status === 'not_needed' ? '' : x.due_on && x.due_on < today() ? 'red' : 'amb'}` }, tx(('ds_' + x.status) as TKey));
const fbDue = () => contracts.filter((k) => k.handover_at && k.handover_at.slice(0, 10) <= addDays(-14) && k.status === 'signed' && !fbs.some((b) => b.contract_id === k.id));
const myDocsDue = () => docs.filter((x) => docOpen(x) && x.assigned_to === myId() && (!x.due_on || x.due_on <= addDays(7)));
const myFusDue = () => fus.filter((f) => !f.done_at && f.assigned_to === myId() && f.due_on <= addDays(7)).sort((a, b) => a.due_on.localeCompare(b.due_on));
const saDue = () => myDocsDue().filter((x) => x.due_on && x.due_on <= today()).length + myFusDue().filter((f) => f.due_on <= today()).length + (seesAll() ? fbDue().length : 0);
const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const nps = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.round((v.filter((x) => x >= 9).length - v.filter((x) => x <= 6).length) / v.length * 100) : null; };

function docList(list: Doc[]) {
  if (!list.length) return h('div', { class: 'empty' }, tx('nothing'));
  return h('ul', { class: 'list' }, list.map((x) => h('li', { class: 'r', onclick: () => editDoc(x) },
    h('div', { class: 'grow' },
      h('div', null, h('b', null, x.title), ` · ${x.customer_name}`, x.contract_ref ? h('span', { class: 'ref' }, ' ' + x.contract_ref) : x.lead_ref ? h('span', { class: 'ref' }, ' ' + x.lead_ref) : null),
      h('div', { class: 'xs mut' }, [x.doc_type, tx(('dd_' + x.direction) as TKey), x.assigned_name, x.due_on ? `${docOpen(x) && x.due_on < today() ? tx('overdue') + ' ' : ''}${tx('dueOn')} ${d(x.due_on)}` : null,
        x.file_path ? tx('hasFile') : null].filter(Boolean).join(' · '))),
    docPill(x))));
}

function fuList(list: Fu[]) {
  if (!list.length) return h('div', { class: 'empty' }, tx('nothing'));
  return h('ul', { class: 'list' }, list.map((f) => h('li', null,
    h('div', { class: 'grow' },
      h('div', null, h('b', null, f.title), f.customer_name ? ` · ${f.customer_name}` : '', [f.contract_ref, f.lead_ref].filter(Boolean).map((r) => h('span', { class: 'ref' }, ' ' + r))),
      h('div', { class: 'xs mut' }, [f.done_at ? `${tx('doneOn')} ${d(f.done_at)}${f.done_note ? ': ' + f.done_note : ''}` : `${f.due_on < today() ? tx('overdue') + ' ' : ''}${d(f.due_on)}`,
        f.assigned_name, f.document_title ? `${tx('document')}: ${f.document_title}` : null].filter(Boolean).join(' · '))),
    !f.done_at && (f.assigned_to === myId() || f.created_by === myId() || seesAll())
      ? h('button', { class: 'btn sm', onclick: () => doneFu(f) }, tx('markDone'))
      : f.done_at ? h('span', { class: 'pill grn' }, tx('doneWord')) : null)));
}

function fbList(list: Fb[]) {
  if (!list.length) return h('div', { class: 'empty' }, tx('noFeedback'));
  return h('ul', { class: 'list' }, list.map((b) => h('li', null,
    h('div', { class: 'grow' },
      h('div', null, h('b', null, b.customer_name), b.contract_ref ? h('span', { class: 'ref' }, ' ' + b.contract_ref) : null, ` · ${tx(('fs_' + b.stage) as TKey)}`),
      h('div', { class: 'xs mut' }, [d(b.collected_on), tx(('fh_' + b.how) as TKey), b.contact_name, b.collected_by_name].filter(Boolean).join(' · ')),
      b.comments ? h('div', { class: 'sm' }, b.comments) : null,
      b.follow_up ? h('div', { class: 'xs mut' }, `${tx('fbFollowUp')}: ${b.follow_up}`) : null),
    h('div', { class: 'sm' }, [b.overall != null ? `${b.overall}/5` : null, b.recommend != null ? `${tx('npsShort')} ${b.recommend}` : null].filter(Boolean).join(' · ')))));
}

function salesAdminView() {
  const openDocs = docs.filter(docOpen), myOpenFus = fus.filter((f) => !f.done_at && (fuAll ? true : f.assigned_to === myId()));
  const tabs: [typeof saTab, string, number | null][] = [['docs', tx('documents'), openDocs.length], ['follow', tx('followUpsTab'), fus.filter((f) => !f.done_at && f.assigned_to === myId()).length],
    ['feedback', tx('feedback'), seesAll() ? fbDue().length : null], ...(!isImpl() ? [['analysis', tx('analysis'), null] as [typeof saTab, string, null]] : [])];
  const bar = h('div', { class: 'ptabs' }, tabs.map(([k, l, n]) => h('button', { class: saTab === k ? 'on' : '', onclick: () => { saTab = k; render(); } }, l, n ? h('span', { class: 'n' }, String(n)) : null)));
  const toggle = (on: boolean, set: (v: boolean) => void, a: string, b: string) => h('div', { class: 'filters' },
    h('button', { class: on ? 'btn sm' : 'btn sm p', onclick: () => { set(false); render(); } }, a), h('button', { class: on ? 'btn sm p' : 'btn sm', onclick: () => { set(true); render(); } }, b));
  if (saTab === 'docs') {
    const list = (docAll ? docs : openDocs).slice().sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999'));
    return [bar, h('div', { class: 'banner info' }, tx('docsHelp')), toggle(docAll, (v) => { docAll = v; }, tx('stillOpen'), tx('allDocs')),
      card(null, docList(list), { flush: true, acts: [h('button', { class: 'btn sm p', onclick: () => editDoc() }, '+ ' + tx('addDocument'))] })];
  }
  if (saTab === 'follow') {
    const done = fus.filter((f) => f.done_at && (fuAll || f.assigned_to === myId())).sort((a, b) => b.done_at!.localeCompare(a.done_at!)).slice(0, 30);
    return [bar, h('div', { class: 'banner info' }, tx('fuHelp')), seesAll() || people.some((p) => p.supervisor_id === myId()) ? toggle(fuAll, (v) => { fuAll = v; }, tx('mine'), tx('everyone')) : null,
      card(tx('openFus'), fuList(myOpenFus.sort((a, b) => a.due_on.localeCompare(b.due_on))), { flush: true, acts: [h('button', { class: 'btn sm p', onclick: () => editFu({}) }, '+ ' + tx('addFollowUp'))] }),
      done.length ? card(tx('doneFus'), fuList(done), { flush: true }) : null];
  }
  if (saTab === 'feedback') {
    const due = fbDue();
    const ov = avg(fbs.map((b) => b.overall)), ss = avg(fbs.map((b) => b.sales_score)), n = nps(fbs.map((b) => b.recommend));
    return [bar, h('div', { class: 'banner info' }, tx('fbHelp')),
      h('div', { class: 'kpis' }, kpi(fbs.length, tx('fbCount')), kpi(ov == null ? '—' : ov.toFixed(1) + ' / 5', tx('fbOverall')), kpi(n == null ? '—' : String(n), tx('fbNps'), n != null && n < 0 ? 'red' : ''),
        kpi(ss == null ? '—' : ss.toFixed(1) + ' / 5', tx('fbSales'))),
      due.length ? card(`${tx('fbDue')} (${due.length})`, h('ul', { class: 'list' }, due.map((k) => h('li', null,
        h('div', { class: 'grow' }, h('div', null, h('span', { class: 'ref' }, k.ref), ' ', h('b', null, k.title), ` · ${k.customer_name}`),
          h('div', { class: 'xs mut' }, `${tx('handedOver')} ${d(k.handover_at)}`)),
        h('button', { class: 'btn sm p', onclick: () => editFb({ contract: k }) }, tx('recordFeedback'))))), { flush: true }) : null,
      card(tx('feedback'), fbList(fbs), { flush: true, acts: [h('button', { class: 'btn sm', onclick: () => editFb({}) }, '+ ' + tx('recordFeedback'))] })];
  }
  return [bar, ...analysisView()];
}

function inPeriod(iso: string | null) {
  if (!iso) return false;
  if (period === 'all') return true;
  const t0 = today(); const y = t0.slice(0, 4), m = Number(t0.slice(5, 7));
  const from = period === 'year' ? `${y}-01-01` : period === 'month' ? `${t0.slice(0, 7)}-01` : `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
  return iso.slice(0, 10) >= from;
}

function analysisView() {
  const created = leads.filter((l) => inPeriod(l.created_at));
  const closed = leads.filter((l) => (l.stage === 'won' || l.stage === 'lost') && inPeriod(l.closed_at));
  const won = closed.filter((l) => l.stage === 'won'), lost = closed.filter((l) => l.stage === 'lost');
  const days = (l: Lead) => (l.closed_at ? (Date.parse(l.closed_at) - Date.parse(l.created_at)) / 864e5 : 0);
  const cycle = won.length ? Math.round(won.reduce((s, l) => s + days(l), 0) / won.length) : null;
  const sum = (ls: Lead[]) => ls.reduce((s, l) => s + (l.value ?? 0), 0);
  const pct = (a: number, b: number) => (b ? Math.round(a / b * 100) + '%' : '—');
  const owners = [...new Set([...created, ...closed].map((l) => l.owner_id ?? ''))].map((o) => {
    const c = created.filter((l) => (l.owner_id ?? '') === o), w = won.filter((l) => (l.owner_id ?? '') === o), x = lost.filter((l) => (l.owner_id ?? '') === o);
    return { name: [...created, ...closed].find((l) => (l.owner_id ?? '') === o)?.owner_name ?? tx('noOwner'), c: c.length, w: w.length, x: x.length, v: sum(w) };
  }).sort((a, b) => b.v - a.v);
  const srcs = [...new Set(created.map((l) => l.source ?? ''))].map((s) => {
    const c = created.filter((l) => (l.source ?? '') === s); return { s, c: c.length, w: c.filter((l) => l.stage === 'won').length, v: sum(c.filter((l) => l.stage === 'won')) };
  }).sort((a, b) => b.c - a.c);
  const qs = quotes.filter((q) => inPeriod(q.created_at) && q.status !== 'superseded');
  const qSent = qs.filter((q) => ['sent', 'accepted', 'declined'].includes(q.status)).length, qAcc = qs.filter((q) => q.status === 'accepted').length;
  const table = (heads: string[], rows: (string | number)[][]) => rows.length ? h('div', { class: 'tw' }, h('table', { class: 't' }, h('thead', null, h('tr', null, heads.map((x) => h('th', null, x)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'sm' : '' }, String(c)))))))) : h('div', { class: 'empty' }, tx('nothing'));
  const csv = () => {
    const head = ['ref', 'customer', 'title', 'owner', 'source', 'stage', 'value', 'created', 'closed', 'lost_category', 'lost_to', 'lost_reason'];
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = [...new Map([...created, ...closed].map((l) => [l.id, l])).values()].map((l) => [l.ref, l.customer_name, l.title, l.owner_name, l.source, l.stage, l.value, l.created_at.slice(0, 10),
      l.closed_at?.slice(0, 10), l.lost_category, l.lost_to, l.lost_reason].map(esc).join(','));
    const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + [head.join(','), ...rows].join('\n')], { type: 'text/csv' })), download: `leads-${period}-${today()}.csv` });
    document.body.append(a); a.click(); a.remove();
  };
  return [
    h('div', { class: 'filters' }, h('select', { onchange: (e: Event) => { period = (e.target as HTMLSelectElement).value as typeof period; render(); } },
      (['month', 'quarter', 'year', 'all'] as const).map((p) => opt(p, tx(('per_' + p) as TKey), period === p))),
      h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: csv }, tx('downloadCsv'))),
    h('div', { class: 'kpis' }, kpi(created.length, tx('anNew')), kpi(won.length, tx('anWon'), 'grn'), kpi(lost.length, tx('anLost'), lost.length ? 'red' : ''),
      kpi(pct(won.length, closed.length), tx('kpiRate')), kpi(money(sum(won)), tx('anWonValue'), 'grn'), kpi(cycle == null ? '—' : `${cycle} ${tx('daysWord')}`, tx('anCycle')),
      kpi(pct(qAcc, qSent), tx('anQuoteRate'))),
    h('div', { class: 'banner info' }, tx('anHelp')),
    card(tx('anByOwner'), table([tx('owner'), tx('anNew'), tx('anWon'), tx('anLost'), tx('kpiRate'), tx('anWonValue')], owners.map((o) => [o.name, o.c, o.w, o.x, pct(o.w, o.w + o.x), money(o.v)])), { flush: true }),
    h('div', { class: 'grid2' },
      card(tx('bySource'), table([tx('source'), tx('leadsN'), tx('wonN'), tx('rate'), tx('anWonValue')], srcs.map((s) => [srcLabel(s.s || null), s.c, s.w, pct(s.w, s.c), money(s.v)])), { flush: true }),
      card(tx('lostWhyCard'), table([tx('lostCategory'), tx('anLost'), tx('value')], LOST.map((k) => [k, lost.filter((l) => (l.lost_category ?? 'other') === k)] as const).filter(([, ls]) => ls.length)
        .sort((a, b) => b[1].length - a[1].length).map(([k, ls]) => [tx(('lc_' + k) as TKey), ls.length, money(sum(ls))])), { flush: true })),
    lost.some((l) => l.lost_to) ? card(tx('anCompetitors'), table([tx('lostTo'), tx('anLost'), tx('value')], [...new Set(lost.map((l) => l.lost_to).filter((x): x is string => Boolean(x)))]
      .map((c) => { const ls = lost.filter((l) => l.lost_to === c); return [c, ls.length, money(sum(ls))]; }).sort((a, b) => Number(b[1]) - Number(a[1]))), { flush: true }) : null,
  ];
}

function linkPickers(pre: { customer?: string | null; lead?: string | null; contract?: string | null }, fixed: boolean) {
  const cust = h('select', { required: true, disabled: fixed || undefined }, opt('', '—', !pre.customer), custs.map((c) => opt(c.id, `${c.code} · ${cname(c)}`, c.id === pre.customer))) as HTMLSelectElement;
  const lead = h('select', { disabled: fixed || undefined }) as HTMLSelectElement;
  const kt = h('select', { disabled: fixed || undefined }) as HTMLSelectElement;
  const fill = () => {
    lead.replaceChildren(opt('', '—', !pre.lead), ...leads.filter((l) => l.customer_id === cust.value).map((l) => opt(l.id, `${l.ref} · ${l.title}`, l.id === pre.lead)));
    kt.replaceChildren(opt('', '—', !pre.contract), ...contracts.filter((k) => k.customer_id === cust.value).map((k) => opt(k.id, `${k.ref} · ${k.title}`, k.id === pre.contract)));
  };
  cust.addEventListener('change', () => { pre = {}; fill(); }); fill();
  return { cust, lead, kt };
}
const assignable = () => people.filter((p) => p.id === myId() || seesAll() || p.supervisor_id === myId());

function editDoc(x?: Doc, pre: { customer?: string; lead?: string; contract?: string } = {}) {
  const ro = x ? !canEditDoc(x) : false;
  const { cust, lead, kt } = linkPickers(x ? { customer: x.customer_id, lead: x.lead_id, contract: x.contract_id } : pre, Boolean(x) || Boolean(pre.contract));
  const typeIn = h('input', { required: true, list: 'bd-doc-types', value: x?.doc_type ?? '' }) as HTMLInputElement;
  const types = h('datalist', { id: 'bd-doc-types' }, DOC_TYPES.map((k) => h('option', { value: tx(k) })));
  const title = h('input', { required: true, value: x?.title ?? '' }) as HTMLInputElement;
  typeIn.addEventListener('change', () => { if (!title.value) title.value = typeIn.value; });
  const dir = h('select', null, ['from_customer', 'to_customer', 'internal'].map((v) => opt(v, tx(('dd_' + v) as TKey), v === (x?.direction ?? 'from_customer')))) as HTMLSelectElement;
  const status = h('select', null, DOC_STATUS.map((v) => opt(v, tx(('ds_' + v) as TKey), v === (x?.status ?? 'needed')))) as HTMLSelectElement;
  const due = h('input', { type: 'date', value: x?.due_on ?? '' }) as HTMLInputElement;
  const who = h('select', null, assignable().map((p) => opt(p.id, p.full_name, p.id === (x?.assigned_to ?? myId())))) as HTMLSelectElement;
  if (x?.assigned_to && !assignable().some((p) => p.id === x.assigned_to)) who.prepend(opt(x.assigned_to, x.assigned_name ?? '—', true));
  const note = h('textarea', { rows: 2 }, x?.note ?? '') as HTMLTextAreaElement;
  const file = h('input', { type: 'file', accept: 'application/pdf,image/png,image/jpeg' }) as HTMLInputElement;
  for (const el of [typeIn, title, dir, status, due, who, note]) if (ro) el.setAttribute('disabled', '');
  const { close } = sheet(x ? x.title : tx('addDocument'), [types,
    h('div', { class: 'fg' }, field(tx('customer'), cust), field(tx('lead'), lead), field(tx('contract'), kt), field(tx('docType'), typeIn), field(tx('docName'), title),
      field(tx('direction'), dir), field(tx('status'), status), field(tx('dueOn'), due), field(tx('assignedTo'), who),
      !ro && may('contract.edit') ? field(tx('docFile'), file, { help: x?.file_path ? tx('fileReplaceHelp') : tx('fileHelp') }) : null),
    field(tx('note'), note, { full: true }),
  ] as Node[], [
    x?.file_path ? h('button', { type: 'button', class: 'btn', onclick: () => openFile(x.file_path!) }, tx('openDocFile')) : null,
    x && !ro ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); editFu({ customer: x.customer_id, lead: x.lead_id, contract: x.contract_id, document: x.id, title: `${tx('chase')}: ${x.title}` }); } }, '+ ' + tx('addFollowUp')) : null,
    ro ? null : h('button', { type: 'submit', class: 'btn p' }, t('save')),
  ].filter((b): b is HTMLButtonElement => Boolean(b)), async () => {
    if (ro) return;
    const f = file.files?.[0];
    if (f && f.size > 20e6) { toast(tx('fileBig'), 'err'); return; }
    const p = { id: x?.id ?? '', customer_id: cust.value, lead_id: lead.value, contract_id: kt.value, doc_type: typeIn.value, title: title.value, direction: dir.value,
      status: status.value, due_on: due.value, assigned_to: who.value, note: note.value };
    try {
      const r = await rpc<Doc>('bd_document_save', { p });
      if (f) {
        const path = `${r.id}/${crypto.randomUUID()}.${f.type === 'application/pdf' ? 'pdf' : f.type === 'image/png' ? 'png' : 'jpg'}`;
        const up = await sb.storage.from('bd-contracts').upload(path, f, { contentType: f.type, upsert: false });
        if (up.error) { toast(errText(up.error), 'err'); return; }
        await rpc('bd_document_save', { p: { ...p, id: r.id, file_path: path, status: p.status === 'needed' || p.status === 'requested' ? (p.direction === 'to_customer' ? 'sent' : 'received') : p.status } });
      }
      close(); toast(tx('saved')); await refresh();
    } catch { /* shown */ }
  });
}

function editFu(pre: { customer?: string | null; lead?: string | null; contract?: string | null; document?: string; title?: string }) {
  const { cust, lead, kt } = linkPickers(pre, false);
  cust.required = false;
  const title = h('input', { required: true, value: pre.title ?? '' }) as HTMLInputElement;
  const due = h('input', { type: 'date', required: true, value: addDays(3) }) as HTMLInputElement;
  const who = h('select', null, assignable().map((p) => opt(p.id, p.full_name, p.id === myId()))) as HTMLSelectElement;
  const { close } = sheet(tx('addFollowUp'), [h('div', { class: 'fg' }, field(tx('fuWhat'), title), field(tx('dueOn'), due), field(tx('assignedTo'), who),
    field(tx('customer'), cust), field(tx('lead'), lead), field(tx('contract'), kt))] as Node[],
  [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try { await rpc('bd_followup_save', { p: { title: title.value, due_on: due.value, assigned_to: who.value, customer_id: cust.value, lead_id: lead.value, contract_id: kt.value, document_id: pre.document ?? '' } });
      close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
  });
}

function doneFu(f: Fu) {
  const note = h('input', { placeholder: tx('doneHint') }) as HTMLInputElement;
  const { close } = sheet(`${tx('markDone')} · ${f.title}`, [field(tx('note'), note, { full: true })], [h('button', { type: 'submit', class: 'btn p' }, tx('markDone'))], async () => {
    try { await rpc('bd_followup_done', { p_id: f.id, p_note: note.value, p_done: true }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
  });
}

function editFb(pre: { contract?: Contract; customer?: string }) {
  const k = pre.contract;
  const cust = h('select', { required: true, disabled: k ? true : undefined }, opt('', '—', !k && !pre.customer), custs.map((c) => opt(c.id, `${c.code} · ${cname(c)}`, c.id === (k?.customer_id ?? pre.customer)))) as HTMLSelectElement;
  const kt = h('select', { disabled: k ? true : undefined }) as HTMLSelectElement;
  const who = h('select') as HTMLSelectElement;
  const fill = () => {
    kt.replaceChildren(opt('', '—', !k), ...contracts.filter((c) => c.customer_id === cust.value).map((c) => opt(c.id, `${c.ref} · ${c.title}`, c.id === k?.id)));
    who.replaceChildren(opt('', '—'), ...contacts.filter((c) => c.customer_id === cust.value && c.active).map((c) => opt(c.id, c.full_name, c.is_primary)));
  };
  cust.addEventListener('change', fill); fill();
  const stage = h('select', null, FB_STAGES.map((s) => opt(s, tx(('fs_' + s) as TKey), s === (k ? 'after_handover' : 'after_sale')))) as HTMLSelectElement;
  const how = h('select', null, FB_HOW.map((s) => opt(s, tx(('fh_' + s) as TKey)))) as HTMLSelectElement;
  const scale = (n: number, from: number) => h('select', null, opt('', '—'), Array.from({ length: n }, (_, i) => opt(String(from + i), String(from + i)))) as HTMLSelectElement;
  const overall = scale(5, 1), rec = scale(11, 0), sales = scale(5, 1);
  const on = h('input', { type: 'date', value: today(), max: today() }) as HTMLInputElement;
  const comments = h('textarea', { rows: 3 }) as HTMLTextAreaElement;
  const follow = h('textarea', { rows: 2, placeholder: tx('fbFollowHint') }) as HTMLTextAreaElement;
  const { close } = sheet(tx('recordFeedback'), [h('div', { class: 'mut sm' }, tx('fbAsk')),
    h('div', { class: 'fg' }, field(tx('customer'), cust), field(tx('contract'), kt), field(tx('contactPerson'), who), field(tx('fbStage'), stage), field(tx('fbHow'), how), field(tx('fbDate'), on),
      field(tx('fbQ1'), overall, { help: tx('fbQ1h') }), field(tx('fbQ2'), rec, { help: tx('fbQ2h') }), field(tx('fbQ3'), sales, { help: tx('fbQ1h') })),
    field(tx('fbComments'), comments, { full: true }), field(tx('fbFollowUp'), follow, { full: true })] as Node[],
  [h('button', { type: 'submit', class: 'btn p' }, t('save'))], async () => {
    try { await rpc('bd_feedback_save', { p: { customer_id: cust.value, contract_id: kt.value, contact_id: who.value, stage: stage.value, how: how.value, overall: overall.value,
      recommend: rec.value, sales_score: sales.value, comments: comments.value, follow_up: follow.value, collected_on: on.value } }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
  });
}

start().catch((e) => mount(root, h('div', { class: 'auth' }, h('div', { class: 'box' }, errText(e), h('button', { class: 'go', onclick: () => location.reload() }, t('retry'))))));

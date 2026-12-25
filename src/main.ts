import './shared/fonts';
import './shared/styles.css';
import './app.css';
import { sb, whoami, errText, type Whoami } from './shared/supabase';
import { requireSession, signOut, notice } from './shared/auth';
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
  lost_reason: string | null; notes: string | null; closed_at: string | null; created_at: string; created_by: string | null };
type Act = { id: string; customer_id: string; customer_name: string; lead_id: string | null; lead_ref: string | null; lead_title: string | null; contact_id: string | null;
  contact_name: string | null; kind: string; happened_at: string; summary: string; next_step: string | null; next_on: string | null; by_id: string; by_name: string };
type Person = { id: string; full_name: string; role: string | null; supervisor_id: string | null; unit: string | null };
type Stage = 'new' | 'contacted' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';

const TABS = ['dashboard', 'work', 'leads', 'customers', 'activities'] as const;
const SIDE: readonly string[] = ['dashboard', 'work'];
type Tab = typeof TABS[number];
const OPEN: Stage[] = ['new', 'contacted', 'qualified', 'proposal', 'negotiation'];
const SOURCES = ['website', 'referral', 'event', 'cold_call', 'partner', 'existing', 'social', 'other'];
const KINDS = ['call', 'visit', 'meeting', 'email', 'demo', 'note'];

const root = document.getElementById('app')!;
let me: Whoami;
let tab: Tab = (TABS as readonly string[]).includes(location.hash.slice(1)) ? location.hash.slice(1) as Tab : 'dashboard';
let custs: Cust[] = [], contacts: Contact[] = [], leads: Lead[] = [], acts: Act[] = [], people: Person[] = [];
let custOpen: Cust | null = null;
let lTab: 'board' | 'list' | 'closed' = 'board';
let q = '', fOwner = '', fStatus = '';

const role = () => (me.access.admin ? 'head' : me.access.bizdev ?? '');
const seesAll = () => ['head', 'salesadmin'].includes(role());
const canSell = () => ['sales', 'salesadmin', 'head'].includes(role());
const myId = () => me.employee!.id;
const opt = (v: string, label: string, sel = false) => h('option', { value: v, selected: sel || undefined }, label);
const d = (iso: string | null) => (iso ? fmtDate(iso.slice(0, 10), lang) : '');
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const money = (n: number | null | undefined) => (n == null ? '—' : '฿' + Number(n).toLocaleString(lang === 'th' ? 'th-TH' : 'en-US', { maximumFractionDigits: 0 }));
const cname = (c: Cust) => (lang === 'th' && c.name_th ? c.name_th : c.name);
const isTeam = (owner: string | null) => owner === myId() || people.some((p) => p.id === owner && p.supervisor_id === myId());
const canEdit = (owner: string | null) => seesAll() || owner === null || isTeam(owner);
const stagePill = (s: Stage) => h('span', { class: `pill ${s === 'won' ? 'grn' : s === 'lost' ? 'red' : s === 'new' ? '' : 'amb'}` }, tx(('s_' + s) as TKey));
const goTab = (k: Tab) => { tab = k; custOpen = null; history.replaceState(null, '', '#' + k); render(); };
const kpi = (v: string | number, l: string, tone = '', go?: () => void) =>
  h(go ? 'button' : 'div', { class: `kpi ${tone}`, onclick: go }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));
const srcLabel = (s: string | null) => (s ? (SOURCES.includes(s) ? tx(('src_' + s) as TKey) : s) : '—');

/** Follow-ups that wait on me: my open leads with a next step due within a week, and my activities' next steps. */
const myFollowUps = () => leads.filter((l) => OPEN.includes(l.stage) && l.owner_id === myId() && l.next_on && l.next_on <= addDays(7))
  .sort((a, b) => a.next_on!.localeCompare(b.next_on!));
const dueCount = () => myFollowUps().filter((l) => l.next_on! <= today()).length;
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
  if (role() === 'implementation' && (tab === 'leads' || tab === 'work')) tab = 'customers';
  await loadAll();
  render();
}

async function loadAll() {
  const [c, x, l, a, p] = await Promise.all([
    sb.from('bd_customers').select('*').order('name').limit(5000),
    sb.from('bd_contacts').select('*').order('full_name').limit(10000),
    sb.from('bd_leads').select('*').order('created_at', { ascending: false }).limit(5000),
    sb.from('bd_activities').select('*').order('happened_at', { ascending: false }).limit(2000),
    sb.rpc('bd_people'),
  ]);
  for (const r of [c, x, l, a, p]) if (r.error) throw r.error;
  custs = c.data as Cust[]; contacts = x.data as Contact[]; acts = a.data as Act[]; people = p.data as Person[];
  leads = (l.data as Lead[]).map((v) => ({ ...v, value: v.value == null ? null : Number(v.value) }));
  if (custOpen) custOpen = custs.find((v) => v.id === custOpen!.id) ?? null;
}
async function refresh() { await loadAll(); render(); }

function render() {
  const tabs = TABS.filter((k) => !SIDE.includes(k) && (k !== 'leads' || role() !== 'implementation'));
  const view = shell({
    root, active: tab === 'dashboard' ? 'dash' : tab === 'work' ? 'work' : 'bd', brand: tx('title'),
    groups: navGroups(me, '../', { dash: { href: undefined, onclick: () => goTab('dashboard') }, work: { href: undefined, onclick: () => goTab('work'), count: dueCount() || undefined } }),
    title: custOpen ? `${custOpen.code} · ${cname(custOpen)}` : tx(tab), crumb: tx('title'), user: me.employee?.email ?? '', onLang: render, tab,
    acts: canSell() ? [tab === 'customers' && !custOpen ? h('button', { class: 'btn p', onclick: () => editCustomer() }, '+ ' + tx('newCustomer'))
      : tab === 'activities' ? h('button', { class: 'btn p', onclick: () => logActivity() }, '+ ' + tx('logActivity'))
      : h('button', { class: 'btn p', onclick: () => editLead() }, '+ ' + tx('newLead'))]
      : [h('button', { class: 'btn p', onclick: () => logActivity() }, '+ ' + tx('logActivity'))],
    tabs: tabs.map((k) => ({ key: k, label: tx(k), onclick: () => goTab(k) })),
  });
  mount(view, custOpen ? customerView(custOpen) : tab === 'dashboard' ? dashboardView() : tab === 'work' ? workView() : tab === 'leads' ? leadsView()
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
      role() !== 'implementation' ? kpi(open.length, tx('kpiOpen'), '', () => goTab('leads')) : null,
      role() !== 'implementation' ? kpi(money(pipe), tx('kpiPipe')) : null,
      role() !== 'implementation' ? kpi(money(weighted), tx('kpiWeighted')) : null,
      role() !== 'implementation' ? kpi(money(won.reduce((s, l) => s + (l.value ?? 0), 0)), `${tx('kpiWon')} (${won.length})`, 'grn') : null,
      role() !== 'implementation' ? kpi(rate == null ? '—' : rate + '%', tx('kpiRate')) : null,
      role() !== 'implementation' ? kpi(overdue.length, tx('kpiOverdue'), overdue.length ? 'red' : '', () => goTab('work')) : null,
      kpi(custs.filter((c) => c.status === 'customer').length, tx('kpiCustomers'), '', () => goTab('customers')),
      kpi(custs.filter((c) => c.status === 'prospect').length, tx('kpiProspects'), '', () => goTab('customers'))),
    role() !== 'implementation' ? h('div', { class: 'grid2' },
      card(tx('byStage'), h('ul', { class: 'list' }, byStage.map(([s, n, v]) => bar(tx(('s_' + s) as TKey), n, v, maxS))), { flush: true }),
      card(tx('bySource'), srcs.length ? h('div', { class: 'tw' }, h('table', { class: 't' },
        h('thead', null, h('tr', null, [tx('source'), tx('leadsN'), tx('wonN'), tx('rate')].map((x) => h('th', null, x)))),
        h('tbody', null, srcs.map(([s, n, w]) => h('tr', null, h('td', null, srcLabel(s || null)), h('td', { class: 'sm' }, String(n)), h('td', { class: 'sm' }, String(w)),
          h('td', { class: 'sm' }, n ? Math.round(w / n * 100) + '%' : '—')))))) : h('div', { class: 'empty' }, tx('nothing')), { flush: true })) : null,
    card(tx('recentActs'), actList(acts.slice(0, 8)), { flush: true }),
  ];
  requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('.bar i').forEach((i) => { i.style.width = (i.dataset.w ?? '0') + '%'; }));
  return out;
}

// ---------- my work ----------
function workView() {
  const fu = myFollowUps();
  const stale = leads.filter((l) => OPEN.includes(l.stage) && l.owner_id === myId() && !l.next_on);
  if (!fu.length && !stale.length) return h('div', { class: 'empty' }, tx('allClear'));
  return [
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
  const mine = canEdit(l.owner_id) && canSell();
  const row = (label: string, v: Node | string | null) => (v ? h('div', { class: 'fl' }, h('label', null, label), h('div', null, v)) : null);
  const la = acts.filter((a) => a.lead_id === l.id);
  const idx = OPEN.indexOf(l.stage);
  const { close } = sheet(`${l.ref} · ${l.title}`, [
    h('div', { class: 'stages' }, [...OPEN, 'won' as Stage].map((s, i) => h('button', { type: 'button', class: `st ${s === l.stage ? 'on' : i < idx || l.stage === 'won' ? 'done' : ''}`,
      disabled: !mine || s === l.stage || undefined, onclick: async () => {
        try { await rpc('bd_lead_stage', { p_id: l.id, p_stage: s }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
      } }, tx(('s_' + s) as TKey)))),
    l.stage === 'lost' ? h('div', { class: 'banner warn' }, `${tx('s_lost')}: ${l.lost_reason ?? ''}`) : null,
    h('div', { class: 'fg' },
      row(tx('customer'), h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); close(); openCustomer(l.customer_id); } }, `${l.customer_code} · ${l.customer_name}`)),
      row(tx('contact'), l.contact_name ? [l.contact_name, l.contact_phone, l.contact_email].filter(Boolean).join(' · ') : null),
      row(tx('value'), money(l.value)), row(tx('probability'), l.probability != null ? l.probability + '%' : null),
      row(tx('expectedClose'), l.expected_close ? d(l.expected_close) : null), row(tx('source'), srcLabel(l.source)),
      row(tx('owner'), l.owner_name), row(tx('next'), l.next_on ? `${d(l.next_on)}${l.next_action ? ': ' + l.next_action : ''}` : null),
      l.products ? h('div', { class: 'fl full' }, h('label', null, tx('products')), h('div', { class: 'pre' }, l.products)) : null,
      l.notes ? h('div', { class: 'fl full' }, h('label', null, tx('notes')), h('div', { class: 'pre' }, l.notes)) : null),
    h('div', { class: 'dsec' }, `${tx('activities')} (${la.length})`),
    actList(la),
  ] as Node[], [
    mine && OPEN.includes(l.stage) ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { close(); markLost(l); } }, tx('markLost')) : null,
    mine ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); editLead(l); } }, t('edit')) : null,
    h('button', { type: 'button', class: 'btn p', onclick: () => { close(); logActivity({ lead: l }); } }, tx('logActivity')),
  ] as Node[]);
}

function markLost(l: Lead) {
  const why = h('textarea', { rows: 2, required: true });
  const { close } = sheet(`${tx('markLost')} · ${l.ref}`, [field(tx('lostWhy'), why, { full: true, help: tx('lostHelp') })],
    [h('button', { type: 'submit', class: 'btn p' }, tx('markLost'))], async () => {
      try { await rpc('bd_lead_stage', { p_id: l.id, p_stage: 'lost', p_reason: why.value.trim() }); close(); toast(tx('saved')); await refresh(); } catch { /* shown */ }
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
  const edit = canSell() && canEdit(c.owner_id);
  return [
    h('div', { class: 'filters' }, h('button', { class: 'btn', onclick: () => { custOpen = null; render(); } }, '← ' + tx('customers')),
      edit ? h('button', { class: 'btn', onclick: () => editCustomer(c) }, t('edit')) : null,
      canSell() ? h('button', { class: 'btn', onclick: () => editLead(undefined, c.id) }, '+ ' + tx('newLead')) : null,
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
        flush: true, acts: canSell() ? [h('button', { class: 'btn sm', onclick: () => editContact(c) }, '+ ' + tx('addContact'))] : [],
      })),
    role() !== 'implementation' ? card(`${tx('leads')} (${cl.length})`, leadList(cl), { flush: true }) : null,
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

start().catch((e) => mount(root, h('div', { class: 'auth' }, h('div', { class: 'box' }, errText(e), h('button', { class: 'go', onclick: () => location.reload() }, t('retry'))))));

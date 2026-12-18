const KEY = 'vagos_org_ledger_v1';
const ranks = ['Boss', 'Right Hand', 'Capo', 'Hermano', 'Pleb', 'Associate'];
const DEFAULT_RESOURCE_RATES = [
  { name: 'Coca leaves', rate: 20 },
  { name: 'Chemicals', rate: 35 },
  { name: 'Corn', rate: 100 },
  { name: 'Car Parts', rate: 60 }
];
const DEFAULT_PRODUCTION_RATES = [
  { name: 'Coke (bags)', rate: 30, unit: 'bags' },
  { name: 'Moonshine (bottles)', rate: 0, unit: 'bottles' }
];
const DEFAULT_SALES_PRODUCTS = [
  { name: 'Coke (bags)', unit: 'bags' },
  { name: 'Moonshine (bottles)', unit: 'bottles' }
];

let db = loadDB(), currentMember = null;

function blankDB() {
  return {
    version: 3,
    settings: {
      openingBalance: 0,
      resourceRates: DEFAULT_RESOURCE_RATES.map(r => ({ ...r })),
      productionRates: DEFAULT_PRODUCTION_RATES.map(r => ({ ...r })),
      salesProducts: DEFAULT_SALES_PRODUCTS.map(r => ({ ...r }))
    },
    members: [],
    work: [],
    operations: [],
    money: []
  };
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100 }

function roundMoney(n) {
  return Math.round(Number(n) || 0);
}

function splitMoney(total, count, index) {
  const amount = Math.max(0, roundMoney(total));
  const workers = Math.max(1, Math.floor(Number(count) || 1));
  const base = Math.floor(amount / workers);
  const remainder = amount % workers;

  return base + (index < remainder ? 1 : 0);
}

function normalizeTxType(t) {
  if (t === 'Income' || t === 'Deposit') return 'Deposit';
  if (t === 'Expense' || t === 'Withdrawal') return 'Withdrawal';
  return 'Deposit';
}

function migrateDB(raw) {
  const base = blankDB();
  if (!raw || typeof raw !== 'object') return base;
  const savedRates = Array.isArray(raw.settings?.resourceRates) && raw.settings.resourceRates.length
    ? raw.settings.resourceRates.map(r => ({ name: String(r.name || '').trim(), rate: round2(r.rate || 0) })).filter(r => r.name)
    : DEFAULT_RESOURCE_RATES.map(r => ({ ...r }));
  const savedProdRates = Array.isArray(raw.settings?.productionRates) && raw.settings.productionRates.length
    ? raw.settings.productionRates.map(r => ({ name: String(r.name || '').trim(), rate: round2(r.rate || 0), unit: String(r.unit || 'units').trim() })).filter(r => r.name)
    : DEFAULT_PRODUCTION_RATES.map(r => ({ ...r }));
  const savedSalesProducts = Array.isArray(raw.settings?.salesProducts) && raw.settings.salesProducts.length
    ? raw.settings.salesProducts.map(r => ({ name: String(r.name || '').trim(), unit: String(r.unit || 'units').trim() })).filter(r => r.name)
    : DEFAULT_SALES_PRODUCTS.map(r => ({ ...r }));

  const out = {
    ...base,
    ...raw,
    version: 3,
    settings: {
      openingBalance: round2(raw.settings?.openingBalance || 0),
      resourceRates: savedRates,
      productionRates: savedProdRates,
      salesProducts: savedSalesProducts
    },
    members: Array.isArray(raw.members) ? raw.members.map(m => ({
      id: m.id || uid('VG'),
      name: String(m.name || 'Unknown'),
      code: String(m.code || ''),
      rank: m.rank || 'Associate',
      status: m.status || 'Active',
      joined: m.joined || today(),
      contact: String(m.contact || ''),
      notes: String(m.notes || ''),
      created: m.created || new Date().toISOString(),
      rankHistory: Array.isArray(m.rankHistory) && m.rankHistory.length ? m.rankHistory : [{ rank: m.rank || 'Associate', date: m.joined || today() }]
    })) : [],
    work: Array.isArray(raw.work) ? raw.work.map(w => {
      const isGathering = (w.type === 'Resource gathering');
      const isProduction = (w.type === 'Production');
      const noSplit = (isGathering || isProduction);
      const paid = round2(w.paid || 0);
      const items = Array.isArray(w.items) ? w.items.map(it => ({
        name: String(it.name || ''),
        qty: Number(it.qty || 0),
        rate: round2(it.rate || 0),
        subtotal: round2(it.subtotal !== undefined ? it.subtotal : (Number(it.qty || 0) * round2(it.rate || 0)))
      })) : [];
      const workerIds = Array.isArray(w.workerIds) ? w.workerIds.filter(Boolean) : (w.memberId ? [w.memberId] : []);
      const workerCount = Math.max(1, Number(w.workerCount || workerIds.length || 1));
      const ratePerUnit = round2(w.ratePerUnit !== undefined ? w.ratePerUnit : (isProduction && Number(w.quantity || 0) > 0 ? round2((w.gross || 0) / Number(w.quantity)) : 0));
      const gross = w.gross !== undefined ? round2(w.gross) : 0;
      const cleanPct = noSplit ? 0 : (w.cleanPct !== undefined ? Number(w.cleanPct) : 5);
      const cleanFee = noSplit ? 0 : (w.cleanFee !== undefined ? round2(w.cleanFee) : round2(gross * (cleanPct / 100)));
      const net = noSplit ? gross : (w.net !== undefined ? round2(w.net) : round2(gross - cleanFee));
      const vagosPct = noSplit ? 0 : (w.vagosPct !== undefined ? Number(w.vagosPct) : (w.type === 'Sales assignment' ? 30 : 35));
      const vagosShare = noSplit ? 0 : (w.vagosShare !== undefined ? round2(w.vagosShare) : round2(net * (vagosPct / 100)));
      const remaining = noSplit ? gross : (w.remaining !== undefined ? round2(w.remaining) : round2(net - vagosShare));
      const perWorkerPay = round2(w.perWorkerPay !== undefined ? w.perWorkerPay : round2(gross / workerCount));
      const payStatus = w.payStatus || (paid > 0 ? (remaining > 0 && paid < remaining ? 'Partial' : 'Paid') : 'Unpaid');
      return {
        id: w.id || uid('WK'),
        memberId: w.memberId || (workerIds[0] || ''),
        workerIds,
        workerCount,
        ratePerUnit,
        perWorkerPay,
        date: w.date || today(),
        type: w.type || 'Other',
        job: String(w.job || ''),
        items,
        quantity: Number(w.quantity || 0),
        unit: String(w.unit || ''),
        gross,
        cleanPct,
        cleanFee,
        net,
        vagosPct,
        vagosShare,
        remaining,
        paid,
        payStatus,
        workStatus: w.workStatus || 'Completed',
        source: w.source || (paid > 0 ? 'Vagos Treasury' : 'Unpaid'),
        notes: String(w.notes || '')
      };
    }) : [],
    operations: Array.isArray(raw.operations) ? raw.operations.map(o => {
      const gross = o.gross !== undefined ? round2(o.gross) : 0;
      const cleanPct = o.cleanPct !== undefined ? Number(o.cleanPct) : 5;
      const cleanFee = o.cleanFee !== undefined ? round2(o.cleanFee) : round2(gross * (cleanPct / 100));
      const net = o.net !== undefined ? round2(o.net) : round2(gross - cleanFee);
      const vagosPct = o.vagosPct !== undefined ? Number(o.vagosPct) : 30;
      const vagosShare = o.vagosShare !== undefined ? round2(o.vagosShare) : round2(net * (vagosPct / 100));
      const remaining = o.remaining !== undefined ? round2(o.remaining) : round2(net - vagosShare);
      const participants = Array.isArray(o.participants) ? o.participants.map(p => ({
        memberId: p.memberId || '',
        role: String(p.role || ''),
        payout: round2(p.payout || 0),
        paidFromTreasury: p.paidFromTreasury !== undefined ? Boolean(p.paidFromTreasury) : (Number(p.payout || 0) > 0)
      })) : [];
      return {
        id: o.id || uid('OP'),
        name: String(o.name || ''),
        type: o.type || 'Heist',
        date: o.date || today(),
        outcome: o.outcome || 'Success',
        gross,
        cleanPct,
        cleanFee,
        net,
        vagosPct,
        vagosShare,
        remaining,
        expenses: round2(o.expenses || 0),
        expensesPaidFromTreasury: Boolean(o.expensesPaidFromTreasury),
        participants,
        notes: String(o.notes || '')
      };
    }) : [],
    money: Array.isArray(raw.money) ? raw.money.map(tx => ({
      id: tx.id || uid('TX'),
      date: tx.date || today(),
      type: normalizeTxType(tx.type),
      category: String(tx.category || 'General'),
      amount: round2(tx.amount || 0),
      description: String(tx.description || ''),
      memberId: tx.memberId || '',
      notes: String(tx.notes || ''),
      linkedId: tx.linkedId || '',
      linkedKind: tx.linkedKind || ''
    })) : []
  };
  return out;
}

function loadDB() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (!raw) return blankDB();
    return migrateDB(raw);
  } catch (e) {
    return blankDB();
  }
}

function save() {
  localStorage.setItem(KEY, JSON.stringify(db));
  setCloudStatus('Changes queued for Supabase…');
  renderAll();
  if (cloudUser) queueCloudSave();
}

function uid(prefix) { return prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 5).toUpperCase() }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) }
function money(n) {
  const val = roundMoney(n);
  const sign = val < 0 ? '-' : '';

  return sign + '$' + Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
}
function dateFmt(d) { if (!d) return '—'; return new Date(d + 'T00:00:00').toLocaleDateString() }
function today() { return new Date().toISOString().slice(0, 10) }
function member(id) { return db.members.find(m => m.id === id) }
function nameOf(id) { if (!id) return '—'; return member(id)?.name || 'Deleted member' }
function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2500) }
function empty(msg, sub = '') { return `<div class="empty"><strong>${esc(msg)}</strong>${esc(sub)}</div>` }

function workWorkers(w) {
  if (Array.isArray(w.workerIds) && w.workerIds.length) return w.workerIds;
  return w.memberId ? [w.memberId] : [];
}
function workIncludesMember(w, id) {
  return workWorkers(w).includes(id);
}
function workMemberPortion(w, id) {
  const workers = workWorkers(w);
  if (!workers.includes(id)) return { gross: 0, paid: 0, qty: 0, vagos: 0, clean: 0 };
  const div = Math.max(1, Number(w.workerCount || workers.length || 1));
  return {
    gross: round2((w.gross || 0) / div),
    paid: round2((w.paid || 0) / div),
    qty: round2(Number(w.quantity || 0) / div),
    vagos: round2((w.vagosShare || 0) / div),
    clean: round2((w.cleanFee || 0) / div)
  };
}

function calcSplit(gross, cleanPct, vagosPct) {
  const g = Math.max(0, roundMoney(gross));
  const cp = Math.min(100, Math.max(0, Number(cleanPct) || 0));
  const vp = Math.min(100, Math.max(0, Number(vagosPct) || 0));

  const cleanFee = roundMoney(g * (cp / 100));
  const net = g - cleanFee;
  const vagosShare = roundMoney(net * (vp / 100));
  const remaining = net - vagosShare;

  return {
    gross: g,
    cleanPct: cp,
    cleanFee,
    net,
    vagosPct: vp,
    vagosShare,
    remaining
  };
}

function upsertLinkedTx({ linkedId, linkedKind, date, type, category, amount, description, memberId, notes }) {
  const idx = db.money.findIndex(x => x.linkedId === linkedId && x.linkedKind === linkedKind);
  const amt = round2(amount);
  if (amt <= 0) {
    if (idx !== -1) db.money.splice(idx, 1);
    return;
  }
  const payload = {
    id: idx !== -1 ? db.money[idx].id : uid('TX'),
    date: date || today(),
    type: normalizeTxType(type),
    category: category || 'Ledger entry',
    amount: amt,
    description: description || '',
    memberId: memberId || '',
    notes: notes || '',
    linkedId,
    linkedKind
  };
  if (idx !== -1) {
    db.money[idx] = payload;
  } else {
    db.money.push(payload);
  }
}

function removeLinkedTxs(linkedId) {
  db.money = db.money.filter(x => x.linkedId !== linkedId);
}

function showPage(p) {
  document.querySelectorAll('.page').forEach(x => x.classList.toggle('active', x.id === 'page-' + p));
  document.querySelectorAll('.nav button[data-page]').forEach(x => x.classList.toggle('active', x.dataset.page === p));
  document.getElementById('pageTitle').textContent = ({
    dashboard: 'Organization Overview',
    members: 'Member Directory',
    work: 'Work & Resources',
    operations: 'Operations Register',
    treasury: 'Treasury Ledger',
    reports: 'Performance Reports',
    notes: 'Notes'
  })[p];
  renderAll();
}
document.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => showPage(b.dataset.page)));
document.querySelectorAll('[data-goto]').forEach(b => b.addEventListener('click', () => showPage(b.dataset.goto)));

function openModal(title, body) { document.getElementById('modalContent').innerHTML = `<h3>${title}</h3>${body}`; document.getElementById('modalBackdrop').classList.add('show') }
function closeModal() { document.getElementById('modalBackdrop').classList.remove('show') }
document.getElementById('closeModal').onclick = closeModal;
document.getElementById('modalBackdrop').addEventListener('click', e => { if (e.target.id === 'modalBackdrop') closeModal() });

function memberOptions(selected = '', includeInactive = false) {
  const list = includeInactive ? db.members : db.members.filter(m => m.status !== 'Inactive' || m.id === selected);
  let opts = '<option value="">Select member</option>' + list.map(m => `<option value="${m.id}" ${m.id === selected ? 'selected' : ''}>${esc(m.name)} · ${esc(m.rank)}${m.status === 'Inactive' ? ' (Inactive)' : ''}</option>`).join('');
  if (selected && !db.members.some(m => m.id === selected)) {
    opts += `<option value="${esc(selected)}" selected>Deleted member (${esc(selected)})</option>`;
  }
  return opts;
}

function memberForm(m = null) {
  openModal(m ? 'Edit member' : 'Register member', `<form id="memberForm"><div class="form-grid">
 <div class="field"><label>Member name *</label><input name="name" required maxlength="70" value="${esc(m?.name || '')}" placeholder="In-game name"></div>
 <div class="field"><label>Member ID / callsign</label><input name="code" maxlength="30" value="${esc(m?.code || '')}" placeholder="Optional identifier"></div>
 <div class="field"><label>Rank *</label><select name="rank" required>${ranks.map(r => `<option ${m?.rank === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
 <div class="field"><label>Status</label><select name="status"><option ${!m || m.status === 'Active' ? 'selected' : ''}>Active</option><option ${m?.status === 'Inactive' ? 'selected' : ''}>Inactive</option></select></div>
 <div class="field"><label>Date recruited</label><input type="date" name="joined" value="${m?.joined || today()}"></div>
 <div class="field"><label>Contact / notes label</label><input name="contact" value="${esc(m?.contact || '')}" placeholder="Optional"></div>
 <div class="field wide"><label>Leadership notes</label><textarea name="notes" placeholder="Notes visible to ledger users">${esc(m?.notes || '')}</textarea></div>
 </div><div class="form-actions"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">Save member</button></div></form>`);
  document.getElementById('memberForm').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target), data = Object.fromEntries(f);
    if (m) {
      if (m.rank !== data.rank) {
        m.rankHistory = m.rankHistory || [];
        m.rankHistory.push({ rank: data.rank, date: today() });
      }
      Object.assign(m, data);
    } else {
      db.members.push({ id: uid('VG'), ...data, created: new Date().toISOString(), rankHistory: [{ rank: data.rank, date: data.joined || today() }] });
    }
    save();
    closeModal();
    toast(m ? 'Member updated' : 'Member registered');
  };
}

function viewMember(id) {
  const m = member(id);
  if (!m) return;
  currentMember = id;
  const w = db.work.filter(x => x.memberId === id);
  const ops = db.operations.filter(x => x.participants.some(p => p.memberId === id));
  const txs = db.money.filter(x => x.memberId === id).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const workGross = w.reduce((s, x) => s + round2(x.gross || 0), 0);
  const workClean = w.reduce((s, x) => s + round2(x.cleanFee || 0), 0);
  const workVagos = w.reduce((s, x) => s + round2(x.vagosShare || 0), 0);
  const workPaid = w.reduce((s, x) => s + round2(x.paid || 0), 0);
  const qty = w.reduce((s, x) => s + Number(x.quantity || 0), 0);
  const opPayouts = ops.reduce((s, x) => s + round2(x.participants.find(p => p.memberId === id)?.payout || 0), 0);
  const totalReceived = round2(workPaid + opPayouts);

  openModal('Member profile', `<div class="profile-head"><div class="avatar">${esc(m.name.slice(0, 1).toUpperCase())}</div><div style="flex:1"><h3>${esc(m.name)}</h3><div class="sub">${esc(m.id)} ${m.code ? '· ' + esc(m.code) : ''}</div><div style="margin-top:6px"><span class="pill">${esc(m.rank)}</span> <span class="pill ${m.status === 'Inactive' ? 'red' : 'gray'}">${esc(m.status)}</span></div></div><button class="btn small" id="editProfile">Edit</button></div>
 <div class="profile-layout">
  <div class="mini-stat"><strong>${money(workGross)}</strong><span>Work value / gross</span></div>
  <div class="mini-stat"><strong>${money(workClean)}</strong><span>Total cleaning fees</span></div>
  <div class="mini-stat"><strong class="pos">${money(workVagos)}</strong><span>Vagos contributions</span></div>
  <div class="mini-stat"><strong>${money(totalReceived)}</strong><span>Total payments received</span></div>
  <div class="mini-stat"><strong>${w.length}</strong><span>Work assignments</span></div>
  <div class="mini-stat"><strong>${qty.toLocaleString()}</strong><span>Resources / units</span></div>
  <div class="mini-stat"><strong>${ops.length}</strong><span>Operations attended</span></div>
  <div class="mini-stat"><strong>${money(opPayouts)}</strong><span>Operation payouts</span></div>
 </div>
 <div class="panel" style="margin-top:15px;box-shadow:none"><div class="panel-head"><h3>Member details</h3><span class="sub">Joined ${dateFmt(m.joined)}</span></div><div class="sub">Contact: ${esc(m.contact || '—')}<br>Notes: ${esc(m.notes || '—')}</div></div>
 <div class="panel" style="box-shadow:none"><h3>Rank history</h3><div class="sub">${(m.rankHistory || []).map(x => `${esc(x.rank)} — ${dateFmt(x.date)}`).join('<br>') || 'No history recorded'}</div></div>
 <div class="panel" style="box-shadow:none"><h3>Work assignments (${w.length})</h3>${w.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Job / Resource</th><th>Qty</th><th>Gross / Value</th><th>Clean / Vagos</th><th>Paid</th><th>Status</th></tr></thead><tbody>${w.slice().reverse().map(x => `<tr><td>${dateFmt(x.date)}</td><td>${esc(x.job)}<div class="muted">${esc(x.type)}</div></td><td>${Number(x.quantity || 0)} ${esc(x.unit || '')}</td><td>${money(x.gross)}</td><td>${x.type === 'Resource gathering' ? '<span class="muted">Buyback</span>' : `${money(x.cleanFee)} / <span class="pos">${money(x.vagosShare)}</span>`}</td><td>${money(x.paid)}</td><td><span class="pill ${x.workStatus === 'Pending' ? 'gold' : 'gray'}">${esc(x.workStatus || 'Completed')}</span><div class="muted">${esc(x.payStatus || 'Unpaid')}</div></td></tr>`).join('')}</tbody></table></div>` : empty('No work recorded yet')}</div>
 <div class="panel" style="box-shadow:none"><h3>Operation participation (${ops.length})</h3>${ops.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Operation</th><th>Outcome</th><th>Role</th><th>Payout</th></tr></thead><tbody>${ops.slice().reverse().map(o => { let p = o.participants.find(p => p.memberId === id); return `<tr><td>${dateFmt(o.date)}</td><td>${esc(o.name)}</td><td><span class="pill ${o.outcome === 'Failed' ? 'red' : 'gray'}">${esc(o.outcome)}</span></td><td>${esc(p.role || 'Participant')}</td><td>${money(p.payout)}</td></tr>` }).join('')}</tbody></table></div>` : empty('No operations recorded yet')}</div>
 <div class="panel" style="box-shadow:none"><h3>Member transaction history (${txs.length})</h3>${txs.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Description</th><th>Amount</th></tr></thead><tbody>${txs.map(t => `<tr><td>${dateFmt(t.date)}</td><td><span class="pill ${t.type === 'Withdrawal' ? 'red' : ''}">${esc(t.type)}</span></td><td>${esc(t.category)}</td><td>${esc(t.description || '—')}</td><td class="${t.type === 'Withdrawal' ? 'neg' : 'pos'}">${t.type === 'Withdrawal' ? '−' : '+'}${money(t.amount)}</td></tr>`).join('')}</tbody></table></div>` : empty('No direct treasury transactions linked to this member')}</div>
 <div class="form-actions"><button class="btn danger" id="deleteProfile">Permanently delete member</button><button class="btn primary" id="profileWork">＋ Log work</button><button class="btn" id="profileOp">＋ Log operation</button></div>`);
  document.getElementById('editProfile').onclick = () => memberForm(m);
  document.getElementById('deleteProfile').onclick = () => deleteMember(id);
  document.getElementById('profileWork').onclick = () => workForm(id);
  document.getElementById('profileOp').onclick = () => operationForm(id);
}

async function deleteMember(id) {
  if (cloudRole !== 'jefe') { toast('Only the Jefe can permanently delete members'); return; }
  const m = member(id); if (!m) return;
  const linkedWork = db.work.filter(w => w.memberId === id || (w.workerIds || []).includes(id)).length;
  const linkedOps = db.operations.filter(o => (o.participants || []).some(p => p.memberId === id)).length;
  const linkedTx = db.money.filter(t => t.memberId === id).length;
  const message = `PERMANENTLY DELETE ${m.name.toUpperCase()}?

This cannot be undone. The member and rank history will be deleted. Their links to ${linkedWork} work assignment(s), ${linkedOps} operation(s), and ${linkedTx} treasury transaction(s) will be removed, but the shared work, operation, and treasury records will remain.

Continue?`;
  if (!confirm(message)) return;
  const dbId = memberDbId(id);
  if (!dbId) { toast('Cannot find this member’s Supabase ID. Refresh and try again.'); return; }
  const btn = document.getElementById('deleteProfile'); if (btn) { btn.disabled = true; btn.textContent = 'Deleting…'; }
  try {
    const { error } = await cloud.rpc('delete_member_completely', { target_member_id: dbId });
    if (error) throw new Error(error.message);
    db.members = db.members.filter(x => x.id !== id);
    db.work = db.work.map(w => ({ ...w, memberId: w.memberId === id ? '' : w.memberId, workerIds: (w.workerIds || []).filter(mid => mid !== id) }));
    db.operations = db.operations.map(o => ({ ...o, participants: (o.participants || []).filter(p => p.memberId !== id) }));
    db.money = db.money.map(t => t.memberId === id ? { ...t, memberId: '' } : t);
    cloudIds.members.delete(id);
    save();
    closeModal();
    toast(`${m.name} permanently deleted`);
  } catch (err) {
    console.error('Member deletion failed:', err);
    toast('Delete failed: ' + err.message);
    if (btn) { btn.disabled = false; btn.textContent = 'Permanently delete member'; }
  }
}

function manageRatesForm() {
  const rates = db.settings.resourceRates || DEFAULT_RESOURCE_RATES;
  const prodRates = db.settings.productionRates || DEFAULT_PRODUCTION_RATES;
  const salesProducts = db.settings.salesProducts || DEFAULT_SALES_PRODUCTS;
  function rateRowHtml(name = '', rate = '') {
    return `<div class="rate-row res-rate-row">
   <input class="rate-name" value="${esc(name)}" placeholder="Resource name (e.g. Coca leaves)" required>
   <input class="rate-val" type="number" min="0" step="0.01" value="${rate}" placeholder="Unit price ($)" required>
   <button type="button" class="btn small danger remove-rate-btn" title="Remove">✕</button>
  </div>`;
  }
  function prodRateRowHtml(name = '', rate = '', unit = '') {
    return `<div class="rate-row prod-rate-row" style="grid-template-columns:1.3fr .75fr .75fr auto">
   <input class="prod-name" value="${esc(name)}" placeholder="Product (e.g. Coke (bags))" required>
   <input class="prod-val" type="number" min="0" step="0.01" value="${rate}" placeholder="$ / unit" required>
   <input class="prod-unit" value="${esc(unit)}" placeholder="Unit (bags)">
   <button type="button" class="btn small danger remove-prod-btn" title="Remove">✕</button>
  </div>`;
  }
  function salesProdRowHtml(name = '', unit = '') {
    return `<div class="rate-row sales-prod-row" style="grid-template-columns:1.5fr .9fr auto">
   <input class="sales-prod-name" value="${esc(name)}" placeholder="Product sold (e.g. Coke (bags))" required>
   <input class="sales-prod-unit" value="${esc(unit)}" placeholder="Unit (bags)">
   <button type="button" class="btn small danger remove-sales-prod-btn" title="Remove">✕</button>
  </div>`;
  }
  openModal('Rates & Product Catalog', `<form id="ratesForm">
  <div class="sub" style="margin-bottom:10px"><b>Resource Gathering Buyback Prices</b> — Default price per unit gathered.</div>
  <div id="ratesList">${rates.map(r => rateRowHtml(r.name, r.rate)).join('')}</div>
  <button type="button" class="btn small" id="addRateRowBtn" style="margin-top:4px;margin-bottom:16px">＋ Add resource</button>

  <div style="border-top:1px solid var(--line);padding-top:14px;margin-bottom:10px" class="sub"><b>Production Worker Pay Rates</b> — Default payout per unit produced (split evenly among participating workers).</div>
  <div id="prodRatesList">${prodRates.map(r => prodRateRowHtml(r.name, r.rate, r.unit || 'units')).join('')}</div>
  <button type="button" class="btn small" id="addProdRowBtn" style="margin-top:4px;margin-bottom:16px">＋ Add production item</button>

  <div style="border-top:1px solid var(--line);padding-top:14px;margin-bottom:10px" class="sub"><b>Sales Products</b> — Products available in the Sales Assignment dropdown (5% cleaning fee, 30% Vagos Treasury share).</div>
  <div id="salesProdList">${salesProducts.map(r => salesProdRowHtml(r.name, r.unit || 'units')).join('')}</div>
  <button type="button" class="btn small" id="addSalesProdRowBtn" style="margin-top:4px">＋ Add sales product</button>

  <div class="form-actions">
   <button type="button" class="btn" onclick="closeModal()">Cancel</button>
   <button class="btn primary">Save settings</button>
  </div>
 </form>`);

  document.getElementById('addRateRowBtn').onclick = () => {
    document.getElementById('ratesList').insertAdjacentHTML('beforeend', rateRowHtml('', ''));
  };
  document.getElementById('addProdRowBtn').onclick = () => {
    document.getElementById('prodRatesList').insertAdjacentHTML('beforeend', prodRateRowHtml('', '', 'units'));
  };
  document.getElementById('addSalesProdRowBtn').onclick = () => {
    document.getElementById('salesProdList').insertAdjacentHTML('beforeend', salesProdRowHtml('', 'units'));
  };
  document.getElementById('ratesList').addEventListener('click', e => {
    if (e.target.classList.contains('remove-rate-btn')) {
      const rows = document.querySelectorAll('.res-rate-row');
      if (rows.length <= 1) { alert('Keep at least one resource price.'); return }
      e.target.closest('.res-rate-row').remove();
    }
  });
  document.getElementById('prodRatesList').addEventListener('click', e => {
    if (e.target.classList.contains('remove-prod-btn')) {
      const rows = document.querySelectorAll('.prod-rate-row');
      if (rows.length <= 1) { alert('Keep at least one production item.'); return }
      e.target.closest('.prod-rate-row').remove();
    }
  });
  document.getElementById('salesProdList').addEventListener('click', e => {
    if (e.target.classList.contains('remove-sales-prod-btn')) {
      const rows = document.querySelectorAll('.sales-prod-row');
      if (rows.length <= 1) { alert('Keep at least one sales product.'); return }
      e.target.closest('.sales-prod-row').remove();
    }
  });
  document.getElementById('ratesForm').onsubmit = e => {
    e.preventDefault();
    const nextRes = [];
    document.querySelectorAll('.res-rate-row').forEach(r => {
      const name = r.querySelector('.rate-name').value.trim();
      const rate = round2(r.querySelector('.rate-val').value || 0);
      if (name && rate >= 0) nextRes.push({ name, rate });
    });
    const nextProd = [];
    document.querySelectorAll('.prod-rate-row').forEach(r => {
      const name = r.querySelector('.prod-name').value.trim();
      const rate = round2(r.querySelector('.prod-val').value || 0);
      const unit = r.querySelector('.prod-unit').value.trim() || 'units';
      if (name && rate >= 0) nextProd.push({ name, rate, unit });
    });
    const nextSales = [];
    document.querySelectorAll('.sales-prod-row').forEach(r => {
      const name = r.querySelector('.sales-prod-name').value.trim();
      const unit = r.querySelector('.sales-prod-unit').value.trim() || 'units';
      if (name) nextSales.push({ name, unit });
    });
    if (!nextRes.length) { alert('Add at least one valid resource.'); return }
    if (!nextProd.length) { alert('Add at least one valid production item.'); return }
    if (!nextSales.length) { alert('Add at least one valid sales product.'); return }
    db.settings.resourceRates = nextRes;
    db.settings.productionRates = nextProd;
    db.settings.salesProducts = nextSales;
    save();
    closeModal();
    toast('Rates & product catalog updated');
  };
}

function workForm(pre = '', existing = null) {
  const w = existing;
  const initMember = w ? w.memberId : pre;
  const initCat = w?.type || 'Resource gathering';
  const rates = db.settings.resourceRates || DEFAULT_RESOURCE_RATES;
  const prodRates = db.settings.productionRates || DEFAULT_PRODUCTION_RATES;
  const salesProducts = db.settings.salesProducts || DEFAULT_SALES_PRODUCTS;

  function resourceOptionsHtml(selectedName = '') {
    const names = rates.map(r => r.name);
    let opts = rates.map(r => `<option value="${esc(r.name)}" data-rate="${r.rate}" ${r.name === selectedName ? 'selected' : ''}>${esc(r.name)} (${money(r.rate)} ea)</option>`).join('');
    if (selectedName && selectedName !== '__custom__' && !names.includes(selectedName)) {
      opts += `<option value="${esc(selectedName)}" data-rate="0" selected>${esc(selectedName)}</option>`;
    }
    opts += `<option value="__custom__" data-rate="0" ${selectedName === '__custom__' ? 'selected' : ''}>Custom item…</option>`;
    return opts;
  }

  function gatheringRowHtml(item = null) {
    const matchedRate = item ? rates.find(r => r.name.toLowerCase() === item.name.toLowerCase()) : rates[0];
    const isCustom = item && !matchedRate;
    const selVal = item ? (isCustom ? '__custom__' : matchedRate.name) : (rates[0]?.name || '__custom__');
    const unitRate = item ? item.rate : (rates[0]?.rate || 0);
    const qty = item ? item.qty : 0;
    const sub = round2(qty * unitRate);
    return `<div class="rg-row">
   <div>
    <select class="rg-select">${resourceOptionsHtml(selVal)}</select>
    <input class="rg-custom-name" style="margin-top:5px;display:${isCustom ? 'block' : 'none'}" value="${isCustom ? esc(item.name) : ''}" placeholder="Custom resource name">
   </div>
   <input class="rg-qty" type="number" min="0" step="1" value="${qty || ''}" placeholder="Qty">
   <input class="rg-rate" type="number" min="0" step="0.01" value="${unitRate}" placeholder="$ / ea">
   <div class="rg-line-total">${money(sub)}</div>
   <button type="button" class="btn small danger rg-del" title="Remove item">✕</button>
  </div>`;
  }

  const initGatheringRows = (w && w.type === 'Resource gathering' && Array.isArray(w.items) && w.items.length)
    ? w.items.map(it => gatheringRowHtml(it)).join('')
    : gatheringRowHtml(w && w.type === 'Resource gathering' && w.job ? { name: w.job, qty: w.quantity, rate: w.quantity > 0 ? round2(w.gross / w.quantity) : 0 } : null);

  // Production init values
  const initProdJob = (w && w.type === 'Production') ? w.job : (prodRates[0]?.name || 'Coke (bags)');
  const matchedProd = prodRates.find(r => r.name.toLowerCase() === String(initProdJob || '').toLowerCase());
  const isCustomProd = Boolean(w && w.type === 'Production' && !matchedProd);
  const initProdSel = isCustomProd ? '__custom__' : (matchedProd?.name || '__custom__');
  const initProdRate = (w && w.type === 'Production' && w.ratePerUnit !== undefined) ? w.ratePerUnit : (matchedProd?.rate ?? 30);
  const initProdQty = (w && w.type === 'Production') ? (w.quantity || 0) : 0;
  const initProdUnit = (w && w.type === 'Production') ? (w.unit || (matchedProd?.unit || 'bags')) : (matchedProd?.unit || 'bags');
  const initWorkerCount = (w && w.type === 'Production') ? Math.max(1, Number(w.workerCount || workWorkers(w).length || 1)) : 1;
  const initCoWorkers = (w && w.type === 'Production') ? workWorkers(w).filter(id => id !== initMember) : [];

  const prodOptionsHtml = (() => {
    const names = prodRates.map(r => r.name);
    let opts = prodRates.map(r => `<option value="${esc(r.name)}" data-rate="${r.rate}" data-unit="${esc(r.unit || 'units')}" ${r.name === initProdSel ? 'selected' : ''}>${esc(r.name)} (${money(r.rate)} / ${esc(r.unit || 'unit')})</option>`).join('');
    if (initProdSel && initProdSel !== '__custom__' && !names.includes(initProdSel)) {
      opts += `<option value="${esc(initProdSel)}" data-rate="${initProdRate}" data-unit="${esc(initProdUnit)}" selected>${esc(initProdSel)}</option>`;
    }
    opts += `<option value="__custom__" data-rate="0" data-unit="units" ${initProdSel === '__custom__' ? 'selected' : ''}>Custom product…</option>`;
    return opts;
  })();

  function coWorkerRowHtml(selectedId = '') {
    return `<div class="prod-coworker-row" style="display:flex;gap:7px;align-items:center;margin-top:6px">
   <select class="prod-coworker-sel" style="flex:1">${memberOptions(selectedId, Boolean(w))}</select>
   <button type="button" class="btn small danger prod-coworker-del" title="Remove">✕</button>
  </div>`;
  }

  // Sales assignment init values
  const initSalesJob = (w && w.type === 'Sales assignment') ? w.job : (salesProducts[0]?.name || 'Coke (bags)');
  const matchedSales = salesProducts.find(r => r.name.toLowerCase() === String(initSalesJob || '').toLowerCase());
  const isCustomSales = Boolean(w && w.type === 'Sales assignment' && !matchedSales);
  const initSalesSel = isCustomSales ? '__custom__' : (matchedSales?.name || '__custom__');
  const initSalesQty = (w && w.type === 'Sales assignment') ? (w.quantity || 0) : 0;
  const initSalesUnit = (w && w.type === 'Sales assignment') ? (w.unit || (matchedSales?.unit || 'bags')) : (matchedSales?.unit || 'bags');
  const initSalesDirty = (w && w.type === 'Sales assignment') ? (w.gross || 0) : 0;
  const initSalesCleanPct = (w && w.type === 'Sales assignment' && w.cleanPct !== undefined) ? w.cleanPct : 5;
  const initSalesVagosPct = (w && w.type === 'Sales assignment' && w.vagosPct !== undefined) ? w.vagosPct : 30;

  const salesOptionsHtml = (() => {
    const names = salesProducts.map(r => r.name);
    let opts = salesProducts.map(r => `<option value="${esc(r.name)}" data-unit="${esc(r.unit || 'units')}" ${r.name === initSalesSel ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
    if (initSalesSel && initSalesSel !== '__custom__' && !names.includes(initSalesSel)) {
      opts += `<option value="${esc(initSalesSel)}" data-unit="${esc(initSalesUnit)}" selected>${esc(initSalesSel)}</option>`;
    }
    opts += `<option value="__custom__" data-unit="units" ${initSalesSel === '__custom__' ? 'selected' : ''}>Custom product…</option>`;
    return opts;
  })();

  openModal(w ? 'Edit work assignment' : 'Record work assignment', `<form id="workForm"><div class="form-grid">
  <div class="field"><label>Lead / Primary Member *</label><select name="memberId" id="wkPrimaryMember" required>${memberOptions(initMember, Boolean(w))}</select></div>
  <div class="field"><label>Date *</label><input type="date" name="date" value="${w?.date || today()}" required></div>
  <div class="field wide"><label>Work category *</label><select name="type" id="wkCategory">${['Resource gathering', 'Production', 'Sales assignment', 'Crafting', 'Other'].map(c => `<option ${initCat === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>

  <!-- RESOURCE GATHERING SPECIFIC SECTION -->
  <div class="rg-box" id="secGathering">
   <div class="rg-head">
    <span>Resources Gathered (Auto-Priced)</span>
    <button type="button" class="btn small" id="rgAddRow">＋ Add resource</button>
   </div>
   <div class="rg-row-head">
    <div>Resource</div><div>Qty gathered</div><div>Unit price ($)</div><div style="text-align:right">Subtotal</div><div></div>
   </div>
   <div id="rgRows">${initGatheringRows}</div>
   <div class="calc-box" style="margin-top:10px;grid-template-columns:repeat(3,minmax(0,1fr))">
    <div class="calc-item"><span>Total qty gathered</span><strong id="rgTotalQty">0</strong></div>
    <div class="calc-item highlight"><span>Auto-calculated payout total</span><strong id="rgTotalOwed">$0</strong></div>
    <div class="calc-item gold"><span>Balance remaining</span><strong id="rgBalanceDue">$0</strong></div>
   </div>
  </div>

  <!-- PRODUCTION SPECIFIC SECTION (Coke, Moonshine, etc. + Worker Count & Even Split Calculator) -->
  <div class="rg-box" id="secProduction" style="display:none">
   <div class="rg-head"><span>Production Batch & Worker Pay Split</span></div>
   <div class="form-grid" style="gap:10px">
    <div class="field">
     <label>What was produced *</label>
     <select id="prodSelect">${prodOptionsHtml}</select>
     <input id="prodCustomName" style="margin-top:5px;display:${isCustomProd ? 'block' : 'none'}" value="${isCustomProd ? esc(initProdJob) : ''}" placeholder="e.g. Coke (bags), Moonshine (bottles)">
    </div>
    <div class="field">
     <label>How many produced *</label>
     <input id="prodQty" type="number" min="0" step="1" value="${initProdQty || ''}" placeholder="e.g. 100">
    </div>
    <div class="field">
     <label>Pay rate per unit ($)</label>
     <input id="prodRate" type="number" min="0" step="0.01" value="${initProdRate}" placeholder="e.g. 30">
    </div>
    <div class="field">
     <label>Unit label</label>
     <input id="prodUnit" value="${esc(initProdUnit)}" placeholder="bags, bottles, units">
    </div>
    <div class="field">
     <label>How many workers participated *</label>
     <input id="prodWorkerCount" type="number" min="1" step="1" value="${initWorkerCount}">
    </div>
    <div class="field">
     <label>Additional workers (optional)</label>
     <div id="prodCoWorkers">${initCoWorkers.map(id => coWorkerRowHtml(id)).join('')}</div>
     <button type="button" class="btn small" id="addCoWorkerBtn" style="margin-top:4px;justify-self:start">＋ Tag co-worker</button>
    </div>
   </div>
   <div class="calc-box" style="margin-top:12px;grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="calc-item"><span>Total job pay</span><strong id="prodTotalPay">$0</strong></div>
    <div class="calc-item"><span>Workers splitting</span><strong id="prodSplitCount">1</strong></div>
    <div class="calc-item highlight"><span>Pay per worker</span><strong id="prodPerWorker">$0</strong></div>
    <div class="calc-item gold"><span>Unpaid balance</span><strong id="prodBalanceDue">$0</strong></div>
   </div>
  </div>

  <!-- SALES ASSIGNMENT SPECIFIC SECTION -->
  <div class="rg-box" id="secSales" style="display:none">
   <div class="rg-head"><span>Sales Assignment · Dirty Cash & Treasury Split (5% Clean / 30% Vagos)</span></div>
   <div class="form-grid" style="gap:10px">
    <div class="field">
     <label>Product sold *</label>
     <select id="salesSelect">${salesOptionsHtml}</select>
     <input id="salesCustomName" style="margin-top:5px;display:${isCustomSales ? 'block' : 'none'}" value="${isCustomSales ? esc(initSalesJob) : ''}" placeholder="e.g. Coke (bags), Moonshine (bottles)">
    </div>
    <div class="field">
     <label>How many were sold *</label>
     <div style="display:grid;grid-template-columns:1.2fr .8fr;gap:7px">
      <input id="salesQty" type="number" min="0" step="1" value="${initSalesQty || ''}" placeholder="Qty sold">
      <input id="salesUnit" value="${esc(initSalesUnit)}" placeholder="bags, bottles">
     </div>
    </div>
    <div class="field">
     <label>Dirty cash brought back ($) *</label>
     <input id="salesDirtyCash" type="number" min="0" step="0.01" value="${initSalesDirty || ''}" placeholder="e.g. 50000">
    </div>
    <div class="field" style="grid-template-columns:1fr 1fr;gap:7px">
     <div>
      <label>Cleaning fee (%)</label>
      <input id="salesCleanPct" type="number" min="0" max="100" step="0.01" value="${initSalesCleanPct}">
     </div>
     <div>
      <label>Vagos Treasury (%)</label>
      <input id="salesVagosPct" type="number" min="0" max="100" step="0.01" value="${initSalesVagosPct}">
     </div>
    </div>
   </div>
   <div class="calc-box" style="margin-top:12px;grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="calc-item"><span>Cleaning fee (5%)</span><strong id="salesCalcClean">$0</strong></div>
    <div class="calc-item"><span>Net clean cash</span><strong id="salesCalcNet">$0</strong></div>
    <div class="calc-item highlight"><span>Vagos Treasury (30%)</span><strong id="salesCalcVagos">$0</strong></div>
    <div class="calc-item gold"><span>Remaining seller cut</span><strong id="salesCalcRem">$0</strong></div>
   </div>
  </div>

  <!-- OTHER STANDARD CATEGORIES (Crafting, Other) -->
  <div class="field std-only"><label id="stdJobLabel">Job / assignment description *</label><input name="job" id="wkJob" value="${esc(w && w.type !== 'Resource gathering' && w.type !== 'Production' && w.type !== 'Sales assignment' ? w.job : '')}" placeholder="e.g. Weapon crafting, delivery"></div>
  <div class="field std-only"><label id="stdQtyLabel">Quantity</label><input name="quantity" id="wkStdQty" type="number" min="0" step="0.01" value="${w && w.type !== 'Resource gathering' && w.type !== 'Production' && w.type !== 'Sales assignment' ? w.quantity : 0}"></div>
  <div class="field std-only"><label>Unit</label><input name="unit" id="wkStdUnit" value="${esc(w && w.type !== 'Resource gathering' && w.type !== 'Production' && w.type !== 'Sales assignment' ? w.unit : '')}" placeholder="batches, bricks, units…"></div>
  <div class="field std-only"><label>Gross earnings ($) *</label><input name="gross" id="wkGross" type="number" min="0" step="0.01" value="${w && w.type !== 'Resource gathering' && w.type !== 'Production' && w.type !== 'Sales assignment' ? w.gross : 0}"></div>
  <div class="field std-only" id="fieldCleanPct"><label>Cleaning fee (%)</label><input name="cleanPct" id="wkCleanPct" type="number" min="0" max="100" step="0.01" value="${w && w.type !== 'Resource gathering' && w.type !== 'Production' && w.type !== 'Sales assignment' ? w.cleanPct : 5}"></div>
  <div class="field std-only" id="fieldVagosPct"><label>Vagos organization share (% of net)</label><input name="vagosPct" id="wkVagosPct" type="number" min="0" max="100" step="0.01" value="${w && w.type !== 'Resource gathering' && w.type !== 'Production' && w.type !== 'Sales assignment' ? w.vagosPct : 35}"></div>
  <div class="calc-box std-only" id="stdCalcBox">
   <div class="calc-item"><span>Cleaning fee</span><strong id="wkCalcClean">$0</strong></div>
   <div class="calc-item"><span>Net after cleaning</span><strong id="wkCalcNet">$0</strong></div>
   <div class="calc-item highlight"><span>Vagos share (auto deposit)</span><strong id="wkCalcVagos">$0</strong></div>
   <div class="calc-item gold"><span>Remaining after Vagos</span><strong id="wkCalcRem">$0</strong></div>
  </div>

  <!-- SHARED PAYMENT & NOTES FIELDS -->
  <div class="field"><label>Work status</label><select name="workStatus" id="wkWorkStatus">
   <option value="Pending" ${(w?.workStatus || 'Completed') === 'Pending' ? 'selected' : ''}>Pending — not returned / not completed</option>
   <option value="Completed" ${(w?.workStatus || 'Completed') === 'Completed' ? 'selected' : ''}>Completed</option>
  </select></div>
  <div class="field"><label>Payment status</label><select name="payStatus" id="wkPayStatus">${['Unpaid', 'Partial', 'Paid'].map(s => `<option ${(w?.payStatus || 'Unpaid') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
  <div class="field"><label>Amount actually paid ($)</label><input name="paid" id="wkPaid" type="number" min="0" step="0.01" value="${w ? w.paid : 0}"></div>
  <div class="field wide"><label>Payment source</label><select name="source" id="wkSource">
   <option value="Vagos Treasury" ${(w?.source || 'Vagos Treasury') === 'Vagos Treasury' ? 'selected' : ''}>Vagos Treasury (records withdrawal)</option>
   <option value="Direct from remaining" ${w?.source === 'Direct from remaining' ? 'selected' : ''}>Direct cash / retained from remaining</option>
   <option value="Unpaid" ${w?.source === 'Unpaid' ? 'selected' : ''}>Not paid yet</option>
  </select></div>
  <div class="field wide"><label>Notes</label><textarea name="notes" placeholder="Details, splits, or payment notes">${esc(w?.notes || '')}</textarea></div>
 </div><div class="form-actions">${w ? `<button type="button" class="btn danger" id="delWorkBtn" style="margin-right:auto">Delete entry</button>` : ''}<button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">${w ? 'Update work entry' : 'Save work entry'}</button></div></form>`);

  const catEl = document.getElementById('wkCategory');
  const secGathering = document.getElementById('secGathering');
  const secProduction = document.getElementById('secProduction');
  const secSales = document.getElementById('secSales');
  const stdEls = document.querySelectorAll('.std-only');
  const rgRowsEl = document.getElementById('rgRows');
  const paidEl = document.getElementById('wkPaid');
  const payStatusEl = document.getElementById('wkPayStatus');

  const prodSelEl = document.getElementById('prodSelect');
  const prodCustomEl = document.getElementById('prodCustomName');
  const prodQtyEl = document.getElementById('prodQty');
  const prodRateEl = document.getElementById('prodRate');
  const prodUnitEl = document.getElementById('prodUnit');
  const prodWorkerCountEl = document.getElementById('prodWorkerCount');
  const prodCoWorkersEl = document.getElementById('prodCoWorkers');

  const salesSelEl = document.getElementById('salesSelect');
  const salesCustomEl = document.getElementById('salesCustomName');
  const salesQtyEl = document.getElementById('salesQty');
  const salesUnitEl = document.getElementById('salesUnit');
  const salesDirtyEl = document.getElementById('salesDirtyCash');
  const salesCleanPctEl = document.getElementById('salesCleanPct');
  const salesVagosPctEl = document.getElementById('salesVagosPct');

  function getGatheringSummary() {
    let totalQty = 0;
    let totalCost = 0;
    const items = [];
    rgRowsEl.querySelectorAll('.rg-row').forEach(row => {
      const sel = row.querySelector('.rg-select');
      const customInput = row.querySelector('.rg-custom-name');
      const name = sel.value === '__custom__' ? customInput.value.trim() : sel.value;
      const qty = Math.max(0, Number(row.querySelector('.rg-qty').value || 0));
      const rate = Math.max(0, round2(row.querySelector('.rg-rate').value || 0));
      const subtotal = roundMoney(qty * rate);
      row.querySelector('.rg-line-total').textContent = money(subtotal);
      totalQty += qty;
      totalCost = roundMoney(totalCost + subtotal);
      if (name && (qty > 0 || rate > 0)) {
        items.push({ name, qty, rate, subtotal });
      }
    });
    return { totalQty, totalCost, items };
  }

  function getProductionSummary() {
    const productName = prodSelEl.value === '__custom__' ? prodCustomEl.value.trim() : prodSelEl.value;
    const qty = Math.max(0, Number(prodQtyEl.value || 0));
    const ratePerUnit = Math.max(0, round2(prodRateEl.value || 0));
    const unit = (prodUnitEl.value || 'units').trim();
    const totalPay = roundMoney(qty * ratePerUnit);
    const coIds = [...prodCoWorkersEl.querySelectorAll('.prod-coworker-sel')].map(s => s.value).filter(Boolean);
    const typedCount = Math.max(1, Math.floor(Number(prodWorkerCountEl.value || 1)));
    const primaryId = document.getElementById('wkPrimaryMember').value;
    const uniqueIds = [...new Set([primaryId, ...coIds].filter(Boolean))];
    const workerCount = Math.max(typedCount, uniqueIds.length || 1, 1);
    const perWorkerPay = roundMoney(totalPay / workerCount);
    return { productName, qty, ratePerUnit, unit, totalPay, workerCount, perWorkerPay, workerIds: uniqueIds };
  }

  function getSalesSummary() {
    const productName = salesSelEl.value === '__custom__' ? salesCustomEl.value.trim() : salesSelEl.value;
    const qty = Math.max(0, Number(salesQtyEl.value || 0));
    const unit = (salesUnitEl.value || 'units').trim();
    const dirtyCash = Math.max(0, roundMoney(salesDirtyEl.value || 0));
    const cleanPct = Math.min(100, Math.max(0, Number(salesCleanPctEl.value || 0)));
    const vagosPct = Math.min(100, Math.max(0, Number(salesVagosPctEl.value || 0)));
    const c = calcSplit(dirtyCash, cleanPct, vagosPct);
    return { productName, qty, unit, dirtyCash, cleanPct, vagosPct, ...c };
  }

  function updateAllPreviews() {
    const cat = catEl.value;
    const isGathering = (cat === 'Resource gathering');
    const isProduction = (cat === 'Production');
    const isSales = (cat === 'Sales assignment');
    secGathering.style.display = isGathering ? 'block' : 'none';
    secProduction.style.display = isProduction ? 'block' : 'none';
    secSales.style.display = isSales ? 'block' : 'none';
    stdEls.forEach(el => el.style.display = (!isGathering && !isProduction && !isSales) ? '' : 'none');
    document.getElementById('wkJob').required = (!isGathering && !isProduction && !isSales);

    if (isGathering) {
      const { totalQty, totalCost } = getGatheringSummary();
      const paid = round2(paidEl.value || 0);
      const remDue = round2(totalCost - paid);
      document.getElementById('rgTotalQty').textContent = totalQty.toLocaleString();
      document.getElementById('rgTotalOwed').textContent = money(totalCost);
      document.getElementById('rgBalanceDue').textContent = money(remDue);
    } else if (isProduction) {
      const p = getProductionSummary();
      const paid = round2(paidEl.value || 0);
      const remDue = round2(p.totalPay - paid);
      document.getElementById('prodTotalPay').textContent = money(p.totalPay);
      document.getElementById('prodSplitCount').textContent = p.workerCount;
      document.getElementById('prodPerWorker').textContent = money(p.perWorkerPay);
      document.getElementById('prodBalanceDue').textContent = money(remDue);
    } else if (isSales) {
      const s = getSalesSummary();
      document.getElementById('salesCalcClean').textContent = money(s.cleanFee);
      document.getElementById('salesCalcNet').textContent = money(s.net);
      document.getElementById('salesCalcVagos').textContent = money(s.vagosShare);
      document.getElementById('salesCalcRem').textContent = money(s.remaining);
    } else {
      const jobLbl = document.getElementById('stdJobLabel');
      const qtyLbl = document.getElementById('stdQtyLabel');
      const cleanField = document.getElementById('fieldCleanPct');
      const vagosField = document.getElementById('fieldVagosPct');
      if (cat === 'Crafting') {
        jobLbl.textContent = 'Item crafted *';
        qtyLbl.textContent = 'Quantity crafted';
        cleanField.style.display = 'none';
        vagosField.style.display = 'none';
        document.getElementById('wkCleanPct').value = 0;
        document.getElementById('wkVagosPct').value = 0;
      } else {
        jobLbl.textContent = 'Job / assignment description *';
        qtyLbl.textContent = 'Quantity';
        cleanField.style.display = '';
        vagosField.style.display = '';
      }

      const g = Number(document.getElementById('wkGross').value || 0);
      const cp = Number(document.getElementById('wkCleanPct').value || 0);
      const vp = Number(document.getElementById('wkVagosPct').value || 0);
      const c = calcSplit(g, cp, vp);
      document.getElementById('wkCalcClean').textContent = money(c.cleanFee);
      document.getElementById('wkCalcNet').textContent = money(c.net);
      document.getElementById('wkCalcVagos').textContent = money(c.vagosShare);
      document.getElementById('wkCalcRem').textContent = money(c.remaining);
    }
  }

  salesSelEl.addEventListener('change', () => {
    const opt = salesSelEl.selectedOptions[0];
    if (salesSelEl.value === '__custom__') {
      salesCustomEl.style.display = 'block';
      salesCustomEl.focus();
    } else {
      salesCustomEl.style.display = 'none';
      if (opt?.dataset?.unit) salesUnitEl.value = opt.dataset.unit;
    }
    updateAllPreviews();
  });
  [salesCustomEl, salesQtyEl, salesUnitEl, salesDirtyEl, salesCleanPctEl, salesVagosPctEl].forEach(el => el.addEventListener('input', updateAllPreviews));

  prodSelEl.addEventListener('change', () => {
    const opt = prodSelEl.selectedOptions[0];
    if (prodSelEl.value === '__custom__') {
      prodCustomEl.style.display = 'block';
      prodCustomEl.focus();
    } else {
      prodCustomEl.style.display = 'none';
      if (opt?.dataset?.rate !== undefined) prodRateEl.value = opt.dataset.rate;
      if (opt?.dataset?.unit) prodUnitEl.value = opt.dataset.unit;
    }
    updateAllPreviews();
  });
  [prodCustomEl, prodQtyEl, prodRateEl, prodUnitEl, prodWorkerCountEl].forEach(el => el.addEventListener('input', updateAllPreviews));
  document.getElementById('wkPrimaryMember').addEventListener('change', updateAllPreviews);

  document.getElementById('addCoWorkerBtn').onclick = () => {
    prodCoWorkersEl.insertAdjacentHTML('beforeend', coWorkerRowHtml(''));
    const count = 1 + prodCoWorkersEl.querySelectorAll('.prod-coworker-row').length;
    if (Number(prodWorkerCountEl.value || 1) < count) prodWorkerCountEl.value = count;
    updateAllPreviews();
  };
  prodCoWorkersEl.addEventListener('change', updateAllPreviews);
  prodCoWorkersEl.addEventListener('click', e => {
    if (e.target.classList.contains('prod-coworker-del')) {
      e.target.closest('.prod-coworker-row').remove();
      updateAllPreviews();
    }
  });

  rgRowsEl.addEventListener('change', e => {
    if (e.target.classList.contains('rg-select')) {
      const row = e.target.closest('.rg-row');
      const opt = e.target.selectedOptions[0];
      const customInput = row.querySelector('.rg-custom-name');
      if (e.target.value === '__custom__') {
        customInput.style.display = 'block';
        customInput.focus();
      } else {
        customInput.style.display = 'none';
        row.querySelector('.rg-rate').value = opt?.dataset?.rate || 0;
      }
      updateAllPreviews();
    }
  });

  rgRowsEl.addEventListener('input', updateAllPreviews);
  rgRowsEl.addEventListener('click', e => {
    if (e.target.classList.contains('rg-del')) {
      const rows = rgRowsEl.querySelectorAll('.rg-row');
      if (rows.length <= 1) {
        rows[0].querySelector('.rg-qty').value = '';
        updateAllPreviews();
        return;
      }
      e.target.closest('.rg-row').remove();
      updateAllPreviews();
    }
  });

  document.getElementById('rgAddRow').onclick = () => {
    rgRowsEl.insertAdjacentHTML('beforeend', gatheringRowHtml());
    updateAllPreviews();
  };

  payStatusEl.addEventListener('change', () => {
    if (payStatusEl.value === 'Paid' && round2(paidEl.value || 0) === 0) {
      if (catEl.value === 'Resource gathering') {
        paidEl.value = getGatheringSummary().totalCost;
      } else if (catEl.value === 'Production') {
        paidEl.value = getProductionSummary().totalPay;
      } else if (catEl.value === 'Sales assignment') {
        paidEl.value = getSalesSummary().remaining;
      } else {
        const g = Number(document.getElementById('wkGross').value || 0);
        const cp = Number(document.getElementById('wkCleanPct').value || 0);
        const vp = Number(document.getElementById('wkVagosPct').value || 0);
        paidEl.value = calcSplit(g, cp, vp).remaining;
      }
      updateAllPreviews();
    } else if (payStatusEl.value === 'Unpaid') {
      paidEl.value = 0;
      updateAllPreviews();
    }
  });

  paidEl.addEventListener('input', updateAllPreviews);
  catEl.addEventListener('change', updateAllPreviews);
  ['wkGross', 'wkCleanPct', 'wkVagosPct'].forEach(id => document.getElementById(id).addEventListener('input', updateAllPreviews));
  updateAllPreviews();

  if (w) {
    document.getElementById('delWorkBtn').onclick = () => {
      if (!confirm('Delete this work entry and its linked Treasury entries?')) return;
      db.work = db.work.filter(x => x.id !== w.id);
      removeLinkedTxs(w.id);
      save();
      closeModal();
      toast('Work entry deleted');
    };
  }

  document.getElementById('workForm').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const d = Object.fromEntries(f);
    const cat = d.type;
    const paid = round2(d.paid);
    if (paid < 0) { alert('Paid amount cannot be negative.'); return }

    let entry;
    if (cat === 'Resource gathering') {
      const { totalQty, totalCost, items } = getGatheringSummary();
      if (!items.length || totalQty <= 0) {
        alert('Select at least one gathered resource and enter a quantity greater than 0.');
        return;
      }
      const summaryJob = items.map(it => `${it.qty}x ${it.name}`).join(', ');
      entry = {
        id: w ? w.id : uid('WK'),
        memberId: d.memberId,
        workerIds: d.memberId ? [d.memberId] : [],
        workerCount: 1,
        ratePerUnit: 0,
        perWorkerPay: totalCost,
        date: d.date,
        type: 'Resource gathering',
        job: summaryJob,
        items,
        quantity: totalQty,
        unit: 'items',
        gross: totalCost,
        cleanPct: 0,
        cleanFee: 0,
        net: totalCost,
        vagosPct: 0,
        vagosShare: 0,
        remaining: totalCost,
        paid,
        payStatus: d.payStatus,
        workStatus: d.workStatus || 'Completed',
        source: d.source,
        notes: d.notes.trim()
      };
    } else if (cat === 'Production') {
      const p = getProductionSummary();
      if (!p.productName) { alert('Select or enter what was produced.'); return }
      if (p.qty <= 0) { alert('Enter how many were produced (greater than 0).'); return }
      entry = {
        id: w ? w.id : uid('WK'),
        memberId: d.memberId,
        workerIds: p.workerIds,
        workerCount: p.workerCount,
        ratePerUnit: p.ratePerUnit,
        perWorkerPay: p.perWorkerPay,
        date: d.date,
        type: 'Production',
        job: p.productName,
        items: [],
        quantity: p.qty,
        unit: p.unit,
        gross: p.totalPay,
        cleanPct: 0,
        cleanFee: 0,
        net: p.totalPay,
        vagosPct: 0,
        vagosShare: 0,
        remaining: p.totalPay,
        paid,
        payStatus: d.payStatus,
        workStatus: d.workStatus || 'Completed',
        source: d.source,
        notes: d.notes.trim()
      };
    } else if (cat === 'Sales assignment') {
      const s = getSalesSummary();
      if (!s.productName) { alert('Select or enter the product sold.'); return }
      if (s.qty <= 0) { alert('Enter how many were sold (greater than 0).'); return }
      if (s.dirtyCash <= 0 && (d.workStatus || 'Completed') !== 'Pending') { alert('Enter the dirty cash brought back (greater than $0), or mark this assignment as Pending.'); return }
      if (s.cleanPct < 0 || s.cleanPct > 100 || s.vagosPct < 0 || s.vagosPct > 100) { alert('Percentages must be between 0 and 100.'); return }
      entry = {
        id: w ? w.id : uid('WK'),
        memberId: d.memberId,
        workerIds: d.memberId ? [d.memberId] : [],
        workerCount: 1,
        ratePerUnit: 0,
        perWorkerPay: s.remaining,
        date: d.date,
        type: 'Sales assignment',
        job: s.productName,
        items: [],
        quantity: s.qty,
        unit: s.unit,
        gross: s.dirtyCash,
        cleanPct: s.cleanPct,
        cleanFee: s.cleanFee,
        net: s.net,
        vagosPct: s.vagosPct,
        vagosShare: s.vagosShare,
        remaining: s.remaining,
        paid,
        payStatus: d.payStatus,
        workStatus: d.workStatus || 'Completed',
        source: d.source,
        notes: d.notes.trim()
      };
    } else {
      const gross = round2(d.gross);
      const cleanPct = Number(d.cleanPct);
      const vagosPct = Number(d.vagosPct);
      if (gross < 0 || Number(d.quantity) < 0) { alert('Amounts and quantities cannot be negative.'); return }
      if (cleanPct < 0 || cleanPct > 100 || vagosPct < 0 || vagosPct > 100) { alert('Percentages must be between 0 and 100.'); return }
      const c = calcSplit(gross, cleanPct, vagosPct);
      entry = {
        id: w ? w.id : uid('WK'),
        memberId: d.memberId,
        workerIds: d.memberId ? [d.memberId] : [],
        workerCount: 1,
        ratePerUnit: 0,
        perWorkerPay: c.remaining,
        date: d.date,
        type: cat,
        job: d.job.trim(),
        items: [],
        quantity: Number(d.quantity || 0),
        unit: d.unit.trim(),
        gross: c.gross,
        cleanPct: c.cleanPct,
        cleanFee: c.cleanFee,
        net: c.net,
        vagosPct: c.vagosPct,
        vagosShare: c.vagosShare,
        remaining: c.remaining,
        paid,
        payStatus: d.payStatus,
        workStatus: d.workStatus || 'Completed',
        source: d.source,
        notes: d.notes.trim()
      };
    }

    if (paid > 0 && entry.source === 'Vagos Treasury') {
      const oldOut = (w && w.source === 'Vagos Treasury') ? w.paid : 0;
      const oldIn = w ? w.vagosShare : 0;
      const projected = treasuryTotals().balance + oldOut - oldIn + entry.vagosShare - paid;
      if (projected < 0 && !confirm(`Warning: Recording this ${money(paid)} Treasury payout will bring the Treasury balance to ${money(projected)}. Continue?`)) {
        return;
      }
    }

    if (w) {
      Object.assign(w, entry);
    } else {
      db.work.push(entry);
    }

    upsertLinkedTx({
      linkedId: entry.id,
      linkedKind: 'work_vagos_share',
      date: entry.date,
      type: 'Deposit',
      category: entry.type === 'Sales assignment' ? 'Sales Vagos share' : 'Work Vagos share',
      amount: entry.vagosShare,
      description: entry.type === 'Sales assignment'
        ? `Sales Vagos share (${entry.vagosPct}% of ${money(entry.net)} clean) — ${nameOf(entry.memberId)}: ${entry.quantity} ${entry.unit} ${entry.job}`
        : `Vagos share (${entry.vagosPct}%) — ${nameOf(entry.memberId)}: ${entry.job}`,
      memberId: entry.memberId,
      notes: entry.notes
    });

    const workerLabel = entry.type === 'Production' && entry.workerCount > 1
      ? `${nameOf(entry.memberId)} (+${entry.workerCount - 1} worker${entry.workerCount - 1 > 1 ? 's' : ''})`
      : nameOf(entry.memberId);

    if (entry.paid > 0 && entry.source === 'Vagos Treasury') {
      upsertLinkedTx({
        linkedId: entry.id,
        linkedKind: 'work_member_payout',
        date: entry.date,
        type: 'Withdrawal',
        category: entry.type === 'Resource gathering' ? 'Resource gathering payout' : (entry.type === 'Production' ? 'Production worker payout' : 'Member work payout'),
        amount: entry.paid,
        description: `${entry.type === 'Resource gathering' ? 'Resource payout' : (entry.type === 'Production' ? 'Production payout' : 'Work payout')} — ${workerLabel}: ${entry.job}`,
        memberId: entry.memberId,
        notes: entry.notes
      });
    } else {
      const idx = db.money.findIndex(x => x.linkedId === entry.id && x.linkedKind === 'work_member_payout');
      if (idx !== -1) db.money.splice(idx, 1);
    }

    save();
    closeModal();
    toast(w ? 'Work entry updated' : 'Work entry saved');
  };
}

function participantRow(pre = '', role = '', payout = 0, paidFromTreasury = true) {
  return `<div class="participant-row" style="display:grid;grid-template-columns:1.25fr .95fr .75fr auto;gap:7px;margin:7px 0;align-items:center">
  <select name="p_member">${memberOptions(pre, true)}</select>
  <input name="p_role" value="${esc(role)}" placeholder="Role / position">
  <input name="payout" class="op-payout-input" type="number" min="0" step="0.01" value="${payout || ''}" placeholder="Payout $">
  <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--muted);white-space:nowrap" title="Deduct payout from Vagos Treasury">
   <input type="checkbox" name="p_treasury" class="op-treasury-chk" ${paidFromTreasury ? 'checked' : ''}> Paid
  </label>
 </div>`;
}

function operationForm(pre = '', existing = null) {
  const op = existing;
  const rowsHtml = op && op.participants.length
    ? op.participants.map(p => participantRow(p.memberId, p.role, p.payout, p.paidFromTreasury !== false)).join('')
    : participantRow(pre, '', 0, true);

  openModal(op ? 'Edit operation / heist' : 'Log heist or operation', `<form id="opForm"><div class="form-grid">
 <div class="field"><label>Operation name *</label><input name="name" required value="${esc(op?.name || '')}" placeholder="e.g. Pacific Standard, Jewelry Store"></div>
 <div class="field"><label>Operation category *</label><select name="type">${['Heist', 'Robbery', 'Gang operation', 'Turf / Defense', 'Smuggling', 'Meeting', 'Other'].map(c => `<option ${op?.type === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
 <div class="field"><label>Date *</label><input type="date" name="date" value="${op?.date || today()}" required></div>
 <div class="field"><label>Outcome *</label><select name="outcome">${['Success', 'Failed', 'Abandoned', 'In Progress', 'Other'].map(o => `<option ${op?.outcome === o ? 'selected' : ''}>${o}</option>`).join('')}</select></div>
 <div class="field"><label>Total gross earnings ($)</label><input name="gross" id="opGross" type="number" min="0" step="0.01" value="${op ? op.gross : 0}"></div>
 <div class="field"><label>Cleaning fee (%)</label><input name="cleanPct" id="opCleanPct" type="number" min="0" max="100" step="0.01" value="${op ? op.cleanPct : 5}"></div>
 <div class="field"><label>Vagos organization share (% of net)</label><input name="vagosPct" id="opVagosPct" type="number" min="0" max="100" step="0.01" value="${op ? op.vagosPct : 30}"></div>
 <div class="field"><label>Additional expenses ($)</label><div style="display:flex;gap:8px;align-items:center"><input name="expenses" id="opExpenses" type="number" min="0" step="0.01" value="${op ? op.expenses : 0}"><label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--muted);white-space:nowrap"><input type="checkbox" name="expensesPaidFromTreasury" ${op?.expensesPaidFromTreasury ? 'checked' : ''}> From Treasury</label></div></div>
 <div class="calc-box">
  <div class="calc-item"><span>Cleaning fee</span><strong id="opCalcClean">$0</strong></div>
  <div class="calc-item"><span>Net after cleaning</span><strong id="opCalcNet">$0</strong></div>
  <div class="calc-item highlight"><span>Vagos share (auto deposit)</span><strong id="opCalcVagos">$0</strong></div>
  <div class="calc-item gold"><span>Remaining / Unallocated</span><strong id="opCalcRem">$0</strong></div>
 </div>
 <div class="field wide"><label>Participants & Individual Payouts * <span class="muted" style="font-weight:400">(Check "Paid" to record payout as Treasury expense)</span></label><div id="participantRows">${rowsHtml}</div><button type="button" class="btn small" id="addParticipant" style="margin-top:8px">＋ Add participant</button></div>
 <div class="field wide"><label>Leadership notes</label><textarea name="notes" placeholder="Outcome, loot breakdown, equipment used, follow-up">${esc(op?.notes || '')}</textarea></div>
 </div><div class="form-actions">${op ? `<button type="button" class="btn danger" id="delOpBtn" style="margin-right:auto">Delete operation</button>` : ''}<button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">${op ? 'Update operation' : 'Save operation'}</button></div></form>`);

  function distributeOperationPayouts() {
    const g = Number(document.getElementById('opGross').value || 0);
    const cp = Number(document.getElementById('opCleanPct').value || 0);
    const vp = Number(document.getElementById('opVagosPct').value || 0);
    const exp = Number(document.getElementById('opExpenses').value || 0);
    const split = calcSplit(g, cp, vp);
    const rows = [...document.querySelectorAll('.participant-row')].filter(r => r.querySelector('[name="p_member"]').value);
    const pool = Math.max(0, split.remaining - roundMoney(exp));

rows.forEach((r, i) => {
  const input = r.querySelector('.op-payout-input');
  const amount = splitMoney(pool, rows.length, i);
  input.value = amount > 0 ? amount : '';
});
  }

  function updateOpPreview() {
    const g = Number(document.getElementById('opGross').value || 0);
    const cp = Number(document.getElementById('opCleanPct').value || 0);
    const vp = Number(document.getElementById('opVagosPct').value || 0);
    const exp = Number(document.getElementById('opExpenses').value || 0);
    const payouts = [...document.querySelectorAll('.op-payout-input')].reduce((s, el) => s + round2(el.value || 0), 0);
    const c = calcSplit(g, cp, vp);
    const unallocated = round2(c.remaining - payouts - exp);
    document.getElementById('opCalcClean').textContent = money(c.cleanFee);
    document.getElementById('opCalcNet').textContent = money(c.net);
    document.getElementById('opCalcVagos').textContent = money(c.vagosShare);
    document.getElementById('opCalcRem').textContent = `${money(c.remaining)} (${money(unallocated)} left)`;
  }

  ['opGross', 'opCleanPct', 'opVagosPct', 'opExpenses'].forEach(id => document.getElementById(id).addEventListener('input', () => {
    distributeOperationPayouts();
    updateOpPreview();
  }));
  document.getElementById('participantRows').addEventListener('change', e => {
    if (e.target.matches('[name="p_member"]')) {
      distributeOperationPayouts();
      updateOpPreview();
    }
  });
  document.getElementById('participantRows').addEventListener('input', e => {
    if (!e.target.classList.contains('op-payout-input')) updateOpPreview();
  });
  document.getElementById('addParticipant').onclick = () => {
    document.getElementById('participantRows').insertAdjacentHTML('beforeend', participantRow('', '', 0, true));
    distributeOperationPayouts();
    updateOpPreview();
  };
  distributeOperationPayouts();
  updateOpPreview();

  if (op) {
    document.getElementById('delOpBtn').onclick = () => {
      if (!confirm('Delete this operation and all linked Treasury transactions?')) return;
      db.operations = db.operations.filter(x => x.id !== op.id);
      removeLinkedTxs(op.id);
      save();
      closeModal();
      toast('Operation deleted');
    };
  }

  document.getElementById('opForm').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const gross = roundMoney(f.get('gross'));
    const cleanPct = Number(f.get('cleanPct'));
    const vagosPct = Number(f.get('vagosPct'));
    const expenses = roundMoney(f.get('expenses'));
    const expensesPaidFromTreasury = Boolean(f.get('expensesPaidFromTreasury'));

    if (gross < 0 || expenses < 0) { alert('Gross earnings and expenses cannot be negative.'); return }
    if (cleanPct < 0 || cleanPct > 100 || vagosPct < 0 || vagosPct > 100) { alert('Percentages must be between 0 and 100.'); return }

    const participants = [...document.querySelectorAll('.participant-row')].map(r => ({
      memberId: r.querySelector('[name="p_member"]').value,
      role: r.querySelector('[name="p_role"]').value.trim(),
      payout: roundMoney(r.querySelector('[name="payout"]').value || 0),
      paidFromTreasury: r.querySelector('[name="p_treasury"]').checked
    })).filter(p => p.memberId);

    if (!participants.length) { alert('Add at least one participant.'); return }
    if (participants.some(p => p.payout < 0)) { alert('Participant payouts cannot be negative.'); return }

    const c = calcSplit(gross, cleanPct, vagosPct);
    const d = {
      id: op ? op.id : uid('OP'),
      name: f.get('name').trim(),
      type: f.get('type'),
      date: f.get('date'),
      outcome: f.get('outcome'),
      gross: c.gross,
      cleanPct: c.cleanPct,
      cleanFee: c.cleanFee,
      net: c.net,
      vagosPct: c.vagosPct,
      vagosShare: c.vagosShare,
      remaining: c.remaining,
      expenses,
      expensesPaidFromTreasury,
      participants,
      notes: f.get('notes').trim()
    };

    const oldImpact = op ? db.money.filter(x => x.linkedId === op.id).reduce((s, x) => s + (x.type === 'Deposit' ? x.amount : -x.amount), 0) : 0;
    const newTreasuryOut = participants.reduce((s, p) => s + (p.paidFromTreasury ? p.payout : 0), 0) + (expensesPaidFromTreasury ? expenses : 0);
    const newImpact = c.vagosShare - newTreasuryOut;
    const projected = treasuryTotals().balance - oldImpact + newImpact;
    if (projected < 0 && !confirm(`Warning: This operation will bring the Treasury balance to ${money(projected)}. Continue?`)) {
      return;
    }

    if (op) {
      Object.assign(op, d);
    } else {
      db.operations.push(d);
    }

    removeLinkedTxs(d.id);

    if (d.vagosShare > 0) {
      db.money.push({
        id: uid('TX'),
        date: d.date,
        type: 'Deposit',
        category: 'Operation Vagos share',
        amount: d.vagosShare,
        description: `Vagos share (${d.vagosPct}%) — ${d.name}`,
        memberId: '',
        notes: d.notes,
        linkedId: d.id,
        linkedKind: 'op_vagos_share'
      });
    }

    if (d.expenses > 0 && d.expensesPaidFromTreasury) {
      db.money.push({
        id: uid('TX'),
        date: d.date,
        type: 'Withdrawal',
        category: 'Operation expense',
        amount: d.expenses,
        description: `Operation expenses — ${d.name}`,
        memberId: '',
        notes: d.notes,
        linkedId: d.id,
        linkedKind: 'op_expense'
      });
    }

    d.participants.forEach((p, idx) => {
      if (p.payout > 0 && p.paidFromTreasury) {
        db.money.push({
          id: uid('TX'),
          date: d.date,
          type: 'Withdrawal',
          category: 'Operation payout',
          amount: p.payout,
          description: `${d.name} — ${nameOf(p.memberId)}${p.role ? ' (' + p.role + ')' : ''}`,
          memberId: p.memberId,
          notes: d.notes,
          linkedId: d.id,
          linkedKind: 'op_payout_' + idx
        });
      }
    });

    save();
    closeModal();
    toast(op ? 'Operation updated' : 'Operation saved');
  };
}

function openingBalanceForm() {
  const current = round2(db.settings.openingBalance || 0);
  openModal('Set Treasury Opening Balance', `<form id="openingForm">
  <div class="sub" style="margin-bottom:14px">Enter the starting cash Vagos held before ledger tracking began. Updating this value recalculates the current available balance without altering your transaction history.</div>
  <div class="form-grid">
   <div class="field wide"><label>Opening Balance ($)</label><input name="openingBalance" type="number" step="0.01" value="${current}" required></div>
  </div>
  <div class="form-actions"><button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">Save Opening Balance</button></div>
 </form>`);
  document.getElementById('openingForm').onsubmit = e => {
    e.preventDefault();
    const val = roundMoney(new FormData(e.target).get('openingBalance'));
    if (isNaN(val)) { alert('Enter a valid number.'); return }
    db.settings.openingBalance = val;
    save();
    closeModal();
    toast('Opening balance updated');
  };
}

function moneyForm(existing = null) {
  const tx = existing;
  openModal(tx ? 'Edit Treasury Transaction' : 'Record Treasury Deposit / Withdrawal', `<form id="moneyForm"><div class="form-grid">
  <div class="field"><label>Date *</label><input type="date" name="date" value="${tx?.date || today()}" required></div>
  <div class="field"><label>Transaction type *</label><select name="type"><option ${(tx?.type || 'Deposit') === 'Deposit' ? 'selected' : ''}>Deposit</option><option ${tx?.type === 'Withdrawal' ? 'selected' : ''}>Withdrawal</option></select></div>
  <div class="field"><label>Amount ($) *</label><input name="amount" type="number" min="0.01" step="0.01" value="${tx ? tx.amount : ''}" required></div>
  <div class="field"><label>Associated member (optional)</label><select name="memberId"><option value="">None</option>${memberOptions(tx?.memberId || '', true)}</select></div>
  <div class="field wide"><label>Financial classification</label><select name="financialClass"><option value="normal" ${tx?.category !== 'Internal transfer' ? 'selected' : ''}>Income / expense</option><option value="transfer" ${tx?.category === 'Internal transfer' ? 'selected' : ''}>Internal transfer (exclude from performance)</option></select></div>
  <div class="field wide"><label>Description / reason *</label><input name="description" required value="${esc(tx?.description || '')}" placeholder="e.g. Weapon stockpile purchase, territory tribute, stash deposit"></div>
  <div class="field wide"><label>Leadership notes (optional)</label><textarea name="notes" placeholder="Additional context or authorization details">${esc(tx?.notes || '')}</textarea></div>
 </div><div class="form-actions">${tx && !tx.linkedId ? `<button type="button" class="btn danger" id="delTxBtn" style="margin-right:auto">Delete</button>` : ''}<button type="button" class="btn" onclick="closeModal()">Cancel</button><button class="btn primary">${tx ? 'Update transaction' : 'Save transaction'}</button></div></form>`);

  if (tx && !tx.linkedId) {
    document.getElementById('delTxBtn').onclick = () => {
      if (!confirm('Delete this transaction from the Treasury ledger?')) return;
      db.money = db.money.filter(x => x.id !== tx.id);
      save();
      closeModal();
      toast('Transaction deleted');
    };
  }

  document.getElementById('moneyForm').onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const amount = round2(f.get('amount'));
    const type = normalizeTxType(f.get('type'));
    if (amount <= 0) { alert('Amount must be greater than zero.'); return }

    const prevEffect = tx ? (tx.type === 'Deposit' ? tx.amount : -tx.amount) : 0;
    const newEffect = type === 'Deposit' ? amount : -amount;
    const projected = treasuryTotals().balance - prevEffect + newEffect;
    if (type === 'Withdrawal' && projected < 0) {
      if (!confirm(`Warning: This withdrawal of ${money(amount)} will result in a negative Treasury balance of ${money(projected)}. Proceed anyway?`)) {
        return;
      }
    }

    const payload = {
      id: tx ? tx.id : uid('TX'),
      date: f.get('date'),
      type,
      category: f.get('financialClass') === 'transfer' ? 'Internal transfer' : (tx?.category && !['Internal transfer', 'Manual deposit', 'Manual withdrawal'].includes(tx.category) ? tx.category : (type === 'Deposit' ? 'Manual deposit' : 'Manual withdrawal')),
      amount,
      description: f.get('description').trim(),
      memberId: f.get('memberId') || '',
      notes: f.get('notes').trim(),
      linkedId: tx?.linkedId || '',
      linkedKind: tx?.linkedKind || ''
    };

    if (tx) {
      Object.assign(tx, payload);
    } else {
      db.money.push(payload);
    }
    save();
    closeModal();
    toast(tx ? 'Transaction updated' : 'Treasury transaction saved');
  };
}

function renderMembers() {
  const q = (document.getElementById('memberSearch')?.value || '').toLowerCase();
  const r = document.getElementById('rankFilter')?.value || '';
  const s = document.getElementById('statusFilter')?.value || '';
  const a = db.members.filter(m => (m.name + ' ' + m.id + ' ' + (m.code || '') + ' ' + m.rank).toLowerCase().includes(q) && (!r || m.rank === r) && (!s || m.status === s));
  document.getElementById('memberTable').innerHTML = a.length ? `<div class="table-wrap"><table><thead><tr><th>Member</th><th>Rank</th><th>Status</th><th>Work</th><th>Ops</th><th>Vagos Contrib.</th><th>Total Paid</th><th></th></tr></thead><tbody>${a.map(m => {
    const w = db.work.filter(x => x.memberId === m.id);
    const o = db.operations.filter(x => x.participants.some(p => p.memberId === m.id));
    const vagosContrib = w.reduce((sum, x) => sum + round2(x.vagosShare || 0), 0);
    const paid = w.reduce((sum, x) => sum + round2(x.paid || 0), 0) + o.reduce((sum, x) => sum + round2(x.participants.find(p => p.memberId === m.id)?.payout || 0), 0);
    return `<tr><td><span class="member-name">${esc(m.name)}</span><div class="muted">${esc(m.id)}${m.code ? ' · ' + esc(m.code) : ''}</div></td><td><span class="pill">${esc(m.rank)}</span></td><td><span class="pill ${m.status === 'Inactive' ? 'red' : 'gray'}">${esc(m.status)}</span></td><td>${w.length}</td><td>${o.length}</td><td class="pos">${money(vagosContrib)}</td><td>${money(paid)}</td><td><button class="btn small" onclick="viewMember('${m.id}')">Open profile →</button></td></tr>`;
  }).join('')}</tbody></table></div>` : empty('No members found', 'Register a member to start building the roster.');
}

function renderWork() {
  const q = (document.getElementById('workSearch')?.value || '').toLowerCase();
  const t = document.getElementById('workTypeFilter')?.value || '';
  const ps = document.getElementById('workPayFilter')?.value || '';
  const ws = document.getElementById('workStatusFilter')?.value || '';
  const a = db.work.slice().reverse().filter(x => (nameOf(x.memberId) + ' ' + x.job + ' ' + x.type + ' ' + (x.notes || '')).toLowerCase().includes(q) && (!t || x.type === t) && (!ps || (x.payStatus || 'Unpaid') === ps) && (!ws || (x.workStatus || 'Completed') === ws));
  document.getElementById('workTable').innerHTML = a.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Member</th><th>Category & Details</th><th>Qty</th><th>Gross / Value</th><th>Clean / Net</th><th>Vagos Share</th><th>Paid</th><th>Status</th><th></th></tr></thead><tbody>${a.map(x => {
    const isGather = (x.type === 'Resource gathering');
    const isProd = (x.type === 'Production');
    const wc = Math.max(1, Number(x.workerCount || workWorkers(x).length || 1));
    const perW = round2((x.gross || 0) / wc);
    const itemLines = (isGather && Array.isArray(x.items) && x.items.length)
      ? x.items.map(it => `${it.qty}× ${esc(it.name)} @ ${money(it.rate)}`).join(' · ')
      : (isProd
        ? `Production · ${money(x.ratePerUnit || 0)}/${esc(x.unit || 'unit')} · ${wc} worker${wc > 1 ? 's' : ''} (${money(perW)} ea)`
        : (x.type === 'Sales assignment' ? 'Sales assignment · Dirty cash brought back' : esc(x.type)));
    return `<tr>
   <td>${dateFmt(x.date)}</td>
   <td>${member(x.memberId) ? `<button class="btn small ghost" onclick="viewMember('${x.memberId}')">${esc(nameOf(x.memberId))}</button>` : `<span class="muted">${esc(nameOf(x.memberId))}</span>`}${isProd && wc > 1 ? `<div class="muted">${wc} workers · ${money(perW)} ea</div>` : ''}</td>
   <td><b>${esc(x.job)}</b><div class="muted">${itemLines}</div></td>
   <td>${Number(x.quantity || 0).toLocaleString()} ${esc(x.unit || '')}</td>
   <td>${money(x.gross)}</td>
   <td>${(isGather || isProd) ? '<span class="muted">—</span>' : `${money(x.cleanFee)} <span class="muted">(${x.cleanPct}%)</span><div class="muted">Net: ${money(x.net)}</div>`}</td>
   <td>${isGather ? '<span class="muted">Buyback</span>' : (isProd ? `<span class="muted">${wc} split (${money(perW)}/ea)</span>` : `<span class="pos">${money(x.vagosShare)}</span> <span class="muted">(${x.vagosPct}%)</span>`)}</td>
   <td><b>${money(x.paid)}</b><div class="muted">${esc(x.source || '')}</div></td>
   <td><span class="pill ${x.workStatus === 'Pending' ? 'gold' : 'gray'}">${esc(x.workStatus || 'Completed')}</span><div class="muted">${esc(x.payStatus || 'Unpaid')}</div></td>
   <td><button class="btn small" onclick="editWorkById('${x.id}')">Edit</button></td>
  </tr>`;
  }).join('')}</tbody></table></div>` : empty('No work entries yet', 'Use Record work to log a member assignment.');
}
function editWorkById(id) { const w = db.work.find(x => x.id === id); if (w) workForm('', w) }

function renderOperations() {
  const a = db.operations.slice().reverse();
  document.getElementById('operationTable').innerHTML = a.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Operation</th><th>Outcome</th><th>Gross</th><th>Clean / Net</th><th>Vagos Share</th><th>Participants & Payouts</th><th></th></tr></thead><tbody>${a.map(o => {
    const totalPayouts = o.participants.reduce((s, p) => s + round2(p.payout || 0), 0);
    const pList = o.participants.map(p => `${esc(nameOf(p.memberId))}${p.role ? ' (' + esc(p.role) + ')' : ''}: <b>${money(p.payout)}</b>${p.paidFromTreasury ? '' : ' <span class="muted">(unpaid)</span>'}`).join('<br>');
    return `<tr>
   <td>${dateFmt(o.date)}</td>
   <td><span class="member-name">${esc(o.name)}</span><div class="muted">${esc(o.type)}</div></td>
   <td><span class="pill ${o.outcome === 'Failed' ? 'red' : o.outcome === 'Success' ? '' : 'gray'}">${esc(o.outcome)}</span></td>
   <td>${money(o.gross)}</td>
   <td>${money(o.cleanFee)} <span class="muted">(${o.cleanPct}%)</span><div class="muted">Net: ${money(o.net)}</div></td>
   <td class="pos">${money(o.vagosShare)} <span class="muted">(${o.vagosPct}%)</span></td>
   <td>${pList}<div class="muted" style="margin-top:4px">Total payouts: ${money(totalPayouts)}${o.expenses > 0 ? ' · Exp: ' + money(o.expenses) : ''}</div></td>
   <td><button class="btn small" onclick="editOpById('${o.id}')">Edit</button></td>
  </tr>`;
  }).join('')}</tbody></table></div>` : empty('No operations logged', 'Log a heist, robbery, or group operation.');
}
function editOpById(id) { const o = db.operations.find(x => x.id === id); if (o) operationForm('', o) }

function treasuryTotals() {
  const opening = round2(db.settings.openingBalance || 0);
  const deposits = round2(db.money.filter(x => x.type === 'Deposit').reduce((s, x) => s + round2(x.amount || 0), 0));
  const withdrawals = round2(db.money.filter(x => x.type === 'Withdrawal').reduce((s, x) => s + round2(x.amount || 0), 0));
  const balance = round2(opening + deposits - withdrawals);
  return { opening, deposits, withdrawals, balance };
}

function computeTreasuryPerformance(transactions, period, now = new Date()) {
  const dateKey = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'week') start.setDate(start.getDate() - (start.getDay()+6)%7);
  if (period === 'month') start.setDate(1);
  let income = 0, expenses = 0, count = 0;
  for (const tx of transactions) {
    if (String(tx.category || '').trim().toLowerCase() === 'internal transfer') continue;
    if (period !== 'all' && (!tx.date || tx.date < dateKey(start) || tx.date > dateKey(now))) continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (tx.type === 'Deposit') income += amount;
    else if (tx.type === 'Withdrawal') expenses += amount;
    else continue;
    count++;
  }
  income = roundMoney(income); expenses = roundMoney(expenses);
  return {income, expenses, net: income-expenses, count};
}
function renderTreasuryPerformance() {
  const el = id => document.getElementById(id);
  const r = computeTreasuryPerformance(db.money, el('performancePeriod').value);
  el('performanceIncome').textContent = money(r.income);
  el('performanceExpenses').textContent = money(r.expenses);
  el('performanceNet').textContent = (r.net > 0 ? '+' : '') + money(r.net);
  const cls = r.net > 0 ? 'perf-good' : r.net < 0 ? 'perf-bad' : '';
  el('performanceNet').className = cls;
  el('performanceStatus').className = cls;
  el('performanceStatus').textContent = !r.count ? 'No financial activity in this period' : r.net > 0 ? '▲ Vagos is making money' : r.net < 0 ? '▼ Vagos is losing money' : '— Vagos is breaking even';
  const max = Math.max(r.income,r.expenses,1);
  el('performanceIncomeBar').style.width = `${100*r.income/max}%`;
  el('performanceExpenseBar').style.width = `${100*r.expenses/max}%`;
}

function renderMoney() {
  renderTreasuryPerformance();
  const t = treasuryTotals();
  const actualMemberPayouts = round2(
    db.work.reduce((s, x) => s + round2(x.paid || 0), 0) +
    db.operations.reduce((s, o) => s + o.participants.reduce((z, p) => z + round2(p.payout || 0), 0), 0)
  );

  const balEl = document.getElementById('treasuryBalance');
  balEl.textContent = money(t.balance);
  balEl.classList.toggle('neg', t.balance < 0);
  document.getElementById('treasuryFormula').textContent = `Opening Balance (${money(t.opening)}) + Total Deposits (${money(t.deposits)}) − Total Withdrawals (${money(t.withdrawals)})`;
  document.getElementById('treasuryOpening').textContent = money(t.opening);
  document.getElementById('treasuryIncome').textContent = money(t.deposits);
  document.getElementById('treasuryExpense').textContent = money(t.withdrawals);
  document.getElementById('treasuryPayouts').textContent = money(actualMemberPayouts);

  const chrono = db.money.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  let running = t.opening;
  const withRunning = chrono.map(tx => {
    running = round2(running + (tx.type === 'Deposit' ? tx.amount : -tx.amount));
    return { ...tx, runningBalance: running };
  }).reverse();

  const q = (document.getElementById('moneySearch')?.value || '').toLowerCase();
  const tf = document.getElementById('moneyTypeFilter')?.value || '';
  const filtered = withRunning.filter(x => (x.description + ' ' + x.category + ' ' + nameOf(x.memberId) + ' ' + (x.notes || '')).toLowerCase().includes(q) && (!tf || x.type === tf));

  document.getElementById('moneyTable').innerHTML = filtered.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Description / Reason</th><th>Member</th><th>Notes</th><th>Amount</th><th>Running Bal.</th><th></th></tr></thead><tbody>${filtered.map(x => `<tr>
  <td>${dateFmt(x.date)}</td>
  <td><span class="pill ${x.type === 'Withdrawal' ? 'red' : ''}">${esc(x.type)}</span></td>
  <td><b>${esc(x.description || x.category)}</b><div class="muted">${esc(x.category)}</div></td>
  <td>${x.memberId ? esc(nameOf(x.memberId)) : '—'}</td>
  <td class="muted">${esc(x.notes || '—')}</td>
  <td class="${x.type === 'Withdrawal' ? 'neg' : 'pos'}"><b>${x.type === 'Withdrawal' ? '−' : '+'}${money(x.amount)}</b></td>
  <td class="${x.runningBalance < 0 ? 'neg' : ''}">${money(x.runningBalance)}</td>
  <td>${x.linkedId ? '<span class="pill gray" title="Synced from Work or Operation">Auto</span>' : `<button class="btn small" onclick="editMoneyById('${x.id}')">Edit</button>`}</td>
 </tr>`).join('')}</tbody></table></div>` : empty('No treasury transactions', 'Deposits from Vagos shares, payouts, and manual entries will appear here.');
}
function editMoneyById(id) { const tx = db.money.find(x => x.id === id); if (tx) moneyForm(tx) }

function getReportDateFilter() {
  const period = document.getElementById('reportPeriod')?.value || 'all';
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  if (period === 'current_month') {
    const start = new Date(y, m, 1).toISOString().slice(0, 10);
    const end = new Date(y, m + 1, 0).toISOString().slice(0, 10);
    return d => d >= start && d <= end;
  }
  if (period === 'prev_month') {
    const start = new Date(y, m - 1, 1).toISOString().slice(0, 10);
    const end = new Date(y, m, 0).toISOString().slice(0, 10);
    return d => d >= start && d <= end;
  }
  if (period === 'custom') {
    const start = document.getElementById('reportStart')?.value || '';
    const end = document.getElementById('reportEnd')?.value || '';
    return d => (!start || d >= start) && (!end || d <= end);
  }
  return () => true;
}

function computeReportData() {
  const inRange = getReportDateFilter();
  const fWork = db.work.filter(x => inRange(x.date || ''));
  const fOps = db.operations.filter(x => inRange(x.date || ''));
  const fMoney = db.money.filter(x => inRange(x.date || ''));

  const totalGross = round2(fWork.reduce((s, x) => s + round2(x.gross || 0), 0) + fOps.reduce((s, o) => s + round2(o.gross || 0), 0));
  const totalClean = round2(fWork.reduce((s, x) => s + round2(x.cleanFee || 0), 0) + fOps.reduce((s, o) => s + round2(o.cleanFee || 0), 0));
  const totalNet = round2(fWork.reduce((s, x) => s + round2(x.net || 0), 0) + fOps.reduce((s, o) => s + round2(o.net || 0), 0));
  const totalVagosContrib = round2(fWork.reduce((s, x) => s + round2(x.vagosShare || 0), 0) + fOps.reduce((s, o) => s + round2(o.vagosShare || 0), 0));
  const totalMemberPayouts = round2(
    fWork.reduce((s, x) => s + round2(x.paid || 0), 0) +
    fOps.reduce((s, o) => s + o.participants.reduce((z, p) => z + round2(p.payout || 0), 0), 0)
  );
  const totalDeposits = round2(fMoney.filter(x => x.type === 'Deposit').reduce((s, x) => s + round2(x.amount || 0), 0));
  const totalWithdrawals = round2(fMoney.filter(x => x.type === 'Withdrawal').reduce((s, x) => s + round2(x.amount || 0), 0));
  const currentBalance = treasuryTotals().balance;

  const memberIds = new Set(db.members.map(m => m.id));
  fWork.forEach(w => { if (w.memberId) memberIds.add(w.memberId) });
  fOps.forEach(o => o.participants.forEach(p => { if (p.memberId) memberIds.add(p.memberId) }));

  const rows = [...memberIds].map(id => {
    const m = member(id) || { id, name: 'Deleted member', rank: '—', status: 'Deleted' };
    const w = fWork.filter(x => x.memberId === id);
    const o = fOps.filter(x => x.participants.some(p => p.memberId === id));
    const qty = w.reduce((s, x) => s + Number(x.quantity || 0), 0);
    const gross = round2(w.reduce((s, x) => s + round2(x.gross || 0), 0));
    const clean = round2(w.reduce((s, x) => s + round2(x.cleanFee || 0), 0));
    const vagos = round2(w.reduce((s, x) => s + round2(x.vagosShare || 0), 0));
    const workPaid = round2(w.reduce((s, x) => s + round2(x.paid || 0), 0));
    const opPaid = round2(o.reduce((s, x) => s + round2(x.participants.find(p => p.memberId === id)?.payout || 0), 0));
    const totalPaid = round2(workPaid + opPaid);
    return { m, wCount: w.length, qty, oCount: o.length, gross, clean, vagos, totalPaid, score: w.length + o.length };
  }).sort((a, b) => b.score - a.score || b.vagos - a.vagos);

  return {
    fWork, fOps, fMoney,
    totalGross, totalClean, totalNet, totalVagosContrib, totalMemberPayouts, totalDeposits, totalWithdrawals, currentBalance,
    rows
  };
}

function renderReports() {
  const period = document.getElementById('reportPeriod')?.value || 'all';
  document.getElementById('reportStart').style.display = period === 'custom' ? 'inline-block' : 'none';
  document.getElementById('reportEnd').style.display = period === 'custom' ? 'inline-block' : 'none';

  const r = computeReportData();
  document.getElementById('reportFinancialStats').innerHTML = `
  <div class="stat"><div class="label">Total gross earnings</div><div class="value">${money(r.totalGross)}</div><div class="hint">Work + operations gross</div></div>
  <div class="stat"><div class="label">Total cleaning fees</div><div class="value">${money(r.totalClean)}</div><div class="hint">Deducted before net</div></div>
  <div class="stat"><div class="label">Net after cleaning</div><div class="value">${money(r.totalNet)}</div><div class="hint">Clean organizational proceeds</div></div>
  <div class="stat"><div class="label">Total Vagos share</div><div class="value pos">${money(r.totalVagosContrib)}</div><div class="hint">Attributed org cut</div></div>
  <div class="stat"><div class="label">Actual member payouts</div><div class="value">${money(r.totalMemberPayouts)}</div><div class="hint">Paid to members</div></div>
  <div class="stat"><div class="label">Treasury deposits</div><div class="value pos">${money(r.totalDeposits)}</div><div class="hint">Period inflows</div></div>
  <div class="stat"><div class="label">Treasury withdrawals</div><div class="value neg">${money(r.totalWithdrawals)}</div><div class="hint">Period outflows</div></div>
  <div class="stat"><div class="label">Current Treasury balance</div><div class="value ${r.currentBalance < 0 ? 'neg' : ''}">${money(r.currentBalance)}</div><div class="hint">Live account balance</div></div>
 `;

  document.getElementById('reportTable').innerHTML = r.rows.length ? `<div class="table-wrap"><table><thead><tr><th>Member</th><th>Rank</th><th>Work</th><th>Units</th><th>Ops</th><th>Gross / Value</th><th>Clean Fees</th><th>Vagos Contrib.</th><th>Actual Paid</th><th>Activity</th></tr></thead><tbody>${r.rows.map(x => `<tr>
  <td class="member-name">${esc(x.m.name)}</td>
  <td>${esc(x.m.rank)}</td>
  <td>${x.wCount}</td>
  <td>${x.qty.toLocaleString()}</td>
  <td>${x.oCount}</td>
  <td>${money(x.gross)}</td>
  <td>${money(x.clean)}</td>
  <td class="pos">${money(x.vagos)}</td>
  <td><b>${money(x.totalPaid)}</b></td>
  <td>${x.score}</td>
 </tr>`).join('')}</tbody></table></div>` : empty('No performance data in selected period');

  function topList(title, arr, valFn, fmtFn) {
    const items = arr.slice().sort((a, b) => valFn(b) - valFn(a)).filter(x => valFn(x) > 0).slice(0, 5);
    return `<div class="leader-card"><h4>${esc(title)}</h4>${items.length ? items.map((x, i) => `<div class="leader-row"><span><b>${i + 1}.</b> ${esc(x.m.name)}</span><b>${fmtFn(valFn(x))}</b></div>`).join('') : '<div class="muted" style="font-size:12px">No records in period</div>'}</div>`;
  }

  document.getElementById('reportLeaderboards').innerHTML = [
    topList('Most Active Members', r.rows, x => x.score, v => v + ' logs'),
    topList('Most Work Completed', r.rows, x => x.wCount, v => v + ' jobs'),
    topList('Most Resources Gathered', r.rows, x => x.qty, v => v.toLocaleString() + ' units'),
    topList('Most Operations Attended', r.rows, x => x.oCount, v => v + ' ops'),
    topList('Highest Gross Attributed', r.rows, x => x.gross, v => money(v)),
    topList('Highest Vagos Contributions', r.rows, x => x.vagos, v => money(v)),
    topList('Highest Compensation Received', r.rows, x => x.totalPaid, v => money(v))
  ].join('');

  document.getElementById('rankReport').innerHTML = ranks.map(rk => {
    const n = db.members.filter(m => m.rank === rk).length;
    return `<div style="display:grid;grid-template-columns:110px 1fr 25px;gap:10px;align-items:center;margin:11px 0"><span>${rk}</span><div style="height:8px;background:#2a332d;border-radius:9px;overflow:hidden"><div style="height:100%;width:${db.members.length ? n / db.members.length * 100 : 0}%;background:var(--green)"></div></div><b>${n}</b></div>`;
  }).join('');
}

function renderDashboard() {
  const t = treasuryTotals();
  const paid = round2(
    db.work.reduce((s, x) => s + round2(x.paid || 0), 0) +
    db.operations.reduce((s, o) => s + o.participants.reduce((z, p) => z + round2(p.payout || 0), 0), 0)
  );
  const balEl = document.getElementById('statTreasury');
  balEl.textContent = money(t.balance);
  balEl.classList.toggle('neg', t.balance < 0);
  document.getElementById('statMembers').textContent = db.members.length;
  document.getElementById('statPaid').textContent = money(paid);
  document.getElementById('statOpsWork').textContent = `${db.operations.length} / ${db.work.length}`;

  const items = [
    ...db.work.map(x => ({
      date: x.date,
      label: `${nameOf(x.memberId)} · ${x.job}`,
      detail: x.type === 'Resource gathering'
        ? `Resource Gathering · Total ${money(x.gross)} · Paid ${money(x.paid)}`
        : `${x.type} · Gross ${money(x.gross)} · Vagos ${money(x.vagosShare)} · Paid ${money(x.paid)}`
    })),
    ...db.operations.map(x => ({ date: x.date, label: x.name, detail: `${x.type} (${x.outcome}) · Gross ${money(x.gross)} · ${x.participants.length} participants` })),
    ...db.money.filter(x => !x.linkedId).map(x => ({ date: x.date, label: x.description || x.category, detail: `Treasury ${x.type} · ${money(x.amount)}` }))
  ].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 7);

  document.getElementById('recentActivity').innerHTML = items.length ? `<div class="table-wrap"><table><tbody>${items.map(x => `<tr><td>${dateFmt(x.date)}</td><td><b>${esc(x.label)}</b><div class="muted">${esc(x.detail)}</div></td></tr>`).join('')}</tbody></table></div>` : empty('Nothing recorded yet', 'Your latest work, operation, and treasury logs will appear here.');

  const top = db.members.map(m => ({
    m,
    n: db.work.filter(x => x.memberId === m.id).length + db.operations.filter(o => o.participants.some(p => p.memberId === m.id)).length
  })).sort((a, b) => b.n - a.n).slice(0, 6);

  document.getElementById('topMembers').innerHTML = top.length ? top.map((x, i) => `<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #2b342d"><b style="color:var(--green);width:18px">${i + 1}</b><div style="flex:1"><b>${esc(x.m.name)}</b><div class="muted">${esc(x.m.rank)}</div></div><span class="pill gray">${x.n} logs</span></div>`).join('') : empty('No member activity yet');
}

// ================= SUPABASE CLOUD CONNECTION =================
const SUPABASE_URL = 'https://zzvzmduetjwjmrtuxxkt.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UbL6dhNdheynOHM6iEuzKw_G6LztkTZ';
const cloud = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
let cloudRole = null;
let cloudMemberId = null;
let cloudUser = null;
let cloudLoading = false;
let cloudSaveQueue = Promise.resolve();
const cloudIds = { members: new Map(), work: new Map(), operations: new Map(), money: new Map() };
let knownRankKeys = new Set();

function setCloudStatus(message, isError = false) {
  const el = document.getElementById('saveStatus');
  if (el) { el.textContent = message; el.style.color = isError ? '#ff8b7b' : ''; }
}
function showAuthGate(show) {
  const gate = document.getElementById('authGate'); if (gate) gate.remove();
  const shell = document.querySelector('.shell'); if (shell) shell.style.display = '';
}

function appError(message) {
  const el = document.getElementById('authError');
  if (el) { el.textContent = message; el.style.display = 'block'; }
}
function memberDbId(appId) { return cloudIds.members.get(appId) || null; }
function appMemberId(dbId, byDbId) { return byDbId.get(dbId) || dbId; }
function rankKey(memberId, rank, date) { return `${memberId}|${rank}|${date}`; }

async function loadCloudLedger() {
  if (!cloudUser || cloudLoading) return;
  cloudLoading = true;
  setCloudStatus('Connecting to Supabase…');
  try {
    // Shared-link mode: no Supabase Auth login. The public RLS policy controls access.
    cloudRole = 'jefe';
    cloudMemberId = null;

    const queries = await Promise.all([
      cloud.from('members').select('*'),
      cloud.from('rank_history').select('*'),
      cloud.from('work_assignments').select('*'),
      cloud.from('work_assignment_members').select('*'),
      cloud.from('work_assignment_items').select('*'),
      cloud.from('operations').select('*'),
      cloud.from('operation_participants').select('*'),
      cloud.from('treasury_transactions').select('*'),
      cloud.from('organization_settings').select('*').limit(1),
      cloud.from('resource_rates').select('*'),
      cloud.from('production_rates').select('*'),
      cloud.from('sales_products').select('*'),
      cloud.from('treasury_accounts').select('*')
    ]);
    const names = ['members', 'rank history', 'work assignments', 'work assignment members', 'work assignment items', 'operations', 'operation participants', 'treasury transactions', 'organization settings', 'resource rates', 'production rates', 'sales products', 'treasury accounts'];
    queries.forEach((r, i) => { if (r.error) throw new Error(`Could not load ${names[i]}: ${r.error.message}`) });
    const [members, ranks, works, workMembers, workItems, ops, opParts, txs, orgSettings, resourceRates, productionRates, salesProducts, treasuries] = queries.map(r => r.data || []);

    const memberByUuid = new Map();
    cloudIds.members.clear();
    members.forEach(m => { const appId = m.legacy_id || m.id; cloudIds.members.set(appId, m.id); memberByUuid.set(m.id, appId) });
    knownRankKeys = new Set();
    const ranksByMember = new Map();
    ranks.forEach(r => {
      const appId = appMemberId(r.member_id, memberByUuid);
      const date = r.effective_date;
      const key = rankKey(appId, r.rank_name, date); knownRankKeys.add(key);
      if (!ranksByMember.has(appId)) ranksByMember.set(appId, []);
      ranksByMember.get(appId).push({ rank: r.rank_name, date });
    });
    const appMembers = members.map(m => ({
      id: m.legacy_id || m.id, name: m.full_name, code: m.callsign || '', rank: m.org_rank || 'Associate',
      status: m.status === 'archived' ? 'Inactive' : 'Active', joined: m.joined_date, contact: m.contact || '', notes: m.notes || '',
      created: m.created_at, rankHistory: ranksByMember.get(m.legacy_id || m.id) || [{ rank: m.org_rank || 'Associate', date: m.joined_date }]
    }));

    const workMembersByWork = new Map();
    workMembers.forEach(x => { if (!workMembersByWork.has(x.work_assignment_id)) workMembersByWork.set(x.work_assignment_id, []); workMembersByWork.get(x.work_assignment_id).push(x) });
    const workItemsByWork = new Map();
    workItems.forEach(x => { if (!workItemsByWork.has(x.work_assignment_id)) workItemsByWork.set(x.work_assignment_id, []); workItemsByWork.get(x.work_assignment_id).push(x) });
    cloudIds.work.clear();
    const appWork = works.map(w => {
      const appId = w.legacy_id || w.id; cloudIds.work.set(appId, w.id);
      const linked = workMembersByWork.get(w.id) || [];
      const workerIds = linked.map(x => appMemberId(x.member_id, memberByUuid));
      const primary = appMemberId(w.primary_member_id, memberByUuid);
      const items = (workItemsByWork.get(w.id) || []).map(x => ({ name: x.item_name, qty: Number(x.quantity), rate: Number(x.rate_per_unit), subtotal: Number(x.subtotal) }));
      return { id: appId, memberId: primary, workerIds: workerIds.length ? workerIds : (primary ? [primary] : []), workerCount: Number(w.worker_count || 1), date: w.work_date, type: w.category, job: w.title, items, quantity: Number(w.quantity || 0), unit: w.unit || '', ratePerUnit: Number(w.rate_per_unit || 0), gross: Number(w.gross_amount || 0), cleanPct: Number(w.cleaning_fee_pct || 0), cleanFee: Number(w.cleaning_fee_amount || 0), net: Number(w.net_amount || 0), vagosPct: Number(w.vagos_share_pct || 0), vagosShare: Number(w.vagos_share_amount || 0), remaining: Number(w.remaining_amount || 0), paid: Number(w.paid_amount || 0), payStatus: w.payment_status || 'Unpaid', workStatus: w.work_status || 'Completed', source: w.payment_source || 'Vagos Treasury', notes: w.notes || '' };
    });

    const partsByOp = new Map();
    opParts.forEach(x => { if (!partsByOp.has(x.operation_id)) partsByOp.set(x.operation_id, []); partsByOp.get(x.operation_id).push(x) });
    cloudIds.operations.clear();
    const appOps = ops.map(o => {
      const appId = o.legacy_id || o.id; cloudIds.operations.set(appId, o.id);
      return { id: appId, name: o.name, type: o.operation_type, date: o.operation_date, outcome: o.outcome, gross: Number(o.gross_earnings || 0), cleanPct: Number(o.cleaning_fee_pct || 0), cleanFee: Number(o.cleaning_fee_amount || 0), net: Number(o.net_earnings || 0), vagosPct: Number(o.vagos_share_pct || 0), vagosShare: Number(o.vagos_share_amount || 0), remaining: Number(o.remaining_amount || 0), expenses: Number(o.expenses || 0), expensesPaidFromTreasury: Boolean(o.expenses_paid_from_treasury), participants: (partsByOp.get(o.id) || []).map(p => ({ memberId: appMemberId(p.member_id, memberByUuid), role: p.role_label || '', payout: Number(p.payout_amount || 0), paidFromTreasury: Boolean(p.paid_from_treasury) })), notes: o.notes || '' };
    });

    cloudIds.money.clear();
    const appMoney = txs.map(t => {
      const appId = t.legacy_id || t.id; cloudIds.money.set(appId, t.id);
      return { id: appId, date: t.tx_date, type: t.tx_type, category: t.category, amount: Number(t.amount), description: t.description || '', memberId: t.member_id ? appMemberId(t.member_id, memberByUuid) : '', notes: t.notes || '', linkedId: t.source_kind === 'manual' ? '' : (t.source_ref_id || ''), linkedKind: t.source_kind === 'manual' ? '' : (t.source_kind || '') };
    });
    const mainTreasury = treasuries.find(t => t.name === 'Main Vagos Treasury') || treasuries[0];
    const org = orgSettings[0] || {};
    const fresh = { version: 3, settings: { openingBalance: Number(mainTreasury?.opening_balance || 0), resourceRates: resourceRates.map(x => ({ name: x.resource_name, rate: Number(x.rate_per_unit) })), productionRates: productionRates.map(x => ({ name: x.product_name, rate: Number(x.rate_per_unit), unit: x.unit_label })), salesProducts: salesProducts.map(x => ({ name: x.product_name, unit: x.unit_label })), orgName: org.org_name || 'Los Santos Vagos' }, members: appMembers, work: appWork, operations: appOps, money: appMoney };
    db = migrateDB(fresh);
    localStorage.setItem(KEY, JSON.stringify(db));
    applyCloudPermissions();
    showAuthGate(false);
    document.getElementById('userBadge').textContent = `${cloudUser.email || 'Signed in'} · ${cloudRole}`;
    renderAll();
    setCloudStatus('Connected · synced with Supabase');
  } catch (err) {
    setCloudStatus('Supabase connection error', true);
    showAuthGate(true);
    appError(err.message || String(err));
  } finally { cloudLoading = false; }
}

function applyCloudPermissions() {
  const readOnly = cloudRole === 'member';
  document.body.classList.toggle('read-only', readOnly);
  document.body.classList.toggle('leadership-role', cloudRole === 'leadership');
  ['addMember', 'addMemberTop', 'dashAddMember'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = cloudRole === 'jefe' ? '' : 'none'; });
  if (readOnly) toast('Read-only member access');
}

async function syncCloudLedger() {
  if (!cloudUser || !cloudRole) return;
  if (!['jefe', 'leadership'].includes(cloudRole)) throw new Error('Your account has read-only access.');
  const memberRows = cloudRole === 'jefe' ? db.members.map(m => {
    const existingDbId = cloudIds.members.get(m.id);
    const row = { legacy_id: m.id, full_name: m.name, callsign: m.code || '', org_rank: m.rank || 'Associate', status: m.status === 'Inactive' ? 'archived' : 'active', joined_date: m.joined || today(), contact: m.contact || '', notes: m.notes || '', created_at: m.created || undefined, updated_at: new Date().toISOString() };
    // Preserve UUIDs for existing records; omit id for new records so PostgreSQL
    // applies the column DEFAULT gen_random_uuid() instead of receiving null.
    if (existingDbId) row.id = existingDbId;
    return row;
  }) : [];
  if (memberRows.length) {
    const { data, error } = await cloud.from('members').upsert(memberRows, { onConflict: 'id' }).select('id,legacy_id');
    if (error) throw new Error('Members save failed: ' + error.message);
    (data || []).forEach(x => cloudIds.members.set(x.legacy_id || x.id, x.id));
  }
  const memberUuidByApp = new Map([...cloudIds.members.entries()].map(([k, v]) => [k, v]));
  const uuidForMember = id => memberUuidByApp.get(id) || null;
  // Append only rank changes; the schema intentionally keeps rank history as an audit trail.
  const newRanks = [];
  if (cloudRole === 'jefe') db.members.forEach(m => (m.rankHistory || []).forEach(r => {
    const key = rankKey(m.id, r.rank, r.date || m.joined || today());
    if (!knownRankKeys.has(key) && uuidForMember(m.id)) { newRanks.push({ member_id: uuidForMember(m.id), rank_name: r.rank, effective_date: r.date || m.joined || today() }); knownRankKeys.add(key); }
  }));
  if (newRanks.length) { const { error } = await cloud.from('rank_history').insert(newRanks); if (error) throw new Error('Rank history save failed: ' + error.message); }

  // Remove records deleted in the app. Member rows are archived, never hard-deleted.
  async function deleteMissing(table, idMap, currentIds) {
    const keep = new Set(currentIds);
    const gone = [...idMap.entries()].filter(([appId]) => !keep.has(appId));
    const dbIds = gone.map(([, dbId]) => dbId);
    if (dbIds.length) { const { error } = await cloud.from(table).delete().in('id', dbIds); if (error) throw new Error(`${table} delete failed: ${error.message}`); gone.forEach(([appId]) => idMap.delete(appId)); }
  }
  await deleteMissing('work_assignments', cloudIds.work, db.work.map(x => x.id));
  await deleteMissing('operations', cloudIds.operations, db.operations.map(x => x.id));
  await deleteMissing('treasury_transactions', cloudIds.money, db.money.map(x => x.id));

  const workRows = db.work.map(w => ({
    ...(cloudIds.work.has(w.id) ? { id: cloudIds.work.get(w.id) } : {}), legacy_id: w.id, primary_member_id: uuidForMember(w.memberId), work_date: w.date || today(), category: w.type || 'Other', title: w.job || '', quantity: Number(w.quantity || 0), unit: w.unit || '', rate_per_unit: Number(w.ratePerUnit || 0), worker_count: Math.max(1, Number(w.workerCount || workWorkers(w).length || 1)), gross_amount: Number(w.gross || 0), cleaning_fee_pct: Number(w.cleanPct || 0), cleaning_fee_amount: Number(w.cleanFee || 0), net_amount: Number(w.net || 0), vagos_share_pct: Number(w.vagosPct || 0), vagos_share_amount: Number(w.vagosShare || 0), remaining_amount: Number(w.remaining || 0), paid_amount: Number(w.paid || 0), work_status: w.workStatus || 'Completed', payment_status: w.payStatus || 'Unpaid', payment_source: w.source || 'Vagos Treasury', notes: w.notes || '', updated_at: new Date().toISOString()
  }));
  if (workRows.length) { const { data, error } = await cloud.from('work_assignments').upsert(workRows, { onConflict: 'id' }).select('id,legacy_id'); if (error) throw new Error('Work save failed: ' + error.message); (data || []).forEach(x => cloudIds.work.set(x.legacy_id || x.id, x.id)); }
  const workDbIds = [...cloudIds.work.values()];
  if (workDbIds.length) {
    const { error: delErr } = await cloud.from('work_assignment_members').delete().in('work_assignment_id', workDbIds); if (delErr) throw new Error('Work member links update failed: ' + delErr.message);
    const { error: itemDelErr } = await cloud.from('work_assignment_items').delete().in('work_assignment_id', workDbIds); if (itemDelErr) throw new Error('Work item update failed: ' + itemDelErr.message);
  }
  const workerRows = []; const itemRows = [];
  db.work.forEach(w => {
    const workId = cloudIds.work.get(w.id); if (!workId) return;
    const validWorkers = workWorkers(w)
  .map(mid => uuidForMember(mid))
  .filter(Boolean);

validWorkers.forEach((memberId, index) => {
  workerRows.push({
    work_assignment_id: workId,
    member_id: memberId,
    payout_amount: splitMoney(
      w.paid || 0,
      validWorkers.length,
      index
    )
  });
});
    (w.items || []).forEach(it => itemRows.push({ work_assignment_id: workId, item_name: it.name, quantity: Number(it.qty || 0), rate_per_unit: Number(it.rate || 0), subtotal: Number(it.subtotal || 0) }));
  });
  if (workerRows.length) { const { error } = await cloud.from('work_assignment_members').insert(workerRows); if (error) throw new Error('Work member links save failed: ' + error.message); }
  if (itemRows.length) { const { error } = await cloud.from('work_assignment_items').insert(itemRows); if (error) throw new Error('Work items save failed: ' + error.message); }

  const opRows = db.operations.map(o => ({
    ...(cloudIds.operations.has(o.id) ? { id: cloudIds.operations.get(o.id) } : {}), legacy_id: o.id, name: o.name, operation_type: o.type || 'Heist', operation_date: o.date || today(), outcome: o.outcome || 'Success', gross_earnings: Number(o.gross || 0), cleaning_fee_pct: Number(o.cleanPct || 0), cleaning_fee_amount: Number(o.cleanFee || 0), net_earnings: Number(o.net || 0), vagos_share_pct: Number(o.vagosPct || 0), vagos_share_amount: Number(o.vagosShare || 0), remaining_amount: Number(o.remaining || 0), expenses: Number(o.expenses || 0), expenses_paid_from_treasury: Boolean(o.expensesPaidFromTreasury), notes: o.notes || '', updated_at: new Date().toISOString()
  }));
  if (opRows.length) { const { data, error } = await cloud.from('operations').upsert(opRows, { onConflict: 'id' }).select('id,legacy_id'); if (error) throw new Error('Operations save failed: ' + error.message); (data || []).forEach(x => cloudIds.operations.set(x.legacy_id || x.id, x.id)); }
  const opDbIds = [...cloudIds.operations.values()];
  if (opDbIds.length) { const { error } = await cloud.from('operation_participants').delete().in('operation_id', opDbIds); if (error) throw new Error('Operation participants update failed: ' + error.message); }
  const participantRows = [];
  db.operations.forEach(o => (o.participants || []).forEach(p => { const operationId = cloudIds.operations.get(o.id), memberId = uuidForMember(p.memberId); if (operationId && memberId) participantRows.push({ operation_id: operationId, member_id: memberId, role_label: p.role || '', payout_amount: Number(p.payout || 0), paid_from_treasury: p.paidFromTreasury !== false }); }));
  if (participantRows.length) { const { error } = await cloud.from('operation_participants').insert(participantRows); if (error) throw new Error('Operation participants save failed: ' + error.message); }


  const treasuryResult = await cloud
    .from('treasury_accounts')
    .select('id,name')
    .eq('name', 'Main Vagos Treasury')
    .maybeSingle();

  if (treasuryResult.error) {
    throw new Error('Treasury lookup failed: ' + treasuryResult.error.message);
  }

  if (!treasuryResult.data) {
    throw new Error('Main Vagos Treasury account was not found. Create it in Supabase first.');
  }

  const { error: balanceError } = await cloud
    .from('treasury_accounts')
    .update({ opening_balance: Number(db.settings.openingBalance || 0) })
    .eq('id', treasuryResult.data.id);

  if (balanceError) {
    throw new Error('Treasury balance save failed: ' + balanceError.message);
  }

  const txRows = db.money.map(t => ({
    ...(cloudIds.money.has(t.id) ? { id: cloudIds.money.get(t.id) } : {}),
    legacy_id: t.id,
    treasury_account_id: treasuryResult.data.id,
    tx_date: t.date || today(),
    tx_type: normalizeTxType(t.type),
    category: t.category || 'General',
    amount: Number(t.amount || 0),
    description: t.description || '',
    member_id: t.memberId ? uuidForMember(t.memberId) : null,
    notes: t.notes || '',
    source_kind: t.linkedKind || 'manual',
    source_ref_id: t.linkedId || t.id
  }));

  if (txRows.length) {
    const safeTxRows = txRows.map(row => ({
      ...row,
      id: row.id || crypto.randomUUID()
    }));

    const { data, error } = await cloud
      .from('treasury_transactions')
      .upsert(safeTxRows, { onConflict: 'id' })
      .select('id,legacy_id');

    if (error) {
      throw new Error('Treasury transactions save failed: ' + error.message);
    }

    (data || []).forEach(x => {
      cloudIds.money.set(x.legacy_id || x.id, x.id);
    });
  }

  const orgRes = await cloud
    .from('organization_settings')
    .select('id')
    .limit(1)
    .maybeSingle();

  if (orgRes.error) {
    throw new Error('Organization settings lookup failed: ' + orgRes.error.message);
  }

  if (orgRes.data) {
    const { error } = await cloud
      .from('organization_settings')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', orgRes.data.id);

    if (error) {
      throw new Error('Organization settings update failed: ' + error.message);
    }
  }



  if (orgRes.error) throw new Error('Organization settings lookup failed: ' + orgRes.error.message);
  if (orgRes.data) { const { error } = await cloud.from('organization_settings').update({ updated_at: new Date().toISOString() }).eq('id', orgRes.data.id); if (error) throw new Error('Organization settings update failed: ' + error.message); }
  if (db.settings.resourceRates?.length) { const rows = db.settings.resourceRates.map(x => ({ resource_name: x.name, rate_per_unit: Number(x.rate || 0) })); const { error } = await cloud.from('resource_rates').upsert(rows, { onConflict: 'resource_name' }); if (error) throw new Error('Resource rates save failed: ' + error.message); }
  if (db.settings.productionRates?.length) { const rows = db.settings.productionRates.map(x => ({ product_name: x.name, rate_per_unit: Number(x.rate || 0), unit_label: x.unit || 'units' })); const { error } = await cloud.from('production_rates').upsert(rows, { onConflict: 'product_name' }); if (error) throw new Error('Production rates save failed: ' + error.message); }
  if (db.settings.salesProducts?.length) { const rows = db.settings.salesProducts.map(x => ({ product_name: x.name, unit_label: x.unit || 'units' })); const { error } = await cloud.from('sales_products').upsert(rows, { onConflict: 'product_name' }); if (error) throw new Error('Sales products save failed: ' + error.message); }
}

function queueCloudSave() {
  cloudSaveQueue = cloudSaveQueue.then(async () => {
    setCloudStatus('Syncing to Supabase…');
    await syncCloudLedger();
    setCloudStatus('Saved to Supabase · ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }).catch(err => {
    console.error('Supabase sync failed:', err);
    setCloudStatus('Sync failed — ' + err.message, true);
    toast('Cloud save failed: ' + err.message);
  });
  return cloudSaveQueue;
}

async function initCloudApp() {
  cloudUser = { email: 'Shared-link access' };
  cloudRole = 'jefe';
  cloudMemberId = null;
  const badge = document.getElementById('userBadge'); if (badge) badge.textContent = 'Shared-link access';
  const logout = document.getElementById('logoutBtn'); if (logout) logout.style.display = 'none';
  showAuthGate(false);
  await loadCloudLedger();
}
// ================= END SUPABASE CLOUD CONNECTION =================

function renderAll() {
  renderDashboard();
  renderMembers();
  renderWork();
  renderOperations();
  renderMoney();
  renderReports();
}

['memberSearch', 'rankFilter', 'statusFilter'].forEach(id => document.getElementById(id).addEventListener('input', renderMembers));
['workSearch', 'workTypeFilter', 'workStatusFilter', 'workPayFilter'].forEach(id => document.getElementById(id).addEventListener('input', renderWork));
document.getElementById('performancePeriod').addEventListener('change', renderTreasuryPerformance);
['moneySearch', 'moneyTypeFilter'].forEach(id => document.getElementById(id).addEventListener('input', renderMoney));
['reportPeriod', 'reportStart', 'reportEnd'].forEach(id => document.getElementById(id).addEventListener('input', renderReports));

['addMember', 'addMemberTop', 'dashAddMember'].forEach(id => document.getElementById(id).onclick = () => memberForm());
['addWork', 'dashAddWork', 'quickLog'].forEach(id => document.getElementById(id).onclick = () => workForm());
['addOperation', 'dashAddOp'].forEach(id => document.getElementById(id).onclick = () => operationForm());
document.getElementById('addMoney').onclick = () => moneyForm();
document.getElementById('editOpeningBtn').onclick = openingBalanceForm;
document.getElementById('manageRatesBtn').onclick = manageRatesForm;

function backup() {
  const payload = { ...db, exportedAt: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'vagos-ledger-backup-' + today() + '.json';
  a.click();
  URL.revokeObjectURL(url);
  toast('Backup downloaded');
}
document.getElementById('backupBtn').onclick = backup;
document.getElementById('restoreBtn').onclick = () => document.getElementById('restoreFile').click();
document.getElementById('restoreFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const x = JSON.parse(await file.text());
    if (!x || typeof x !== 'object' || ![1, 2, 3].includes(x.version) || !Array.isArray(x.members) || !Array.isArray(x.work) || !Array.isArray(x.operations) || !Array.isArray(x.money)) {
      throw new Error('This file is not a valid Vagos Ledger backup.');
    }
    if (!confirm('Warning: Restoring this backup will replace all records currently saved in this browser. Do you want to continue?')) return;
    db = migrateDB(x);
    save();
    toast('Backup restored successfully');
  } catch (err) {
    alert('Could not restore backup: ' + err.message);
  } finally {
    e.target.value = '';
  }
};

document.getElementById('exportCsv').onclick = () => {
  const r = computeReportData();
  const lines = [
    ['Member', 'ID', 'Rank', 'Status', 'Work entries', 'Units logged', 'Operations', 'Gross earnings', 'Cleaning fees', 'Vagos contributions', 'Actual paid'],
    ...r.rows.map(x => [x.m.name, x.m.id, x.m.rank, x.m.status, x.wCount, x.qty, x.oCount, x.gross, x.clean, x.vagos, x.totalPaid])
  ];
  const csv = lines.map(row => row.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'vagos-member-performance-' + today() + '.csv';
  a.click();
  URL.revokeObjectURL(url);
};

initCloudApp();

// ================= NOTES MODULE (independent of ledger sync) =================
(() => {
  const $ = id => document.getElementById(id);
  const NOTES_KEY = 'vagos_private_notes_v1_' + SUPABASE_URL;
  const colors = {yellow:'#e2c64b', blue:'#82b7e8', green:'#83c997', red:'#e08a84', purple:'#bca4e5', gray:'#adb4bc'};
  let privateNotes = [], sharedNotes = [], editor = null, timer = null, pending = null, loading = false, mutating = false;
  const normalize = row => ({
    id: String(row.id), title: String(row.title || 'Untitled note'), content: String(row.content || ''),
    color: Object.hasOwn(colors,row.color) ? row.color : 'yellow', is_pinned: !!row.is_pinned,
    created_at: row.created_at || '', updated_at: row.updated_at || ''
  });
  function readPrivate() {
    const raw = localStorage.getItem(NOTES_KEY);
    const parsed = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('Private note storage is invalid.');
    return parsed.filter(n => n && typeof n.id === 'string').map(normalize);
  }
  function writePrivate(rows) {
    localStorage.setItem(NOTES_KEY, JSON.stringify(rows));
    privateNotes = rows;
  }
  function status(id,message,error=false,ok=false) {
    $(id).textContent = message;
    $(id).classList.toggle('notes-error',error);
    $(id).classList.toggle('notes-ok',ok);
  }
  function refreshPrivate() {
    try { privateNotes=readPrivate(); }
    catch(e) { status('notesCloudStatus','Private storage cannot be read: '+e.message,true); }
  }
  function dateLabel(value) {
    if (!value) return 'Not yet saved';
    const d=new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], {dateStyle:'medium',timeStyle:'short'});
  }
  function render() {
    const q=$('notesSearch').value.trim().toLowerCase(), filter=$('notesFilter').value;
    const all=[...privateNotes.map(n=>({...n,scope:'private'})), ...sharedNotes.map(n=>({...n,scope:'shared'}))];
    const matches=all.filter(n=>(filter==='all'||(filter==='pinned'?n.is_pinned:n.scope===filter)) && (n.title+' '+n.content).toLowerCase().includes(q))
      .sort((a,b)=>Number(b.is_pinned)-Number(a.is_pinned)||String(b.updated_at).localeCompare(String(a.updated_at)));
    $('notesGrid').innerHTML=matches.length?matches.map(n=>`
      <article class="note-card" style="--note:${colors[n.color]}">
        <div class="note-meta"><span class="note-scope">${n.scope==='private'?'Private · this browser':'Shared'}</span>${n.is_pinned?'<span class="pill gold">Pinned</span>':''}</div>
        <h4>${esc(n.title)}</h4><p class="note-body">${esc(n.content||'Empty note')}</p>
        <div class="note-meta">Edited ${esc(dateLabel(n.updated_at))}</div>
        <div class="note-actions">
          <button class="btn small" data-note-action="edit" data-scope="${n.scope}" data-id="${esc(n.id)}">Edit</button>
          <button class="btn small" data-note-action="pin" data-scope="${n.scope}" data-id="${esc(n.id)}">${n.is_pinned?'Unpin':'Pin'}</button>
          <button class="btn small danger" data-note-action="delete" data-scope="${n.scope}" data-id="${esc(n.id)}">Delete</button>
        </div>
      </article>`).join(''):empty('No matching notes',all.length?'Try a different search or filter.':'Create your first note with the New note button.');
  }
  async function refreshShared() {
    if (loading || pending || mutating) return;
    loading=true;
    $('notesRefresh').disabled=true;
    status('notesCloudStatus','Loading shared notes…');
    try {
      const rows=[];
      // Page through records independently of the ledger so the usual API row limit is not a note limit.
      for (let start=0;;start+=500) {
        const {data,error}=await cloud.from('notes').select('id,title,content,color,is_pinned,created_at,updated_at').order('id').range(start,start+499);
        if(error) throw error;
        rows.push(...(data||[]));
        if(!data||data.length<500) break;
      }
      sharedNotes=rows.map(normalize);
      status('notesCloudStatus',`Shared notes synced · ${sharedNotes.length} shared · ${privateNotes.length} private in this browser`,false,true);
      render();
    } catch(e) {
      status('notesCloudStatus','Shared notes could not load. '+(e.message||'Try refreshing.'),true);
    } finally {loading=false;$('notesRefresh').disabled=false;}
  }
  function updateColors() {
    $('notesColors').innerHTML=Object.entries(colors).map(([name,value])=>`<button type="button" class="note-color" data-color="${name}" style="--swatch:${value}" aria-label="${name}" title="${name}" aria-pressed="${editor?.color===name}"></button>`).join('');
  }
  function showEditor(note,scope='private') {
    editor={id:note?.id||crypto.randomUUID(),scope,color:note?.color||'yellow',saved:!!note,updated_at:note?.updated_at||'',revision:0,savedRevision:0};
    $('notesEditorHeading').textContent=note?'Edit note':'New note';
    $('notesTitle').value=note?.title||'';
    $('notesContent').value=note?.content||'';
    $('notesScope').value=scope;
    $('notesScope').disabled=!!note;
    $('notesPinned').checked=!!note?.is_pinned;
    $('notesEditorScope').textContent=note?'Edits save automatically after typing.':'Choose visibility, then save to create the note.';
    status('notesSaveStatus',note?'All changes saved':'Not saved yet');
    $('notesEditor').hidden=false;updateColors();
    $('notesEditor').scrollIntoView({behavior:'smooth',block:'start'});
    $('notesTitle').focus();
  }
  function snapshot() {
    return { id:editor.id,title:$('notesTitle').value.trim()||'Untitled note',content:$('notesContent').value,
      color:editor.color,is_pinned:$('notesPinned').checked };
  }
  async function upsertNote(scope,row,previous) {
    if(scope==='private') {
      const entries=readPrivate();
      const old=entries.find(n=>n.id===row.id);
      if(previous && (!old || old.updated_at!==previous)) throw new Error('This private note changed in another tab. Close and reopen it before editing.');
      const now=new Date().toISOString();
      const next=normalize({...row,created_at:old?.created_at||now,updated_at:now});
      writePrivate([next,...entries.filter(n=>n.id!==row.id)]);
      return next;
    }
    if(loading) throw new Error('Shared notes are refreshing. Try saving again in a moment.');
    const query=previous
      ? cloud.from('notes').update({title:row.title,content:row.content,color:row.color,is_pinned:row.is_pinned}).eq('id',row.id).eq('updated_at',previous)
      : cloud.from('notes').insert(row);
    const {data,error}=await query.select('id,title,content,color,is_pinned,created_at,updated_at').maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('This shared note changed or was deleted by someone else. Copy your text before closing and refreshing.');
    const next=normalize(data);
    sharedNotes=[next,...sharedNotes.filter(n=>n.id!==next.id)];
    return next;
  }
  async function saveEditor(force=false) {
    clearTimeout(timer);timer=null;
    if(!editor)return true;
    if(pending) {const ok=await pending;if(!ok)return false;return saveEditor(force);}
    if(editor.saved&&editor.revision===editor.savedRevision)return true;
    if(!editor.saved&&!force)return false;
    const current=editor, revision=editor.revision, row=snapshot();
    current.scope=$('notesScope').value;
    $('notesScope').disabled=true;
    $('notesSave').disabled=true;
    status('notesSaveStatus','Saving…');
    pending=(async()=>{
      try {
        const result=await upsertNote(current.scope,row,current.saved?current.updated_at:null);
        current.saved=true;current.updated_at=result.updated_at;current.savedRevision=revision;
        $('notesEditorHeading').textContent='Edit note';
        $('notesEditorScope').textContent='Edits save automatically after typing.';
        status('notesSaveStatus','Saved '+(current.scope==='private'?'in this browser':'to shared notes'),false,true);
        render();return true;
      }catch(e) {
        status('notesSaveStatus','Not saved: '+(e.message||'Please retry.'),true);
        return false;
      }finally {
        $('notesSave').disabled=false;
        $('notesScope').disabled=current.saved;
      }
    })();
    const ok=await pending;pending=null;
    if(ok&&editor===current&&current.revision!==revision) {clearTimeout(timer);timer=setTimeout(()=>saveEditor(),650);}
    return ok;
  }
  function changed() {
    if(!editor)return;
    editor.revision++;
    status('notesSaveStatus',editor.saved?'Unsaved changes…':'Not saved yet');
    clearTimeout(timer);
    if(editor.saved)timer=setTimeout(()=>saveEditor(),650);
  }
  async function finishEditor() {
    if(!editor)return true;
    clearTimeout(timer);timer=null;
    if(pending) await pending;
    if(!editor.saved) {
      if(editor.revision&&!confirm('Discard this unsaved new note?'))return false;
    }else if(editor.revision!==editor.savedRevision) {
      if(!await saveEditor()&&!confirm('The note could not be saved. Discard unsaved edits?'))return false;
    }
    clearTimeout(timer);timer=null;editor=null;$('notesEditor').hidden=true;return true;
  }
  async function cardAction(action,n,scope) {
    if(mutating||loading&&scope==='shared')return;
    if(!await finishEditor())return;
    // Re-read in-memory row after finishing edits.
    n=(scope==='private'?privateNotes:sharedNotes).find(x=>x.id===n.id);
    if(!n)return;
    if(action==='edit'){showEditor(n,scope);return;}
    if(action==='delete'&&!confirm(`Delete "${n.title}"? This cannot be undone.`))return;
    mutating=true;
    try {
      if(action==='pin') {
        const {id,title,content,color,is_pinned}=n;
        await upsertNote(scope,{id,title,content,color,is_pinned:!is_pinned},n.updated_at);
      }else if(action==='delete') {
        if(scope==='private') {
          const rows=readPrivate();const latest=rows.find(x=>x.id===n.id);
          if(!latest||latest.updated_at!==n.updated_at)throw new Error('Note changed. Refresh before deleting.');
          writePrivate(rows.filter(x=>x.id!==n.id));
        }else {
          const {data,error}=await cloud.from('notes').delete().eq('id',n.id).eq('updated_at',n.updated_at).select('id').maybeSingle();
          if(error)throw error;
          if(!data)throw new Error('Note changed or has already been deleted. Refresh the board.');
          sharedNotes=sharedNotes.filter(x=>x.id!==n.id);
        }
      }
      render();toast(action==='delete'?'Note deleted':n.is_pinned?'Note unpinned':'Note pinned');
    }catch(e){toast('Notes: '+(e.message||'Could not save.'));status('notesCloudStatus',e.message||'Could not save note.',true);}
    finally{mutating=false;}
  }
  $('notesNew').addEventListener('click',async()=>{if(await finishEditor())showEditor(null);});
  $('notesClose').addEventListener('click',finishEditor);
  $('notesSave').addEventListener('click',()=>saveEditor(true));
  ['notesTitle','notesContent'].forEach(id=>$(id).addEventListener('input',changed));
  ['notesPinned','notesScope'].forEach(id=>$(id).addEventListener('change',changed));
  $('notesColors').addEventListener('click',e=>{const b=e.target.closest('[data-color]');if(!editor||!b||!Object.hasOwn(colors,b.dataset.color))return;editor.color=b.dataset.color;updateColors();changed();});
  $('notesGrid').addEventListener('click',e=>{const b=e.target.closest('[data-note-action]');if(!b)return;const n=(b.dataset.scope==='private'?privateNotes:sharedNotes).find(x=>x.id===b.dataset.id);if(n)cardAction(b.dataset.noteAction,n,b.dataset.scope);});
  $('notesSearch').addEventListener('input',render);
  $('notesFilter').addEventListener('change',render);
  $('notesRefresh').addEventListener('click',()=>{refreshPrivate();render();refreshShared();});
  document.querySelector('[data-page="notes"]').addEventListener('click',()=>{refreshPrivate();render();refreshShared();});
  window.addEventListener('storage',e=>{if(e.key===NOTES_KEY){refreshPrivate();render();}});
  window.addEventListener('beforeunload',e=>{if(editor&&(pending||editor.revision!==editor.savedRevision||!editor.saved&&editor.revision)){e.preventDefault();e.returnValue='';}});
  refreshPrivate();render();
})();

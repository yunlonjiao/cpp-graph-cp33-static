const $ = (sel, root = document) => root.querySelector(sel);
const fmt = new Intl.NumberFormat('zh-CN');

const dom = {
  stats: $('#graphStats'),
  search: $('#graphSearch'),
  error: $('#graphError'),
  curatedList: $('#curatedList'),
  curatedEmpty: $('#curatedEmpty'),
  curatedPager: $('#curatedPager'),
  curatedCount: $('#curatedCount'),
  tagSearch: $('#tagSearch'),
  tagList: $('#tagList'),
  tagEmpty: $('#tagEmpty'),
  tagCount: $('#tagCount'),
  undoBar: $('#undoBar'),
  undoText: $('#undoText'),
  undoBtn: $('#undoBtn'),
  undoDismiss: $('#undoDismiss'),
  addIpForm: $('#addIpForm'),
  newIpCanonical: $('#newIpCanonical'),
  newIpAliases: $('#newIpAliases'),
  addIpMessage: $('#addIpMessage'),
};

const state = {
  nodes: [],
  readOnly: false,
  tags: [],
  tagTotal: 0,
  tagQuery: '',
  undoId: null,
  undoText: '',
  undoBusy: false,
  stats: null,
  query: '',
  ipPage: 1,
};

function normalize(s) {
  return String(s || '').normalize('NFKC').toLowerCase();
}

function showError(message) {
  dom.error.textContent = message;
  dom.error.classList.remove('hidden');
}

function hideError() {
  dom.error.classList.add('hidden');
  dom.error.textContent = '';
}

function setMessage(el, message, ok = false) {
  el.textContent = message;
  el.classList.remove('hidden');
  el.classList.toggle('ok', ok);
}

function sourceBadge(text, user = false) {
  const el = document.createElement('span');
  el.className = 'source-badge' + (user ? ' user' : '');
  el.textContent = text;
  return el;
}

function matchesQuery(item, normalized) {
  if (!normalized) return true;
  if (normalize(item.canonical).includes(normalized)) return true;
  if ((item.aliases || []).some(alias => normalize(alias).includes(normalized))) return true;
  if ((item.characters || []).some(c =>
    normalize(c.name).includes(normalized) ||
    (c.aliases || []).some(a => normalize(a).includes(normalized)))) return true;
  if ((item.cps || []).some(c =>
    normalize(c.name).includes(normalized) ||
    (c.aliases || []).some(a => normalize(a).includes(normalized)))) return true;
  return false;
}

function renderStats() {
  const s = state.stats || { nodes: 0, aliases: 0, totalUncurated: 0 };
  dom.stats.innerHTML = '';
  const add = (value, label) => {
    const el = document.createElement('div');
    el.className = 'graph-stat';
    const strong = document.createElement('strong');
    strong.textContent = fmt.format(value);
    const span = document.createElement('span');
    span.textContent = label;
    el.appendChild(strong);
    el.appendChild(span);
    dom.stats.appendChild(el);
  };
  add(s.nodes, '个已入图 IP');
  add(s.aliases, '个别名');
  add(s.characters || 0, '个角色');
  add(s.cps || 0, '个 CP');
  add(s.streets || 0, '个街道');
  add(s.tags || 0, '个标签关键词');
}

function showUndo(text, undoId) {
  state.undoId = undoId;
  state.undoText = text;
  dom.undoText.textContent = text;
  dom.undoBar.classList.remove('hidden');
  dom.undoBtn.disabled = false;
  dom.undoBtn.textContent = '撤销刚才的添加';
}

function hideUndo() {
  state.undoId = null;
  state.undoText = '';
  dom.undoBar.classList.add('hidden');
}

async function undoLastAdd() {
  if (!state.undoId || state.undoBusy) return;
  state.undoBusy = true;
  dom.undoBtn.disabled = true;
  dom.undoBtn.textContent = '正在撤销…';
  try {
    const res = await fetch('/api/graph/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: state.undoId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '撤销失败');
    hideUndo();
    await loadGraph();
  } catch (err) {
    dom.undoText.textContent = err.message || '撤销失败';
    dom.undoBtn.disabled = false;
    dom.undoBtn.textContent = '重试撤销';
  } finally {
    state.undoBusy = false;
  }
}

dom.undoBtn.addEventListener('click', undoLastAdd);
dom.undoDismiss.addEventListener('click', hideUndo);

function addForm(node, toggle) {
  const form = document.createElement('form');
  form.className = 'alias-form add-form hidden';
  const fields = [
    ['names', '名字 / 别名', '可留空，每行一个，例如：芙莉莲 / Frieren'],
    ['characters', '角色', '可留空，每行一个角色名'],
    ['cps', 'CP', '可留空，每行一个 CP 名'],
  ];
  const inputs = {};
  for (const [key, labelText, placeholder] of fields) {
    const field = document.createElement('label');
    field.className = 'alias-field';
    const label = document.createElement('span');
    label.textContent = labelText;
    const input = document.createElement('textarea');
    input.rows = 1;
    input.maxLength = 600;
    input.placeholder = placeholder;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `给 ${node.canonical} 添加${labelText}`);
    field.appendChild(label);
    field.appendChild(input);
    form.appendChild(field);
    inputs[key] = input;
  }
  const actions = document.createElement('div');
  actions.className = 'alias-actions';
  const button = document.createElement('button');
  button.type = 'submit';
  button.textContent = '确认添加';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'secondary';
  cancel.textContent = '取消';
  actions.appendChild(button);
  actions.appendChild(cancel);
  form.appendChild(actions);
  const msg = document.createElement('div');
  msg.className = 'alias-msg';
  form.appendChild(msg);

  const close = () => {
    form.reset();
    msg.textContent = '';
    msg.className = 'alias-msg';
    form.classList.add('hidden');
    toggle.classList.remove('hidden');
  };
  cancel.addEventListener('click', () => {
    close();
    toggle.focus();
  });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      toggle.focus();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = { canonical: node.canonical };
    for (const key of ['names', 'characters', 'cps']) payload[key] = inputs[key].value.trim();
    if (!payload.names && !payload.characters && !payload.cps) {
      msg.textContent = '请至少填写一个名字、角色或 CP';
      msg.className = 'alias-msg';
      return;
    }
    button.disabled = true;
    cancel.disabled = true;
    msg.textContent = '正在添加…';
    msg.className = 'alias-msg';
    try {
      const res = await fetch('/api/graph/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '添加失败');
      const added = data.added || {};
      const parts = [];
      if (added.names?.length) parts.push('名字：' + added.names.join('、'));
      if (added.characters?.length) parts.push('角色：' + added.characters.join('、'));
      if (added.cps?.length) parts.push('CP：' + added.cps.join('、'));
      showUndo(`已添加到「${node.canonical}」 · ${parts.join('；')}`, data.undoId);
      close();
      await loadGraph();
    } catch (err) {
      msg.textContent = err.message || '添加失败';
      msg.className = 'alias-msg';
    } finally {
      button.disabled = false;
      cancel.disabled = false;
    }
  });
  return form;
}

function relationRow(label, items, titleFor) {
  if (!items?.length) return null;
  const row = document.createElement('div');
  row.className = 'relation-row';
  const lab = document.createElement('span');
  lab.className = 'relation-label';
  lab.textContent = label;
  const chips = document.createElement('div');
  chips.className = 'relation-chips';
  for (const item of items) {
    const chip = document.createElement('span');
    chip.className = 'relation-chip';
    chip.textContent = item;
    if (typeof titleFor === 'function') {
      const title = titleFor(item);
      if (title) chip.title = title;
    }
    chips.appendChild(chip);
  }
  row.appendChild(lab);
  row.appendChild(chips);
  return row;
}

function buildRelationRows(node) {
  const wrap = document.createElement('div');
  wrap.className = 'relation-rows';
  const charRow = relationRow(
    '角色',
    (node.characters || []).map(c => c.name),
    name => {
      const c = (node.characters || []).find(x => x.name === name);
      return c?.aliases?.length ? `别名：${c.aliases.join(' / ')}` : '';
    }
  );
  const cpRow = relationRow(
    'CP',
    (node.cps || []).map(c => c.name),
    name => {
      const c = (node.cps || []).find(x => x.name === name);
      if (!c) return '';
      const members = (c.members || []).join(' × ');
      const aliases = c.aliases?.length ? ` / 别名：${c.aliases.join('、')}` : '';
      return members + aliases;
    }
  );
  const parentRow = relationRow('父级', node.parents || []);
  for (const row of [parentRow, charRow, cpRow]) {
    if (row) wrap.appendChild(row);
  }
  return wrap.children.length ? wrap : null;
}

const GRAPH_PAGE_SIZE = 20;

function renderPager(container, page, totalPages, totalItems, onPage) {
  container.innerHTML = '';
  if (!totalItems) return;
  const info = document.createElement('span');
  info.className = 'pager-info';
  info.textContent = `第 ${page} / ${totalPages} 页 · 每页 ${GRAPH_PAGE_SIZE} 个`;
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'pager-btn';
  prev.textContent = '上一页';
  prev.disabled = page <= 1;
  prev.addEventListener('click', () => { if (page > 1) onPage(page - 1); });
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'pager-btn';
  next.textContent = '下一页';
  next.disabled = page >= totalPages;
  next.addEventListener('click', () => { if (page < totalPages) onPage(page + 1); });
  container.appendChild(prev);
  container.appendChild(info);
  container.appendChild(next);
}

function renderCurated() {
  const normalized = normalize(state.query);
  const filtered = state.nodes.filter(node => matchesQuery(node, normalized));
  const totalPages = Math.max(1, Math.ceil(filtered.length / GRAPH_PAGE_SIZE));
  state.ipPage = Math.min(Math.max(1, state.ipPage), totalPages);
  const nodes = filtered.slice((state.ipPage - 1) * GRAPH_PAGE_SIZE, state.ipPage * GRAPH_PAGE_SIZE);
  dom.curatedList.innerHTML = '';
  dom.curatedCount.textContent = `${filtered.length} / ${state.nodes.length} 个`;
  dom.curatedEmpty.classList.toggle('hidden', filtered.length > 0);
  renderPager(dom.curatedPager, state.ipPage, totalPages, filtered.length, page => {
    state.ipPage = page;
    renderCurated();
    dom.curatedList.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const frag = document.createDocumentFragment();
  for (const node of nodes) {
    const card = document.createElement('article');
    card.className = 'ip-card';

    const head = document.createElement('div');
    head.className = 'ip-card-head';
    const left = document.createElement('div');
    const name = document.createElement('h3');
    name.className = 'ip-name';
    name.textContent = node.canonical;
    const meta = document.createElement('div');
    meta.className = 'ip-meta';
    if (node.isSeed) meta.appendChild(sourceBadge('种子'));
    if (node.isUser) meta.appendChild(sourceBadge('用户补充', true));
    const count = document.createElement('span');
    count.textContent = `${fmt.format(node.count || 0)} 件展品`;
    meta.appendChild(count);
    left.appendChild(name);
    left.appendChild(meta);

    head.appendChild(left);
    card.appendChild(head);
    if (!state.readOnly) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'alias-toggle';
      open.textContent = '添加';
      const form = addForm(node, open);
      open.addEventListener('click', () => {
        form.classList.remove('hidden');
        open.classList.add('hidden');
        form.querySelector('textarea')?.focus();
      });
      head.appendChild(open);
      card.appendChild(form);
    }

    const aliases = document.createElement('div');
    aliases.className = 'alias-list';
    if (node.aliases?.length) {
      for (const alias of node.aliases) {
        const chip = document.createElement('span');
        chip.className = 'alias-chip';
        chip.textContent = alias;
        aliases.appendChild(chip);
      }
    } else {
      const empty = document.createElement('span');
      empty.className = 'alias-empty';
      empty.textContent = '暂无别名';
      aliases.appendChild(empty);
    }
    card.appendChild(aliases);
    const relations = buildRelationRows(node);
    if (relations) card.appendChild(relations);
    frag.appendChild(card);
  }
  dom.curatedList.appendChild(frag);
}

function renderTags() {
  dom.tagList.innerHTML = '';
  const tags = state.tags || [];
  dom.tagCount.textContent = state.tagQuery
    ? `${fmt.format(state.tagTotal)} 个匹配`
    : `前 ${tags.length} / ${fmt.format(state.tagTotal)} 个`;
  dom.tagEmpty.classList.toggle('hidden', tags.length > 0);
  const frag = document.createDocumentFragment();
  for (const tag of tags) {
    const el = document.createElement('span');
    el.className = 'tag-keyword';
    const name = document.createElement('span');
    name.className = 'tag-keyword-name';
    name.textContent = tag.name;
    const count = document.createElement('span');
    count.className = 'tag-keyword-count';
    count.textContent = fmt.format(tag.count || 0);
    const kind = document.createElement('span');
    kind.className = 'tag-keyword-kind';
    kind.textContent = tag.kind || '关键词';
    el.appendChild(name);
    el.appendChild(count);
    el.appendChild(kind);
    if (tag.top_ips?.length) {
      el.title = tag.top_ips.map(([ip, n]) => `${ip} ${n}`).join(' · ');
    }
    frag.appendChild(el);
  }
  dom.tagList.appendChild(frag);
}

async function loadTags(q = state.tagQuery) {
  try {
    const res = await fetch(`/api/tags?q=${encodeURIComponent(q)}&limit=100`);
    if (!res.ok) throw new Error('无法读取标签');
    const data = await res.json();
    state.tags = data.tags || [];
    state.tagTotal = data.total || 0;
    renderTags();
  } catch (err) {
    dom.tagList.innerHTML = '';
    dom.tagEmpty.textContent = '标签加载失败';
    dom.tagEmpty.classList.remove('hidden');
  }
}

function renderAll() {
  renderStats();
  renderCurated();
  renderTags();
}

async function loadGraph() {
  hideError();
  const res = await fetch('/api/graph');
  if (!res.ok) throw new Error('无法读取图谱数据');
  const data = await res.json();
  state.nodes = data.nodes || [];
  state.readOnly = !!data.readOnly;
  if (state.readOnly) {
    dom.addIpForm.closest('aside')?.classList.add('hidden');
    dom.undoBar.classList.add('hidden');
    const footer = document.querySelector('.footer');
    if (footer) footer.textContent = 'CPP 公开展品图谱 · 只读展示 · 数据来自公开展品快照';
  }
  state.stats = data.stats || null;
  renderAll();
}

dom.search.addEventListener('input', () => {
  state.query = dom.search.value;
  state.ipPage = 1;
  renderCurated();
});

let tagSearchTimer = null;
dom.tagSearch.addEventListener('input', () => {
  state.tagQuery = dom.tagSearch.value;
  clearTimeout(tagSearchTimer);
  tagSearchTimer = setTimeout(() => loadTags(state.tagQuery), 160);
});

dom.addIpForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const canonical = dom.newIpCanonical.value.trim();
  const aliases = dom.newIpAliases.value.trim();
  if (!canonical) {
    setMessage(dom.addIpMessage, '请填写 IP 名称');
    return;
  }
  const button = dom.addIpForm.querySelector('button');
  button.disabled = true;
  dom.addIpMessage.classList.add('hidden');
  try {
    const res = await fetch('/api/graph/ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canonical, aliases }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '加入失败');
    dom.newIpCanonical.value = '';
    dom.newIpAliases.value = '';
    setMessage(dom.addIpMessage, '已加入图谱', true);
    if (data.undoId) showUndo(`已加入 IP「${canonical}」`, data.undoId);
    await loadGraph();
  } catch (err) {
    setMessage(dom.addIpMessage, err.message || '加入失败');
  } finally {
    button.disabled = false;
  }
});

loadGraph().catch(err => showError(err.message || '无法读取图谱数据'));
loadTags('');

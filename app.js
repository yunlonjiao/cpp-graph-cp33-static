const $ = (sel, root = document) => root.querySelector(sel);
const fmt = new Intl.NumberFormat('zh-CN');
const PAGE_SIZE = 12;

const dom = {
  form: $('#searchForm'),
  input: $('#searchInput'),
  eventSelect: $('#eventSelect'),
  eventTrigger: $('#eventTrigger'),
  eventSelection: $('#eventSelection'),
  eventMenu: $('#eventMenu'),
  searchBtn: $('#searchBtn'),
  clearInput: $('#clearInput'),
  resultTitle: $('#resultTitle'),
  countPill: $('#countPill'),
  exportBtn: $('#exportBtn'),
  facets: $('#facets'),
  cards: $('#cards'),
  empty: $('#empty'),
  emptyTitle: $('.empty-title'),
  emptySub: $('.empty-sub'),
  loadMoreWrap: $('#loadMoreWrap'),
  loadMoreBtn: $('#loadMoreBtn'),
  prefetchHint: $('#prefetchHint'),
  errorBox: $('#errorBox'),
  eyebrow: $('.eyebrow'),
  topStatusText: $('#topStatusText'),
  panelWatermark: $('#panelWatermark'),
  panelKicker: $('#panelKicker'),
  footerSnapshot: $('#footerSnapshot'),
};

function readFavorites() {
  try {
    const saved = JSON.parse(localStorage.getItem('cpp33-favorites-v1') || '[]');
    return Array.isArray(saved) ? saved.filter(x => x && x.id).slice(0, 500) : [];
  } catch (_) { return []; }
}
function writeFavorites(list) {
  state.favorites = list.slice(0, 500);
  try { localStorage.setItem('cpp33-favorites-v1', JSON.stringify(state.favorites)); } catch (_) {}
  updateFavButton();
  document.querySelectorAll('.fav-btn').forEach(btn => {
    const on = state.favorites.some(x => Number(x.id) === Number(btn.dataset.favId));
    btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.textContent = on ? '★ 已收藏' : '☆ 收藏';
  });
}
function updateFavButton() {
  const btn = document.querySelector('#favBtn');
  if (!btn) return;
  btn.textContent = state.favorites.length ? `收藏夹 · ${state.favorites.length}` : '收藏夹';
  btn.classList.toggle('active', state.favorites.length > 0);
}
function favoriteFrom(it) {
  return {
    id: Number(it.id), name: it.name || '', ip: it.ip || '', circle: it.circle || '',
    coverUrl: it.coverUrl || it.cover || '', sourceUrl: it.sourceUrl || '', circle_logo: it.circle_logo || '',
    tags: (it.tags || []).slice(0, 8), authors: (it.authors || []).slice(0, 5),
    events: (it.events || []).map(e => ({ event_name: e.event_name || '', position: e.position || '',
      position_name: e.position_name || '', circle_id: e.circle_id || 0, circle_name: e.circle_name || '' })),
  };
}
function toggleFavorite(it) {
  const id = Number(it.id); const exists = state.favorites.some(x => Number(x.id) === id);
  writeFavorites(exists ? state.favorites.filter(x => Number(x.id) !== id) : [...state.favorites, favoriteFrom(it)]);
}

const state = {
  seq: 0,
  q: '',
  event: 'cp32',
  eventLabel: 'CP32',
  eventUpcoming: false,
  eventPreliminary: false,
  day: 'all',
  dayLabel: '全部展品',
  page: 1,
  pageSize: PAGE_SIZE,
  total: 0,
  totalPages: 1,
  items: [],
  parsed: null,
  facets: null,
  cache: new Map(),
  pending: new Map(),
  intros: new Map(),
  loading: false,
  loadingMore: false,
  abort: null,
  meta: null,
  favorites: readFavorites(),
  blockedIps: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('cpp33-blocked-ips-v1') || '[]');
    return Array.isArray(saved) ? saved.filter(v => typeof v === 'string' && v.trim()).slice(0, 1000) : [];
    } catch (_) { return []; }
  })(),
};

function buildCover(it) {
  const wrap = document.createElement('div');
  wrap.className = 'card-cover';

  const fallback = document.createElement('div');
  fallback.className = 'cover-fallback';
  fallback.textContent = '展';
  wrap.appendChild(fallback);

  if (it.coverUrl) {
    const img = document.createElement('img');
    img.src = it.coverUrl;
    img.alt = it.name || '展品封面';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.classList.add('broken');
    });
    wrap.appendChild(img);
  }

  if (it.type) {
    const badge = document.createElement('span');
    badge.className = 'cover-badge type';
    badge.textContent = it.type;
    wrap.appendChild(badge);
  }
  if (it.sell_status) {
    const badge = document.createElement('span');
    badge.className = 'cover-badge status';
    badge.textContent = it.sell_status;
    wrap.appendChild(badge);
  }
  return wrap;
}

function shortAuthors(authors) {
  const list = authors || [];
  if (!list.length) return '';
  if (list.length <= 3) return list.join(' / ');
  return list.slice(0, 3).join(' / ') + ` 等 ${list.length} 位`;
}

function buildBooth(it) {
  const positions = [];
  for (const ev of it.events || []) {
    const number = (ev.position || '').trim();
    const name = (ev.position_name || '').trim();
    const value = [number, name].filter(Boolean).filter((v, i, list) => list.indexOf(v) === i).join(' · ');
    if (value) positions.push({ value, event: ev.event_name || '' });
  }
  if (!positions.length) return null;
  const row = document.createElement('div');
  row.className = 'card-booth';
  row.title = positions.map(p => [p.event, p.value].filter(Boolean).join(' ')).join(' · ');
  const pin = document.createElement('span');
  pin.className = 'booth-pin';
  pin.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z"></path><circle cx="12" cy="10" r="2.4"></circle></svg>';
  const label = document.createElement('span');
  label.className = 'booth-label';
  label.textContent = '摊位';
  const value = document.createElement('span');
  value.className = 'booth-value';
  value.textContent = positions.slice(0, 2).map(p => p.value).join(' / ') +
    (positions.length > 2 ? ` +${positions.length - 2}` : '');
  row.appendChild(pin);
  row.appendChild(label);
  row.appendChild(value);
  return row;
}

function buildAuthorAvatar(author) {
  const wrap = document.createElement(author.id ? 'a' : 'span');
  wrap.className = 'author-avatar';
  if (author.id) {
    wrap.href = `https://www.allcpp.cn/u/${author.id}.do`;
    wrap.target = '_blank';
    wrap.rel = 'noopener noreferrer';
    wrap.title = `作者：${author.name || ''}`;
  }
  const initial = (author.name || '?').slice(0, 1);
  if (author.faceUrl) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = author.name || '';
    img.src = author.faceUrl;
    img.addEventListener('error', () => {
      wrap.classList.add('fallback');
      img.remove();
      wrap.textContent = initial;
    });
    wrap.appendChild(img);
  } else {
    wrap.classList.add('fallback');
    wrap.textContent = initial;
  }
  return wrap;
}

function buildAuthorStrip(it) {
  const details = (it.author_details && it.author_details.length)
    ? it.author_details
    : (it.authors || []).map(name => ({ name, faceUrl: '', description: '' }));
  if (!details.length) return null;

  const strip = document.createElement('div');
  strip.className = 'author-strip';

  const faces = document.createElement('div');
  faces.className = 'author-faces';
  const visibleAuthors = details.slice(0, 3);
  for (const author of visibleAuthors) faces.appendChild(buildAuthorAvatar(author));
  if (details.length > visibleAuthors.length) {
    const more = document.createElement('span');
    more.className = 'author-avatar fallback more';
    more.textContent = `+${details.length - visibleAuthors.length}`;
    faces.appendChild(more);
  }
  strip.appendChild(faces);

  const text = document.createElement('div');
  text.className = 'author-text';
  const names = details.map(a => a.name).filter(Boolean);
  const name = document.createElement('div');
  name.className = 'author-names';
  name.textContent = names.length > 3
    ? names.slice(0, 3).join(' / ') + ` 等 ${names.length} 位`
    : names.join(' / ');
  text.appendChild(name);
  strip.appendChild(text);
  return strip;
}

function buildCard(it) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.itemId = it.id;

  card.appendChild(buildCover(it));

  const body = document.createElement('div');
  body.className = 'card-body';

  const title = document.createElement('h3');
  title.className = 'card-title';
  const titleLink = document.createElement('a');
  titleLink.href = it.sourceUrl || `https://www.allcpp.cn/d/${it.id}.do`;
  titleLink.target = '_blank';
  titleLink.rel = 'noopener noreferrer';
  titleLink.textContent = it.name || '未命名展品';
  title.appendChild(titleLink);
  body.appendChild(title);

  const booth = buildBooth(it);
  if (booth) body.appendChild(booth);

  const introWrap = document.createElement('div');
  introWrap.className = 'intro-wrap';
  const intro = document.createElement('p');
  intro.className = 'intro-text loading';
  intro.dataset.introId = it.id;
  intro.textContent = '简介加载中…';
  introWrap.appendChild(intro);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'intro-toggle hidden';
  toggle.dataset.toggleIntro = it.id;
  toggle.textContent = '展开';
  toggle.addEventListener('click', () => {
    const expanded = intro.classList.toggle('expanded');
    intro.scrollTop = 0;
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    toggle.textContent = expanded ? '收起' : '展开';
  });
  introWrap.appendChild(toggle);
  body.appendChild(introWrap);

  const tags = document.createElement('div');
  tags.className = 'card-tags';
  const allTags = it.tags || [];
  const visible = allTags.slice(0, 4);
  for (const tag of visible) {
    const el = document.createElement('span');
    el.className = 'card-tag';
    el.textContent = tag;
    tags.appendChild(el);
  }
  if (allTags.length > visible.length) {
    const more = document.createElement('span');
    more.className = 'card-tag more';
    more.textContent = `+${allTags.length - visible.length}`;
    tags.appendChild(more);
  }
  body.appendChild(tags);

  const authorStrip = buildAuthorStrip(it);
  if (authorStrip) body.appendChild(authorStrip);

  const div = document.createElement('div');
  div.className = 'card-divider';
  body.appendChild(div);

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  const circle = document.createElement('div');
  circle.className = 'circle';
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  const circleName = it.circle || it.authors?.[0] || '未知社团';
  const fallbackInitial = (circleName || '?').slice(0, 1);
  if (it.circle_logo) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = circleName || '';
    img.src = it.circle_logo;
    img.addEventListener('error', () => {
      img.remove();
      avatar.classList.add('fallback');
      avatar.textContent = fallbackInitial;
    });
    avatar.appendChild(img);
  } else {
    avatar.textContent = fallbackInitial;
  }
  circle.appendChild(avatar);
  const circleText = document.createElement('div');
  circleText.className = 'circle-text';
  const cLabel = document.createElement('div');
  cLabel.className = 'circle-label';
  const cName = document.createElement('div');
  cName.className = 'circle-name';
  cName.title = circleName;
  cLabel.textContent = '社团';
  cName.textContent = circleName;
  circleText.appendChild(cLabel);
  circleText.appendChild(cName);
  circle.appendChild(circleText);
  foot.appendChild(circle);

  const favBtn = document.createElement('button');
  favBtn.type = 'button'; favBtn.className = 'fav-btn'; favBtn.dataset.favId = it.id;
  const saved = state.favorites.some(x => Number(x.id) === Number(it.id));
  favBtn.classList.toggle('active', saved); favBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
  favBtn.textContent = saved ? '★ 已收藏' : '☆ 收藏';
  favBtn.title = saved ? '从收藏夹移除' : '加入收藏夹';
  favBtn.addEventListener('click', () => { toggleFavorite(it); if (document.querySelector('#favModal:not(.hidden)')) renderFavList(); });
  foot.appendChild(favBtn);

  const link = document.createElement('a');
  link.className = 'source-link';
  link.href = it.sourceUrl || `https://www.allcpp.cn/d/${it.id}.do`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = '原页 ↗';
  foot.appendChild(link);

  body.appendChild(foot);
  card.appendChild(body);
  return card;
}

function applyIntroToDom(id, intro, exists) {
  const text = document.querySelector(`[data-intro-id="${id}"]`);
  const toggle = document.querySelector(`[data-toggle-intro="${id}"]`);
  if (!text) return;
  const value = intro || '';
  text.classList.remove('loading');
  text.textContent = value || '暂无简介';
  if (value.length > 100 && toggle) {
    toggle.classList.remove('hidden');
    if (toggle.textContent === '收起') {
      // keep expanded state
    } else {
      toggle.textContent = '展开';
    }
  }
}

async function loadIntros(items) {
  const ids = [...new Set(items.map(i => i.id))];
  const missing = ids.filter(id => !state.intros.has(id));
  if (!missing.length) {
    for (const id of ids) applyIntroToDom(id, state.intros.get(id), true);
    return;
  }
  try {
    const res = await fetch(`/api/details?ids=${missing.join(',')}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const intros = data.intros || {};
    for (const id of missing) {
      const intro = intros[String(id)];
      if (typeof intro === 'string') state.intros.set(id, intro);
      else state.intros.set(id, '');
    }
  } catch {
    for (const id of missing) if (!state.intros.has(id)) state.intros.set(id, '');
  }
  for (const id of ids) applyIntroToDom(id, state.intros.get(id), true);
}

function renderHeader() {
  const eventLabel = state.eventLabel || 'CPP';
  if (state.eventUpcoming) {
    dom.eyebrow.textContent = `${eventLabel} · 预热中`;
    dom.topStatusText.textContent = `${eventLabel} 预热中`;
    dom.panelKicker.textContent = `${eventLabel} / 预热`;
    dom.footerSnapshot.textContent = `${eventLabel} 预热中 · 展品数据导入后自动可搜`;
    dom.emptyTitle.textContent = `${eventLabel} 预热中`;
    dom.emptySub.textContent = '展品数据尚未导入；可以先搜索往期展品找灵感。';
  } else if (state.eventPreliminary) {
    dom.eyebrow.textContent = `${eventLabel} · 初版数据`;
    dom.topStatusText.textContent = `${eventLabel} 初版数据`;
    dom.panelKicker.textContent = `${eventLabel} / 初版数据`;
    dom.footerSnapshot.textContent = `${eventLabel} 初版数据 · 持续补充中 · 封面与简介按需读取展品页`;
    dom.emptyTitle.textContent = '没有找到匹配的展品';
    dom.emptySub.textContent = '换个更宽的关键词，或检查一下圈内叫法。';
  } else {
    dom.eyebrow.textContent = state.day === 'all'
      ? `${eventLabel} · 公开展品`
      : `${eventLabel} · ${state.dayLabel || state.day} · 公开展品`;
    dom.topStatusText.textContent = `${eventLabel} 公开展品快照`;
    dom.panelKicker.textContent = `${eventLabel} / 展品检索`;
    dom.footerSnapshot.textContent = `${eventLabel} 公开展品快照 · 公开列表持续更新 · 非官方全量核验 · 封面与简介按需读取展品页`;
    dom.emptyTitle.textContent = '没有找到匹配的展品';
    dom.emptySub.textContent = '换个更宽的关键词，或检查一下圈内叫法。';
  }
  dom.panelWatermark.textContent = eventLabel.replace(/^CP/i, '');
  dom.resultTitle.textContent = state.q || '全部展品';
  dom.countPill.textContent = state.loading ? '检索中…' : `共 ${fmt.format(state.total)} 件`;
  if (!state.loading) {
    dom.exportBtn.disabled = state.total === 0;
    dom.exportBtn.textContent = state.total ? `导出全部 ${fmt.format(state.total)} 条` : '导出清单';
  }
}

function addFilterToken(token) {
  const current = dom.input.value.trim();
  const tokens = current.split(/\s+/).filter(Boolean);
  if (tokens.some(t => t.normalize('NFKC').toLowerCase() === token.normalize('NFKC').toLowerCase())) {
    return;
  }
  const next = current ? current + ' ' + token : token;
  dom.input.value = next;
  runSearch(next, { scroll: true });
}

function renderFacets(facets) {
  dom.facets.innerHTML = '';
  if (!facets) return;

  const makeRow = (label, list, formatter) => {
    if (!list?.length) return null;
    const row = document.createElement('div');
    row.className = 'facet-row';
    const lab = document.createElement('span');
    lab.className = 'facet-label';
    lab.textContent = label;
    row.appendChild(lab);
    for (const [name, count] of list.slice(0, 12)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'facet-chip';
      btn.textContent = formatter ? formatter(name) : name;
      const b = document.createElement('b');
      b.textContent = fmt.format(count);
      btn.appendChild(b);
      btn.addEventListener('click', () => addFilterToken(name));
      row.appendChild(btn);
    }
    return row;
  };

  const ipRow = makeRow('按原作', facets.ips);
  const typeRow = makeRow('按类型', facets.types);
  if (ipRow) dom.facets.appendChild(ipRow);
  if (typeRow) dom.facets.appendChild(typeRow);
  dom.facets.classList.toggle('hidden', !ipRow && !typeRow);
}

function clearCards() {
  dom.cards.innerHTML = '';
}

function appendCards(items) {
  const frag = document.createDocumentFragment();
  for (const it of items) frag.appendChild(buildCard(it));
  dom.cards.appendChild(frag);
  for (const it of items) {
    if (state.intros.has(it.id)) {
      applyIntroToDom(it.id, state.intros.get(it.id), true);
    }
  }
}

function updateLoadMore() {
  const remaining = Math.max(0, state.total - state.items.length);
  if (remaining > 0) {
    dom.loadMoreWrap.classList.remove('hidden');
    dom.loadMoreBtn.disabled = state.loadingMore;
    dom.loadMoreBtn.textContent = state.loadingMore
      ? '加载中…'
      : `加载更多（剩余 ${fmt.format(remaining)} 条）`;
    dom.prefetchHint.textContent = state.pending.has(state.page + 1)
      ? '正在预取下一页…'
      : (state.cache.has(state.page + 1) ? '下一页已预取' : '');
  } else {
    dom.loadMoreWrap.classList.add('hidden');
    dom.prefetchHint.textContent = '';
  }
}

function renderAll() {
  renderHeader();
  renderFacets(state.facets);

  clearCards();
  if (state.items.length) appendCards(state.items);

  dom.empty.classList.toggle('hidden', state.items.length > 0);
  updateLoadMore();
}

function showError(message) {
  dom.errorBox.textContent = message;
  dom.errorBox.classList.remove('hidden');
}
function hideError() {
  dom.errorBox.classList.add('hidden');
  dom.errorBox.textContent = '';
}

// ---------- search API ----------
function readSelection() {
  const [event, day] = String(dom.eventSelect.value || '').split('|');
  return { event: event || 'cp32', day: day || 'all' };
}

async function fetchSearch(q, event, day, page, pageSize, signal) {
  const params = new URLSearchParams({
    q: q || '',
    event: event || 'cp32',
    day: day || 'all',
    page: String(page),
    pageSize: String(pageSize),
  });
  if (state.blockedIps.length) {
    window.__CPP_EXCLUDED__ = state.blockedIps; params.set('excludeState', '1');
  } else window.__CPP_EXCLUDED__ = [];
  const res = await fetch('/api/search?' + params.toString(), { signal });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function getPage(page, signal) {
  if (state.cache.has(page)) return Promise.resolve(state.cache.get(page));
  if (state.pending.has(page)) return state.pending.get(page);
  const seq = state.seq;
  const promise = fetchSearch(state.q, state.event, state.day, page, state.pageSize, signal)
    .then(data => {
      if (state.seq !== seq) return null;
      state.cache.set(page, data);
      return data;
    })
    .finally(() => {
      if (state.seq === seq) state.pending.delete(page);
    });
  state.pending.set(page, promise);
  return promise;
}

function prefetchNext() {
  const target = state.page + 1;
  if (target > state.totalPages) { updateLoadMore(); return; }
  if (state.cache.has(target)) { updateLoadMore(); return; }
  if (state.pending.has(target)) { updateLoadMore(); return; }
  const seq = state.seq;
  const q = state.q;
  const event = state.event;
  const day = state.day;
  if (window.CPPStaticApi?.isPresetPage?.(q, event, day, target)) {
    updateLoadMore();
    return;
  }
  const promise = fetchSearch(q, event, day, target, state.pageSize)
    .then(data => {
      if (state.seq !== seq) return null;
      state.cache.set(target, data);
      if (state.page + 1 === target) updateLoadMore();
      return data;
    })
    .catch(() => {
      if (state.seq === seq) dom.prefetchHint.textContent = '下一页预取失败，点击时重试';
    })
    .finally(() => {
      if (state.seq === seq) state.pending.delete(target);
    });
  state.pending.set(target, promise);
  updateLoadMore();
}

async function loadMore() {
  if (state.loadingMore) return;
  const target = state.page + 1;
  if (target > state.totalPages) return;
  const seq = state.seq;
  state.loadingMore = true;
  updateLoadMore();
  try {
    const data = await getPage(target);
    if (seq !== state.seq || !data) return;
    state.page = target;
    state.items.push(...data.items);
    appendCards(data.items);
    state.loading = false;
    renderHeader();
    updateLoadMore();
    prefetchNext();
    loadIntros(data.items);
  } catch (err) {
    if (seq === state.seq) {
      showError('加载下一页失败，请稍后重试。');
    }
  } finally {
    if (seq === state.seq) {
      state.loadingMore = false;
      updateLoadMore();
    }
  }
}

function setBusy(busy) {
  state.loading = busy;
  dom.searchBtn.disabled = busy;
  dom.searchBtn.textContent = busy ? '搜索中…' : '搜索';
  if (busy) dom.exportBtn.disabled = true;
}

// ---------- main search ----------
async function runSearch(rawQuery, options = {}) {
  const q = String(rawQuery || '').trim();
  const seq = ++state.seq;
  if (state.abort) state.abort.abort();
  const abort = new AbortController();
  state.abort = abort;
  const selection = readSelection();

  state.q = q;
  state.event = selection.event;
  state.day = selection.day;
  state.page = 1;
  state.total = 0;
  state.totalPages = 1;
  state.items = [];
  state.parsed = null;
  state.facets = null;
  state.cache = new Map();
  state.pending = new Map();
  state.loading = true;
  state.loadingMore = false;
  hideError();
  setBusy(true);
  renderHeader();
  clearCards();
  dom.empty.classList.add('hidden');
  dom.loadMoreWrap.classList.add('hidden');
  dom.facets.innerHTML = '';
  dom.facets.classList.add('hidden');

  try {
    const first = await fetchSearch(q, state.event, state.day, 1, state.pageSize, abort.signal);
    if (seq !== state.seq) return;
    state.total = first.total;
    state.totalPages = first.totalPages;
    state.eventLabel = first.eventLabel || state.eventLabel;
    state.eventUpcoming = !!first.upcoming;
    state.eventPreliminary = !!first.preliminary;
    state.dayLabel = first.dayLabel || state.dayLabel;
    state.parsed = first.parsed;
    state.facets = first.facets;
    state.items = first.items;
    state.cache.set(1, first);

    renderAll();
    setBusy(false);
    renderHeader();
    loadIntros(state.items);
    const staticPresetPage = state.page === 1 && q === '' && state.event === 'cp33' && state.day === 'all' && !state.blockedIps.length && window.CPPStaticApi;
    if (!staticPresetPage) prefetchNext();
    if (options.scroll) {
      document.getElementById('resultsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (err) {
    if (seq !== state.seq) return;
    setBusy(false);
    state.total = 0;
    state.items = [];
    state.totalPages = 1;
    renderHeader();
    renderFacets(null);
    clearCards();
    dom.empty.classList.add('hidden');
    dom.loadMoreWrap.classList.add('hidden');
    showError('搜索失败：数据加载中断。请检查网络后重试；若仍失败，请刷新页面。');
  }
}

// ---------- export ----------
function exportCsv() {
  if (!state.total) return;
  if (window.CPPStaticApi?.exportCsv) {
    window.CPPStaticApi.exportCsv(state.q || '', state.event || 'cp33', state.day || 'all', JSON.stringify(state.blockedIps || []));
    return;
  }
  const params = new URLSearchParams({
    q: state.q || '',
    event: state.event || 'cp32',
    day: state.day || 'all',
  });
  if (state.blockedIps.length) params.set('exclude', JSON.stringify(state.blockedIps));
  const a = document.createElement('a');
  a.href = '/api/export?' + params.toString();
  a.download = `${state.event || 'cpp'}_search_${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------- events ----------
function updateEventSelectionDisplay() {
  const option = dom.eventSelect.selectedOptions[0] || dom.eventSelect.options[dom.eventSelect.selectedIndex];
  if (!option) return;
  const group = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement.label : '';
  dom.eventSelection.textContent = group ? `${group} · ${option.textContent}` : option.textContent;
}

function buildEventMenu(events) {
  dom.eventMenu.innerHTML = '';
  for (const ev of events) {
    const group = document.createElement('div');
    group.className = 'event-menu-group';
    const label = document.createElement('div');
    label.className = 'event-menu-label';
    label.textContent = ev.upcoming ? `${ev.label} · 预热中` : (ev.preliminary ? `${ev.label} · 初版数据` : ev.label);
    group.appendChild(label);

    const addOption = (value, text) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'event-option';
      btn.setAttribute('role', 'option');
      btn.dataset.value = value;
      const labelEl = document.createElement('span');
      labelEl.textContent = text;
      const check = document.createElement('span');
      check.className = 'event-option-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.4 2.9 2.8 6.1-6.4"/></svg>';
      btn.appendChild(labelEl);
      btn.appendChild(check);
      btn.addEventListener('click', () => chooseEventValue(value));
      group.appendChild(btn);
    };

    addOption(`${ev.key}|all`, ev.upcoming ? '展品待导入' : '全部展品');
    for (const day of ev.days || []) addOption(`${ev.key}|${day.name}`, day.label);
    dom.eventMenu.appendChild(group);
  }
}

function syncEventMenuSelection() {
  for (const btn of dom.eventMenu.querySelectorAll('.event-option')) {
    const selected = btn.dataset.value === dom.eventSelect.value;
    btn.classList.toggle('selected', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  }
}

function positionEventMenu() {
  const rect = dom.eventTrigger.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 300), window.innerWidth - 24);
  let top = rect.bottom + 10;
  let maxHeight = Math.min(430, window.innerHeight - top - 12);
  if (maxHeight < 200) {
    maxHeight = Math.min(430, rect.top - 18);
    top = Math.max(12, rect.top - maxHeight - 10);
  }
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
  dom.eventMenu.style.width = `${width}px`;
  dom.eventMenu.style.left = `${left}px`;
  dom.eventMenu.style.top = `${top}px`;
  dom.eventMenu.style.maxHeight = `${Math.max(160, maxHeight)}px`;
}

function openEventMenu() {
  if (!dom.eventMenu.querySelector('.event-option')) return;
  positionEventMenu();
  dom.eventMenu.hidden = false;
  dom.eventTrigger.setAttribute('aria-expanded', 'true');
  syncEventMenuSelection();
  const selected = dom.eventMenu.querySelector('.event-option.selected');
  if (selected) {
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: 'nearest' });
  }
}

function closeEventMenu() {
  if (dom.eventMenu.hidden) return;
  dom.eventMenu.hidden = true;
  dom.eventTrigger.setAttribute('aria-expanded', 'false');
}

function chooseEventValue(value) {
  dom.eventSelect.value = value;
  const [event, day] = value.split('|');
  state.event = event;
  state.day = day;
  updateEventSelectionDisplay();
  syncEventMenuSelection();
  closeEventMenu();
  dom.eventTrigger.focus();
  runSearch(dom.input.value.trim(), { scroll: false });
}

async function loadEventOptions() {
  const res = await fetch('/api/meta');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const meta = await res.json();
  state.meta = meta;
  const events = meta.events || [];
  const select = dom.eventSelect;
  select.innerHTML = '';
  for (const ev of events) {
    const group = document.createElement('optgroup');
    group.label = ev.upcoming ? `${ev.label} · 预热中` : (ev.preliminary ? `${ev.label} · 初版数据` : ev.label);
    const all = document.createElement('option');
    all.value = `${ev.key}|all`;
    all.textContent = ev.upcoming ? '展品待导入' : '全部展品';
    group.appendChild(all);
    for (const day of ev.days || []) {
      const opt = document.createElement('option');
      opt.value = `${ev.key}|${day.name}`;
      opt.textContent = day.label;
      group.appendChild(opt);
    }
    select.appendChild(group);
  }
  const options = [...select.options];
  const preferred = options.find(o => o.value === 'cp32|all') || options[0];
  if (preferred) {
    select.value = preferred.value;
    const [event, day] = preferred.value.split('|');
    state.event = event;
    state.day = day;
  }
  buildEventMenu(events);
  updateEventSelectionDisplay();
  syncEventMenuSelection();
  if (!options.length) throw new Error('no events');
}

async function init() {
  try {
    await loadEventOptions();
  } catch (err) {
    showError('无法加载漫展列表，请稍后重试。');
    return;
  }
  runSearch(dom.input.value.trim(), { scroll: false });
}

function bindEvents() {
  dom.form.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(dom.input.value.trim(), { scroll: true });
  });
  dom.clearInput.addEventListener('click', () => {
    dom.input.value = '';
    runSearch('', { scroll: false });
    dom.input.focus();
  });
  dom.eventTrigger.addEventListener('click', () => {
    if (dom.eventMenu.hidden) openEventMenu();
    else closeEventMenu();
  });
  dom.eventTrigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openEventMenu();
    }
  });
  dom.eventMenu.addEventListener('focusout', (e) => {
    if (!e.relatedTarget || dom.eventMenu.contains(e.relatedTarget)) return;
    closeEventMenu();
  });
  dom.eventMenu.addEventListener('keydown', (e) => {
    const options = [...dom.eventMenu.querySelectorAll('.event-option')];
    if (!options.length) return;
    const index = options.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      options[(index + step + options.length) % options.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      options[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      options[options.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeEventMenu();
      dom.eventTrigger.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (dom.eventMenu.hidden) return;
    if (dom.eventMenu.contains(e.target) || dom.eventTrigger.contains(e.target)) return;
    closeEventMenu();
  });
  window.addEventListener('scroll', (e) => {
    if (dom.eventMenu.hidden) return;
    if (e.target instanceof Node && dom.eventMenu.contains(e.target)) return;
    closeEventMenu();
  }, true);
  window.addEventListener('resize', closeEventMenu);
  dom.exportBtn.addEventListener('click', exportCsv);
  dom.loadMoreBtn.addEventListener('click', loadMore);
}

const HALL_ORDER = { '壹': 1, '贰': 2, '叁': 3, '肆': 4, '伍': 5, '陆': 6, '柒': 7, '捌': 8, '玖': 9 };
const BOOTH_CODE_RE = /[壹贰叁肆伍陆柒捌玖][A-Z-]\d{2,3}|创\d{2,3}|游\d{2}/g;
function favoriteBoothText(fav) {
  const out = [];
  for (const ev of fav.events || []) {
    const vals = [ev.position, ev.position_name].map(v => String(v || '').trim()).filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i);
    const text = vals.join(' · '); if (text && !out.includes(text)) out.push(text);
  }
  return out.join(' / ');
}
function boothEntriesForFavorites(favs) {
  const entries = [];
  for (const fav of favs) {
    let added = false;
    for (const ev of fav.events || []) {
      const raw = String(ev.position || '').normalize('NFKC').toUpperCase().replace(/\s+/g, '');
      const codes = raw.match(BOOTH_CODE_RE) || [];
      const boothName = String(ev.position_name || '').trim();
      for (const code of [...new Set(codes)]) {
        const isSpecial = !HALL_ORDER[code[0]];
        const hall = isSpecial ? (code.startsWith('创') ? '创' : '游') : code[0];
        const row = isSpecial ? '' : code[1];
        const num = Number(code.slice(isSpecial ? 1 : 2).replace('-', '')) || 0;
        entries.push({ fav, code, boothName, hall, row, num, hallOrder: HALL_ORDER[hall] || (hall === '创' ? 90 : hall === '游' ? 91 : 99) });
        added = true;
      }
    }
    if (!added) entries.push({ fav, code: '未匹配摊位号', boothName: '', hall: '', row: '', num: 0, hallOrder: 99 });
  }
  return entries.sort((a, b) => a.hallOrder - b.hallOrder || a.row.localeCompare(b.row) || a.num - b.num || a.fav.id - b.fav.id);
}
function csvFavorites(favs) {
  const q = v => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['摊位号', '摊位名', '展品名称', '原作', '社团', '作者', '标签', '原页链接']];
  for (const e of boothEntriesForFavorites(favs)) rows.push([e.code === '未匹配摊位号' ? '' : e.code, e.boothName, e.fav.name, e.fav.ip, e.fav.circle,
    (e.fav.authors || []).join('|'), (e.fav.tags || []).join('|'), e.fav.sourceUrl || `https://www.allcpp.cn/d/${e.fav.id}.do`]);
  const blob = new Blob(['\uFEFF' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `CP33收藏清单_${Date.now()}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function favoritesMapHtml(favs) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const entries = boothEntriesForFavorites(favs); const halls = new Map();
  for (const e of entries) {
    if (!halls.has(e.hall)) halls.set(e.hall, { order: e.hallOrder, rows: new Map() });
    const h = halls.get(e.hall); if (!h.rows.has(e.row)) h.rows.set(e.row, []); h.rows.get(e.row).push(e);
  }
  const hallName = h => HALL_ORDER[h] ? `${h}号馆` : ({ '创': '创摊专区', '游': '游摊专区', '': '尚未匹配摊位号' }[h] || h + '区');
  let sections = '';
  for (const [hall, h] of [...halls.entries()].sort((a, b) => a[1].order - b[1].order)) {
    let rowsHtml = '';
    for (const [row, list] of [...h.rows.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const cards = list.sort((a, b) => a.num - b.num || a.fav.id - b.fav.id).map(e => {
        const title = e.fav.name || `展品 #${e.fav.id}`;
        const bn = e.boothName && e.boothName !== e.code ? `<div class="booth-name">${esc(e.boothName)}</div>` : '';
        return `<article class="booth-card"><div class="booth-head"><span class="code">${esc(e.code)}</span>${bn}</div><div class="item-title">${esc(title)}</div><div class="meta">${esc(e.fav.circle || '')}${e.fav.ip ? ' · ' + esc(e.fav.ip) : ''}</div></article>`;
      }).join('');
      rowsHtml += `<div class="lane"><div class="lane-label">${esc(row ? row + '排' : '分区')}</div><div class="lane-booths">${cards}</div></div>`;
    }
    sections += `<section class="hall"><h2>${esc(hallName(hall))} <small>${[...h.rows.values()].flat().length} 个摊位</small></h2>${rowsHtml}</section>`;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CP33 收藏摊位地图</title><style>
*{box-sizing:border-box}body{margin:0;background:#f5efe2;color:#273b31;font-family:system-ui,"Microsoft YaHei",sans-serif}.page{max-width:1180px;margin:auto;padding:28px 20px 50px}header{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-bottom:22px}h1{font-size:28px;margin:0 0 8px}header p{margin:0;color:#6e6656;line-height:1.7}.print{border:0;border-radius:12px;background:#244739;color:#fff9ec;padding:11px 16px;font-weight:700;white-space:nowrap}.hall{background:#fffaf0;border:1px solid #e5d7bd;border-radius:20px;padding:18px;margin:16px 0;break-inside:avoid}h2{font-size:21px;margin:0 0 12px}h2 small{font-size:12px;color:#8b7d66;font-weight:500;margin-left:8px}.lane{display:grid;grid-template-columns:54px minmax(0,1fr);gap:10px;padding:11px 0;border-top:1px dashed #e7dac4;align-items:start}.lane-label{font-weight:800;color:#946b34;padding-top:9px}.lane-booths{display:flex;flex-wrap:wrap;gap:9px}.booth-card{flex:0 1 210px;min-width:155px;border:1px solid #e4d5bb;border-radius:13px;background:#fff;padding:11px 12px}.booth-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:5px 7px}.code{font-size:18px;font-weight:900;color:#7e5527}.booth-name{font-size:12px;color:#8c7658}.item-title{font-size:13px;font-weight:700;line-height:1.45;margin-top:7px}.meta{font-size:11px;color:#839083;margin-top:5px}.empty{color:#786c59;padding:20px}footer{font-size:12px;color:#81735e;margin-top:18px;line-height:1.7}@media(max-width:600px){header{flex-direction:column}.lane{grid-template-columns:1fr}.lane-label{padding-top:0}.booth-card{flex:1 1 45%;min-width:0}.page{padding:18px 12px}}@media print{body{background:#fff}.page{max-width:none;padding:0}.print{display:none}.hall{border-color:#ccc;break-inside:avoid}.booth-card{box-shadow:none}}
</style></head><body><div class="page"><header><div><h1>CP33 收藏摊位地图</h1><p>${favs.length} 个收藏 · ${entries.length} 个摊位条目 · 按馆 → 排 → 摊位号排序，同一排按号从小到大排列。</p></div><button class="print" onclick="window.print()">打印 / 存为 PDF</button></header>${sections || '<p class="empty">还没有收藏展品。</p>'}<footer>路线提示：先按展馆移动，进入同一排后从小编号走向大编号；实际展馆布局仍以 CP33 官方现场导览为准。本文件为浏览器本地生成。</footer></div></body></html>`;
}
function downloadFavoritesMap() {
  if (!state.favorites.length) return;
  const blob = new Blob([favoritesMapHtml(state.favorites)], { type: 'text/html;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `CP33收藏摊位地图_${Date.now()}.html`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function renderFavList() {
  const list = document.querySelector('#favList'); if (!list) return;
  const favs = state.favorites;
  const count = document.querySelector('#favCount'); if (count) count.textContent = `${favs.length} 个收藏`;
  for (const id of ['favExportCsv', 'favExportMap', 'favClear']) { const b = document.querySelector('#' + id); if (b) b.disabled = !favs.length; }
  list.innerHTML = '';
  if (!favs.length) { list.innerHTML = '<p class="fav-empty">还没有收藏。在展品卡片底部点「☆ 收藏」，就会加到这里。</p>'; return; }
  for (const e of boothEntriesForFavorites(favs)) {
    const row = document.createElement('div'); row.className = 'fav-row';
    const code = document.createElement('span'); code.className = 'fav-code'; code.textContent = e.code === '未匹配摊位号' ? '待匹配' : e.code;
    const txt = document.createElement('div'); txt.className = 'fav-desc';
    const nm = document.createElement('div'); nm.className = 'fav-name'; nm.textContent = e.fav.name || ('展品 #' + e.fav.id);
    const meta = document.createElement('div'); meta.className = 'fav-meta'; meta.textContent = [e.boothName && e.boothName !== e.code ? e.boothName : '', e.fav.circle, e.fav.ip].filter(Boolean).join(' · ');
    txt.appendChild(nm); txt.appendChild(meta);
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'fav-remove'; rm.textContent = '移除'; rm.setAttribute('aria-label', `移除收藏：${e.fav.name}`);
    rm.addEventListener('click', () => { writeFavorites(state.favorites.filter(x => Number(x.id) !== Number(e.fav.id))); renderFavList(); });
    row.appendChild(code); row.appendChild(txt); row.appendChild(rm); list.appendChild(row);
  }
}
function setupFavorites() {
  const actions = document.querySelector('.head-actions'); if (!actions) return;
  const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'favBtn'; btn.className = 'fav-head-btn'; btn.textContent = '收藏夹';
  actions.insertBefore(btn, document.querySelector('#blockIpBtn') || dom.exportBtn);
  const modal = document.createElement('div'); modal.id = 'favModal'; modal.className = 'fav-modal hidden';
  modal.innerHTML = '<div class="fav-dialog" role="dialog" aria-modal="true" aria-labelledby="favTitle"><div class="block-ip-head"><h2 id="favTitle">我的收藏清单</h2><button type="button" class="fav-close block-ip-close" aria-label="关闭">×</button></div>'
    + '<p class="block-ip-desc">收藏只保存在当前浏览器。可以导出清单，或生成按“馆 → 排 → 摊位号”排列的地图页；同一排相邻摊位会放在一起。</p>'
    + '<div class="fav-toolbar"><strong id="favCount">0 个收藏</strong><button type="button" id="favExportCsv">导出清单 CSV</button><button type="button" id="favExportMap" class="map">导出摊位地图</button><button type="button" id="favClear">清空收藏</button></div>'
    + '<div id="favList" class="fav-list"></div></div>';
  document.body.appendChild(modal);
  const close = () => { modal.classList.add('hidden'); btn.focus({ preventScroll: true }); };
  btn.addEventListener('click', () => { renderFavList(); modal.classList.remove('hidden'); });
  modal.querySelector('.fav-close').addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  modal.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  modal.querySelector('#favExportCsv').addEventListener('click', () => csvFavorites(state.favorites));
  modal.querySelector('#favExportMap').addEventListener('click', downloadFavoritesMap);
  modal.querySelector('#favClear').addEventListener('click', () => { if (confirm('确定清空全部收藏？')) { writeFavorites([]); renderFavList(); } });
  updateFavButton();
}

function setupIpBlocker() {
  const actions = document.querySelector('.head-actions');
  if (!actions) return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'blockIpBtn'; btn.className = 'block-ip-btn';
  btn.setAttribute('aria-haspopup', 'dialog');
  actions.insertBefore(btn, dom.exportBtn);

  const modal = document.createElement('div');
  modal.className = 'block-ip-modal hidden';
  modal.innerHTML = '<div class="block-ip-dialog" role="dialog" aria-modal="true" aria-labelledby="blockIpTitle">'
    + '<div class="block-ip-head"><h2 id="blockIpTitle">屏蔽不想看的 IP</h2><button type="button" class="block-ip-close" aria-label="关闭">×</button></div>'
    + '<p class="block-ip-desc">被屏蔽的原作/IP 不再出现在搜索结果、分页和导出里。名单只保存在当前浏览器。</p>'
    + '<textarea id="blockedIpInput" rows="6" spellcheck="false" autocomplete="off" placeholder="每行一个 IP"></textarea>'
    + '<div id="blockedIpAutocomplete" class="block-ip-autocomplete hidden" role="listbox" aria-label="IP 候选"></div>'
    + '<div class="block-ip-actions"><button type="button" class="block-ip-clear">清空屏蔽</button><span class="block-ip-spacer"></span><button type="button" class="block-ip-cancel">取消</button><button type="button" class="block-ip-save">保存并应用</button></div>'
    + '</div>';
  document.body.appendChild(modal);
  const input = modal.querySelector('#blockedIpInput');
  const auto = modal.querySelector('#blockedIpAutocomplete');
  let ipList = [];
  let ipPromise = null;
  const loadIpOptions = () => {
    if (!ipPromise) ipPromise = fetch('/static-data/cp33/ip-list.json').then(r => r.ok ? r.json() : []).then(v => {
      ipList = Array.isArray(v) ? v : []; return ipList;
    }).catch(() => []);
    return ipPromise;
  };
  const normKey = v => String(v || '').normalize('NFKC').toLowerCase();
  const currentToken = () => {
    const pos = input.selectionStart == null ? input.value.length : input.selectionStart;
    const before = input.value.slice(0, pos);
    const m = before.match(/[^\n,，、;；]*$/);
    return { start: pos - m[0].length, end: pos, q: m[0].trim() };
  };
  const renderAuto = () => {
    auto.innerHTML = '';
    const { q } = currentToken();
    if (!q || !ipList.length) { auto.classList.add('hidden'); return; }
    const key = normKey(q);
    const matches = ipList.map(([name, count]) => ({ name, count }))
      .filter(x => normKey(x.name).includes(key))
      .sort((a, b) => (normKey(b.name).startsWith(key) - normKey(a.name).startsWith(key)) || (b.count - a.count))
      .slice(0, 8);
    if (!matches.length) { auto.classList.add('hidden'); return; }
    for (const item of matches) {
      const option = document.createElement('button');
      option.type = 'button'; option.className = 'block-ip-option'; option.setAttribute('role', 'option');
      option.textContent = item.name;
      const count = document.createElement('small'); count.textContent = fmt.format(item.count); option.appendChild(count);
      option.addEventListener('pointerdown', e => e.preventDefault());
      option.addEventListener('click', () => {
        const token = currentToken();
        const after = input.value.slice(token.end);
        const next = input.value.slice(0, token.start) + item.name + '\n';
        input.value = next + after;
        input.focus(); input.setSelectionRange(next.length, next.length);
        auto.classList.add('hidden');
      });
      auto.appendChild(option);
    }
    auto.classList.remove('hidden');
  };

  const parseList = text => {
    const seen = new Set(); const out = [];
    for (const raw of String(text || '').split(/[\n,，、;；]+/)) {
      const value = raw.trim(); const key = value.normalize('NFKC').toLowerCase();
      if (value && !seen.has(key)) { seen.add(key); out.push(value); }
    }
    return out.slice(0, 1000);
  };
  const updateBtn = () => {
    btn.textContent = state.blockedIps.length ? `屏蔽 IP · ${state.blockedIps.length}` : '屏蔽 IP';
    btn.classList.toggle('active', state.blockedIps.length > 0);
  };
  const close = () => { modal.classList.add('hidden'); btn.focus({ preventScroll: true }); };
  const apply = list => {
    state.blockedIps = list;
    try { localStorage.setItem('cpp33-blocked-ips-v1', JSON.stringify(list)); } catch (_) {}
    updateBtn(); close(); runSearch(state.q || '', { scroll: false });
  };
  btn.addEventListener('click', () => {
    input.value = state.blockedIps.join('\n');
    modal.classList.remove('hidden'); auto.classList.add('hidden'); input.focus();
    loadIpOptions().then(() => { if (!modal.classList.contains('hidden')) renderAuto(); });
  });
  input.addEventListener('input', renderAuto);
  input.addEventListener('click', renderAuto);
  input.addEventListener('keyup', e => { if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) renderAuto(); });
  modal.querySelector('.block-ip-close').addEventListener('click', close);
  modal.querySelector('.block-ip-cancel').addEventListener('click', close);
  modal.querySelector('.block-ip-save').addEventListener('click', () => apply(parseList(input.value)));
  modal.querySelector('.block-ip-clear').addEventListener('click', () => apply([]));
  modal.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  updateBtn();
}

function setupBackToTop() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'backToTop';
  btn.className = 'back-to-top';
  btn.setAttribute('aria-label', '回到顶部');
  btn.innerHTML = '<span class="back-to-top-arrow" aria-hidden="true">↑</span><span>顶部</span>';
  document.body.appendChild(btn);
  let ticking = false;
  const sync = () => {
    ticking = false;
    btn.classList.toggle('visible', window.scrollY > 600);
  };
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(sync);
  }, { passive: true });
  btn.addEventListener('click', () => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });
  sync();
}

setupFavorites();
setupIpBlocker();
setupBackToTop();
bindEvents();
init();

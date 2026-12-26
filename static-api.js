(() => {
  'use strict';
  const DATA_BASE = '/static-data/cp33';
  const realFetch = window.fetch.bind(window);
  let metaCache = null;
  let eventMeta = [];
  let records = [];
  let itemsByEvent = new Map();
  let indexPromise = null;
  let recordsPromise = null;
  let searchPromise = null;
  let roleOverrides = new Map();
  let broadKeywords = new Set();
  const lookupShards = new Map();
  let graphPromise = null;
  let tagsPromise = null;
  let detailsPromise = null;
  let initialDetailsPromise = null;
  let presetDetailsPromise = null;
  let aliasToGroup = new Map();
  let typeAliases = new Map();
  let topics = new Map();
  let ambiguous = new Map();

function normalize(s) {
  return String(s || '').normalize('NFKC').toLowerCase();
}


function parseQuery(raw) {
  const tokens = normalize(raw).trim().split(/\s+/).filter(Boolean)
    .map(t => t.replace(/^[「『“"'（(【\[]+|[」』”"'）)】\]]+$/g, ''))
    .filter(Boolean);
  const types = new Set();
  const ipGroups = new Set();
  const keywords = [];
  const narrowTokens = [];
  const expansions = [];
  const notices = [];
  const suggestions = [];
  const seen = new Set();

  let i = 0;
  while (i < tokens.length) {
    // Match the longest contiguous known IP alias, so names like
    // "Blue Lock" and "Final Fantasy XIV" work as one query token.
    let phraseMatch = null;
    for (let j = tokens.length - 1; j > i; j--) {
      const phrase = tokens.slice(i, j + 1).join(' ');
      const group = aliasToGroup.get(phrase);
      if (group) {
        phraseMatch = { group, end: j, from: phrase };
        break;
      }
    }
    if (phraseMatch) {
      const phraseNorm = normalize(phraseMatch.from);
      if (phraseMatch.group.smallTags?.has(phraseNorm)) {
        if (!seen.has(phraseNorm)) {
          seen.add(phraseNorm);
          keywords.push(phraseMatch.from);
          expansions.push({ kind: '标签', from: phraseMatch.from, to: phraseMatch.from });
        }
      } else if (!ipGroups.has(phraseMatch.group)) {
        ipGroups.add(phraseMatch.group);
        expansions.push({ kind: 'IP', from: phraseMatch.from, to: phraseMatch.group.canonical });
      }
      i = phraseMatch.end + 1;
      continue;
    }

    const token = tokens[i];
    i += 1;
    if (!token || seen.has(token)) continue;
    seen.add(token);

    if (broadKeywords.has(token)) {
      keywords.push(token);
      expansions.push({ kind: '关键词', from: token, to: token });
      continue;
    }
    if (roleOverrides.has(token)) {
      const entry = roleOverrides.get(token);
      const keys = (entry && entry.keys) || [token];
      narrowTokens.push(keys);
      expansions.push({ kind: '角色/CP', from: token, to: (entry && entry.label) || token });
      continue;
    }
    if (typeAliases.has(token)) {
      for (const t of typeAliases.get(token)) types.add(t);
      expansions.push({ kind: '品类', from: token, to: typeAliases.get(token).join(' / ') });
      continue;
    }
    if (topics.has(token)) {
      const topic = topics.get(token);
      keywords.push(topic.value);
      expansions.push({ kind: '题材', from: token, to: topic.value });
      if (topic.notice) notices.push(topic.notice);
      continue;
    }
    if (ambiguous.has(token)) {
      keywords.push(token);
      suggestions.push(...ambiguous.get(token));
      continue;
    }
    if (aliasToGroup.has(token)) {
      const g = aliasToGroup.get(token);
      if (g.smallTags?.has(token)) {
        keywords.push(token);
        expansions.push({ kind: '标签', from: token, to: token });
      } else if (!ipGroups.has(g)) {
        ipGroups.add(g);
        expansions.push({ kind: 'IP', from: token, to: g.canonical });
      }
      continue;
    }
    // Price filters are not part of the current public snapshot fields. Ignore
    // explicit price-only tokens instead of turning the whole query into 0 hits.
    if (/^\d+(?:\.\d+)?(?:元|块|米)?(?:内|以内|以下)$/.test(token) ||
        /^(?:预算|价格|价位)\d+(?:\.\d+)?(?:元|块|米)?(?:内|以内|以下)?$/.test(token) ||
        /^[¥￥]\d+(?:\.\d+)?(?:内|以内|以下)?$/.test(token)) {
      notices.push(`价格条件“${token}”暂未支持，已忽略（当前快照未包含价格字段）。`);
      continue;
    }
    keywords.push(token);
  }
  return { types, ipGroups, narrowTokens, keywords, expansions, notices, suggestions };
}

function parseExactQuery(rawQuery) {
  const text = normalize(rawQuery).trim();
  return {
    types: new Set(),
    ipGroups: new Set(),
    narrowTokens: [],
    keywords: text ? [text] : [],
    expansions: text ? [{ kind: '精确', from: text, to: text }] : [],
    notices: [],
    suggestions: [],
  };
}

function itemMatches(it, parsed, day) {
  if (day && day !== 'all' && !(it.days || []).includes(day)) return false;
  if (parsed.types.size && !parsed.types.has(it.type)) return false;
  for (const g of parsed.ipGroups) {
    let ok = false;
    // Require exact IP/tag membership. Substring matching against titles or
    // longer labels caused cross-franchise collisions (影山 in 影山茂夫, 日向
    // in 日向创, short generic aliases inside unrelated names/titles).
    const names = g.names || g.searchNames;
    const keys = it._subjectKeys || new Set();
    for (const name of names) {
      if (keys.has(name)) { ok = true; break; }
    }
    if (!ok) return false;
  }
  for (const alternatives of parsed.narrowTokens || []) {
    if (!alternatives.some(k => it._subjectKeys.has(k))) return false;
  }
  for (const kw of parsed.keywords) {
    if (!it._text.includes(kw)) return false;
  }
  return true;
}

function publicItem(it) {
  return {
    id: it.id, name: it.name, ip: it.ip, tags: it.tags, type: it.type,
    sell_status: it.sell_status, days: it.days, events: it.events,
    circle: it.circle, circle_id: it.circle_id || null, circle_logo: it.circle_logo || '',
    authors: it.authors,
    author_details: (it.author_details || []).map(a => ({
      id: a.id, name: a.name, faceUrl: a.faceUrl
    })),
    hot_count: it.hot_count, coverUrl: it.coverUrl, sourceUrl: it.sourceUrl
  };
}

function makeExclusion(raw) {
  let values = [];
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) values = parsed;
  } catch (_) {}
  const exact = new Set(values.map(v => normalize(v).trim()).filter(Boolean));
  const groups = [...exact].map(token => aliasToGroup.get(token)).filter(Boolean);
  return it => {
    if (!exact.size) return false;
    const keys = it._subjectKeys || new Set();
    for (const key of keys) if (exact.has(key)) return true;
    for (const g of groups) for (const name of (g.names || [])) if (keys.has(name)) return true;
    return false;
  };
}

async function runSearch(rawQuery, eventKey, day, page, pageSize, exact = false, excludeRaw = '') {
  const parsed = exact ? parseExactQuery(rawQuery) : parseQuery(rawQuery);
  const isExcluded = makeExclusion(excludeRaw);
  const event = eventMeta.find(e => e.key === eventKey);
  const eventItems = await loadSearchIndex();
  const matched = [];
  for (const it of eventItems) {
    if (itemMatches(it, parsed, day) && !isExcluded(it)) matched.push(it);
  }
  matched.sort((a, b) => (b.hot_count - a.hot_count) || (a.id - b.id));

  const typeCounts = new Map();
  const ipCounts = new Map();
  for (const it of matched) {
    typeCounts.set(it.type || '未知', (typeCounts.get(it.type || '未知') || 0) + 1);
    const ip = it.ip || '未标注';
    ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
  }
  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = Math.max(0, (page - 1) * pageSize);
  const pageIds = matched.slice(start, start + pageSize).map(it => it.id);
  const pageRecords = await Promise.all(pageIds.map(getRecordById));
  const pageItems = pageRecords.filter(Boolean).map(publicItem);
  return {
    total,
    page,
    pageSize,
    totalPages,
    event: eventKey,
    eventLabel: event?.label || eventKey,
    upcoming: !!event?.upcoming,
    preliminary: !!event?.preliminary,
    day,
    dayLabel: day === 'all' ? '全部展品' : (event?.dayLabels?.get(day) || day),
    parsed: {
      ip: [...parsed.ipGroups].map(g => g.canonical),
      roles: parsed.narrowTokens || [],
      types: [...parsed.types],
      keywords: [...parsed.keywords],
      expansions: parsed.expansions,
      notice: [...new Set(parsed.notices)],
      suggestions: parsed.suggestions,
      rawQuery,
    },
    facets: {
      types: [...typeCounts.entries()].sort((a, b) => b[1] - a[1]),
      ips: [...ipCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14),
    },
    items: pageItems,
  };
}


  async function gzLines(pathOrPaths, onLine) {
    const paths = Array.isArray(pathOrPaths) ? pathOrPaths : [pathOrPaths];
    const buffers = [];
    for (const path of paths) {
      const res = await realFetch(path + '?v=202612261029');
      if (!res.ok) throw new Error('数据读取失败 HTTP ' + res.status);
      buffers.push(new Uint8Array(await res.arrayBuffer()));
    }
    const joined = new Uint8Array(buffers.reduce((n, b) => n + b.length, 0));
    let offset = 0;
    for (const b of buffers) { joined.set(b, offset); offset += b.length; }
    const reader = new Blob([joined]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const dec = new TextDecoder('utf-8');
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let at;
      while ((at = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, at).trim();
        buf = buf.slice(at + 1);
        if (line) onLine(line);
      }
    }
    buf += dec.decode();
    if (buf.trim()) onLine(buf.trim());
  }

  async function loadIndex() {
    if (!indexPromise) indexPromise = (async () => {
      const res = await realFetch(DATA_BASE + '/index-maps.json?v=202612261029');
      if (!res.ok) throw new Error('索引读取失败');
      const d = await res.json();
      for (const [k, v] of Object.entries(d.aliases || {})) {
        aliasToGroup.set(k, { canonical: v.canonical, names: new Set(v.names || []), searchNames: new Set(v.searchNames || v.names || []), smallTags: new Set(v.smallTags || []) });
      }
      typeAliases = new Map(Object.entries(d.typeAliases || {}));
      topics = new Map(Object.entries(d.topics || {}));
      ambiguous = new Map(Object.entries(d.ambiguous || {}));
      try {
        const rr = await realFetch(DATA_BASE + '/role-overrides.json?v=202612261029');
        if (rr.ok) roleOverrides = new Map(Object.entries(await rr.json()));
      } catch (_) {}
      try {
        const so = await realFetch(DATA_BASE + '/search-overrides.json?v=202612261029');
        if (so.ok) broadKeywords = new Set((await so.json()).broadKeywords || []);
      } catch (_) {}
      return d;
    })().catch(err => { indexPromise = null; throw err; });
    return indexPromise;
  }

  async function loadMeta() {
    if (!metaCache) {
      const res = await realFetch(DATA_BASE + '/meta.json?v=202612261029');
      if (!res.ok) throw new Error('元数据读取失败');
      metaCache = await res.json();
      eventMeta = (metaCache.events || []).map(e => ({ ...e, dayLabels: new Map((e.days || []).map(d => [d.name, d.label])) }));
    }
    return metaCache;
  }

  async function loadRecords() {
    if (recordsPromise) return recordsPromise;
    recordsPromise = (async () => {
      await Promise.all([loadIndex(), loadMeta()]);
      const arr = [];
      await gzLines([DATA_BASE + '/records.jsonl.gz.part00',DATA_BASE + '/records.jsonl.gz.part01',DATA_BASE + '/records.jsonl.gz.part02',DATA_BASE + '/records.jsonl.gz.part03',DATA_BASE + '/records.jsonl.gz.part04'], line => {
        const it = JSON.parse(line);
        it.eventKey = 'cp33'; it.eventLabel = 'CP33';
        arr.push(it);
      });
      let idx = 0;
      await gzLines([DATA_BASE + '/search.jsonl.gz.part00',DATA_BASE + '/search.jsonl.gz.part01',DATA_BASE + '/search.jsonl.gz.part02',DATA_BASE + '/search.jsonl.gz.part03'], line => {
        const pair = JSON.parse(line);
        if (arr[idx]) arr[idx]._text = pair[1] || '';
        idx += 1;
      });
      for (const it of arr) {
        // Keep literal keyword search broad, but for IP/character/CP alias
        // expansion ignore circle/stall names (e.g. a circle called
        // "邦邦硬关系委员会" must not make an unrelated item a BanG Dream hit).
        const drop = new Set([it.circle, ...(it.events || []).flatMap(e => [e.circle_name, e.position_name])]
          .map(v => normalize(v)).filter(v => v.length >= 2));
        let core = it._text || '';
        for (const s of [...drop].sort((a, b) => b.length - a.length)) core = core.split(s).join(' ');
        it._coreText = core;
        it._identityText = normalize([
          it.name, it.ip, ...(it.tags || []), it.type, it.sell_status,
          ...(it.days || []), ...(it.events || []).map(e => e.event_name),
        ].filter(Boolean).join(' '));
        it._subjectKeys = new Set([it.ip, ...(it.tags || [])]
          .map(v => normalize(v).trim()).filter(Boolean));
      }
      records = arr; itemsByEvent.set('cp33', arr);
      return arr;
    })().catch(err => { recordsPromise = null; throw err; });
    return recordsPromise;
  }

  async function loadSearchIndex() {
    if (searchPromise) return searchPromise;
    searchPromise = (async () => {
      await Promise.all([loadIndex(), loadMeta()]);
      const arr = [];
      await gzLines([DATA_BASE + '/search.jsonl.gz.part00',DATA_BASE + '/search.jsonl.gz.part01',DATA_BASE + '/search.jsonl.gz.part02',DATA_BASE + '/search.jsonl.gz.part03'], line => {
        const row = JSON.parse(line);
        const it = {
          id: row[0], _text: row[1] || '', type: row[2] || '', ip: row[3] || '',
          tags: row[4] || [], hot_count: row[5] || 0,
        };
        it._subjectKeys = new Set([it.ip, ...it.tags].map(v => normalize(v).trim()).filter(Boolean));
        arr.push(it);
      });
      return arr;
    })().catch(err => { searchPromise = null; throw err; });
    return searchPromise;
  }

  async function getRecordById(id) {
    const shard = ((Number(id) % 256) + 256) % 256;
    if (!lookupShards.has(shard)) {
      const pending = (async () => {
        const map = new Map();
        const name = '/lookup/rec-' + String(shard).padStart(3, '0') + '.jsonl.gz';
        await gzLines(DATA_BASE + name, line => {
          const it = JSON.parse(line);
          map.set(Number(it.id), it);
        });
        return map;
      })();
      lookupShards.set(shard, pending);
      pending.catch(() => lookupShards.delete(shard));
    }
    return (await lookupShards.get(shard)).get(Number(id));
  }

  async function loadDetails() {
    if (!detailsPromise) detailsPromise = (async () => {
      const m = new Map();
      await gzLines([DATA_BASE + '/details.jsonl.gz.part00',DATA_BASE + '/details.jsonl.gz.part01',DATA_BASE + '/details.jsonl.gz.part02'], line => {
        const pair = JSON.parse(line); m.set(Number(pair[0]), pair[1] || '');
      });
      return m;
    })();
    return detailsPromise;
  }

  async function loadInitialDetails() {
    if (!initialDetailsPromise) initialDetailsPromise = (async () => {
      const res = await realFetch(DATA_BASE + '/initial-details.json?v=202612261029');
      if (!res.ok) return {};
      return res.json();
    })();
    return initialDetailsPromise;
  }

  async function loadPresetDetails() {
    if (!presetDetailsPromise) presetDetailsPromise = (async () => {
      const res = await realFetch(DATA_BASE + '/preset-details.json?v=202612261029');
      if (!res.ok) return {};
      return res.json();
    })();
    return presetDetailsPromise;
  }

  async function graphData() {
    if (!graphPromise) graphPromise = (async () => {
      const res = await realFetch(DATA_BASE + '/graph.json?v=202612261029'); if (!res.ok) throw new Error('图谱读取失败');
      return res.json();
    })();
    return graphPromise;
  }

  async function tagsData() {
    if (!tagsPromise) tagsPromise = (async () => {
      const res = await realFetch(DATA_BASE + '/tags.json?v=202612261029'); if (!res.ok) throw new Error('标签读取失败');
      return res.json();
    })();
    return tagsPromise;
  }

  function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }

  function csvCell(v) { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }

  async function exportCsv(rawQuery, eventKey = 'cp33', day = 'all', excludeRaw = '') {
    const arr = await loadRecords();
    const parsed = parseQuery(rawQuery || '');
    const isExcluded = makeExclusion(excludeRaw);
    const matched = arr.filter(it => itemMatches(it, parsed, day) && !isExcluded(it));
    matched.sort((a, b) => (b.hot_count - a.hot_count) || (a.id - b.id));
    const details = await loadDetails();
    const header = ['漫展', '展品ID', '名称', '原作', '标签', '展品简介', '类型', '状态', '场次', '社团', '作者', '摊位', '热度', '封面', '原页链接', '检索词', '检索解释'];
    const exp = parsed.expansions.map(e => `${e.from}→${e.to}`).join('；');
    const rows = [header];
    for (const it of matched) rows.push([it.eventLabel, it.id, it.name, it.ip, (it.tags || []).join('|'), details.get(it.id) || '', it.type, it.sell_status, (it.days || []).join('|'), it.circle, (it.authors || []).join('|'), (it.events || []).map(e => e.position || e.position_name || '').filter(Boolean).join('|'), it.hot_count, it.coverUrl, it.sourceUrl, rawQuery || '', exp]);
    const blob = new Blob(['\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `cp33_search_${Date.now()}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function dispatch(url) {
    const u = new URL(url, location.origin); const p = u.pathname; const q = u.searchParams;
    if (p === '/api/health') return json({ ok: true, items: 118976, events: 1, mode: 'static-cp33' });
    if (p === '/api/meta') return json(await loadMeta());
    if (p === '/api/graph') return json(await graphData());
    if (p === '/api/tags') {
      const tags = await tagsData(); const norm = normalize(q.get('q') || ''); const kind = q.get('kind') || ''; const limit = Math.min(200, Math.max(1, Number(q.get('limit') || 50))); const offset = Math.max(0, Number(q.get('offset') || 0));
      const matched = (tags.tags || []).filter(t => (!norm || normalize(t.name).includes(norm)) && (!kind || t.kind === kind));
      const kinds = {}; for (const t of tags.tags || []) kinds[t.kind] = (kinds[t.kind] || 0) + 1;
      return json({ total: matched.length, limit, offset, kinds, tags: matched.slice(offset, offset + limit) });
    }
    if (p === '/api/search') {
      const ev = q.get('event') || 'cp33'; if (ev !== 'cp33') return json({ error: 'unknown event' }, 400);
      const page = Math.max(1, Number(q.get('page') || 1)); const pageSize = Math.min(48, Math.max(1, Number(q.get('pageSize') || 12))); const day = q.get('day') || 'all'; const exact = q.get('exact') === '1';
      const excludeRaw = q.get('exclude') || (q.get('excludeState') === '1' && Array.isArray(window.__CPP_EXCLUDED__) ? JSON.stringify(window.__CPP_EXCLUDED__) : '');
      if (!q.get('q') && day === 'all' && page <= 100 && pageSize === 12 && !exact && !excludeRaw) {
        const file = page === 1 ? 'initial.json' : `all-page-${String(page).padStart(4, '0')}.json`;
        const preset = await realFetch(DATA_BASE + '/' + file + '?v=202612261029');
        if (!preset.ok) return json({ error: '预生成分页数据读取失败' }, 500);
        return json(await preset.json());
      }
      // parseQuery needs the alias/type/ambiguous maps. On a fresh page the
      // browser index is lazy and may not be loaded yet; without this await
      // the first query is misclassified as a literal keyword while later
      // queries follow the alias-expansion rules.
      await loadIndex();
      return json(await runSearch(q.get('q') || '', ev, day, page, pageSize, exact, excludeRaw));
    }
    if (p === '/api/details') {
      const ids = (q.get('ids') || '').split(',').map(Number).filter(Boolean).slice(0, 48); const intros = {};
      const preset = await loadInitialDetails();
      if (ids.length && ids.every(id => Object.prototype.hasOwnProperty.call(preset, id))) {
        for (const id of ids) intros[id] = preset[id] || '';
        return json({ intros });
      }
      const presetPage = await loadPresetDetails();
      if (ids.length && ids.every(id => Object.prototype.hasOwnProperty.call(presetPage, id))) {
        for (const id of ids) intros[id] = presetPage[id] || '';
        return json({ intros });
      }
      const map = await loadDetails(); for (const id of ids) intros[id] = map.get(id) || '';
      return json({ intros });
    }
    if (p.startsWith('/api/graph/')) return json({ error: '公开只读版本，不开放图谱编辑' }, 403);
    return realFetch('/' + p.replace(/^\/+/, ''), { method: 'GET' });
  }

  window.fetch = function(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.startsWith('/api/') || url.startsWith(location.origin + '/api/')) {
      return dispatch(url).catch(err => json({ error: String(err && err.message || err) }, 500));
    }
    return realFetch(input, init);
  };
  window.CPPStaticApi = {
    loadRecords, loadDetails, exportCsv, loadIndex,
    isPresetPage(q, event, day, page) { return String(q || '').trim() === '' && event === 'cp33' && day === 'all' && page >= 1 && page <= 100; },
  };
})();

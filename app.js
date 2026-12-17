/**
 * Evolution showcase — 按结果类型分组；来源、原因、沉淀。
 * 默认只展示有裁决的进化；no-op / skip 收在研究日志开关里。
 */
(function () {
  const OUTCOME_ORDER = ['success', 'failure', 'no-op', 'skip', 'superseded'];
  const OUTCOME_LABELS = {
    success: '成功',
    failure: '失败',
    'no-op': '未采纳',
    skip: '无改动跳过',
    superseded: '已取代',
    _other: '其他'
  };
  const STALE_DAYS = 14;
  const DECIDED_OUTCOMES = ['success','failure','superseded'];

  /** 与 build 产物一致；兼容历史/别名，避免进不了分组 */
  function normalizeOutcome(raw) {
    const s = raw == null ? '' : String(raw).trim();
    if (!s) return '_other';
    if (OUTCOME_ORDER.includes(s)) return s;
    const compact = s.toLowerCase().replace(/_/g, '-');
    if (OUTCOME_ORDER.includes(compact)) return compact;
    const aliases = {
      noop: 'no-op',
      'no-op': 'no-op',
      skipped: 'skip',
      supersede: 'superseded',
      replaced: 'superseded'
    };
    if (aliases[compact]) return aliases[compact];
    return '_other';
  }

  function filterItems(items, showResearchLog) {
    const list = Array.isArray(items) ? items.slice() : [];
    if (showResearchLog) return list;
    return list.filter((item) =>
      DECIDED_OUTCOMES.includes(normalizeOutcome(item && item.outcome))
    );
  }

  function isDataStale(generatedAt, now = new Date()) {
    if (generatedAt == null) return false;
    const s = String(generatedAt).trim();
    if (!s) return false;
    const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(s)
      ? Date.parse(s + 'T00:00:00.000Z')
      : Date.parse(s);
    if (Number.isNaN(timestamp)) return false;
    const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
    if (Number.isNaN(nowMs)) return false;
    return timestamp < nowMs - STALE_DAYS * 86400000;
  }

  function describeDataAge(generatedAt, now = new Date()) {
    const generatedAtText = generatedAt == null ? '' : String(generatedAt);
    const stale = isDataStale(generatedAt, now);
    const bannerText = stale
      ? `数据过期：生成于 ${generatedAtText}（超过${STALE_DAYS}天）`
      : '';
    return { generatedAtText, stale, bannerText };
  }

  function anchorId(item) {
    if (!item || item.id == null || item.id === '') return '';
    return `ev-${item.id}`;
  }

  /** 组内排序：优先 dateUtc，否则从 id 前缀 YYYY-MM-DD 推断 */
  function itemSortKey(item) {
    const iso = item.dateUtc;
    if (iso) {
      const t = Date.parse(iso);
      if (!Number.isNaN(t)) return t;
    }
    const id = item.id || '';
    const m = id.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) {
      const t = Date.parse(`${m[1]}T23:59:59.999Z`);
      if (!Number.isNaN(t)) return t;
    }
    return 0;
  }

  function sortGroupByDateDesc(items) {
    return items.slice().sort((a, b) => itemSortKey(b) - itemSortKey(a));
  }

  function getSelectedOutcomes() {
    const host = document.getElementById('outcomeFilters');
    if (!host) return new Set([...OUTCOME_ORDER, '_other']);
    const s = new Set();
    for (const cb of host.querySelectorAll('input[type="checkbox"]')) {
      if (cb.checked && cb.dataset.outcome) s.add(cb.dataset.outcome);
    }
    return s;
  }

  function isResearchLogOn() {
    try {
      if (typeof document === 'undefined' || !document.getElementById) return false;
      const toggle = document.getElementById('researchLogToggle');
      return !!(toggle && toggle.checked);
    } catch (_) {
      return false;
    }
  }

  function setResearchOutcomes(checked) {
    const host = document.getElementById('outcomeFilters');
    if (!host) return;
    host.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      if (cb.dataset.outcome === 'no-op' || cb.dataset.outcome === 'skip') {
        cb.checked = !!checked;
      }
    });
  }

  function wireOutcomeFilters() {
    const host = document.getElementById('outcomeFilters');
    const allBtn = document.getElementById('filterAll');
    const noneBtn = document.getElementById('filterNone');
    if (!host) return;
    host.innerHTML = '';
    for (const key of [...OUTCOME_ORDER, '_other']) {
      const safeId = `filter-${key.replace(/[^a-z0-9]/gi, '-')}`;
      const lab = document.createElement('label');
      lab.className = 'filter-chip';
      lab.htmlFor = safeId;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = safeId;
      cb.dataset.outcome = key;
      cb.checked = DECIDED_OUTCOMES.includes(key);
      cb.addEventListener('change', () => renderList());
      const span = document.createElement('span');
      span.textContent = OUTCOME_LABELS[key] || key;
      lab.appendChild(cb);
      lab.appendChild(span);
      host.appendChild(lab);
    }
    if (allBtn) {
      allBtn.onclick = () => {
        host.querySelectorAll('input[type="checkbox"]').forEach((c) => {
          c.checked = true;
        });
        renderList();
      };
    }
    if (noneBtn) {
      noneBtn.onclick = () => {
        host.querySelectorAll('input[type="checkbox"]').forEach((c) => {
          c.checked = false;
        });
        renderList();
      };
    }
  }

  function wireResearchLogToggle() {
    const toggle = document.getElementById('researchLogToggle');
    if (!toggle) return;
    toggle.addEventListener('change', () => {
      setResearchOutcomes(toggle.checked);
      renderList();
    });
  }

  /** @type {{ q: HTMLInputElement | null, groupedRecords: HTMLElement | null, listCount: HTMLElement | null, loadError: HTMLElement | null }} */
  let els = {
    q: null,
    groupedRecords: null,
    listCount: null,
    loadError: null
  };

  function bindEls() {
    els = {
      q: document.getElementById('q'),
      groupedRecords: document.getElementById('groupedRecords'),
      listCount: document.getElementById('listCount'),
      loadError: document.getElementById('loadError')
    };
    return els;
  }

  let rawItems = [];

  function filterByTitle(list) {
    const qv = (els.q && els.q.value ? els.q.value : '').trim().toLowerCase();
    if (!qv) return list;
    return list.filter((i) => (i.title || '').toLowerCase().includes(qv));
  }

  function groupByOutcome(items) {
    const map = new Map();
    for (const key of OUTCOME_ORDER) {
      map.set(key, []);
    }
    map.set('_other', []);
    for (const item of items) {
      const k = normalizeOutcome(item.outcome);
      map.get(k).push(item);
    }
    if (map.get('_other').length === 0) {
      map.delete('_other');
    }
    return map;
  }

  /** UTC 日历日 YYYY-MM-DD，无有效日期时返回空串 */
  function utcDayKey(dateUtc) {
    if (!dateUtc || typeof dateUtc !== 'string') return '';
    const d = new Date(dateUtc);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  function appendDayDivider(ul, dayKey) {
    const li = document.createElement('li');
    li.className = 'day-divider';
    li.setAttribute('role', 'presentation');
    const time = document.createElement('time');
    if (dayKey) time.dateTime = dayKey;
    time.textContent = dayKey ? dayKey.replace(/-/g, '·') : '日期未知';
    li.appendChild(time);
    ul.appendChild(li);
  }

  function addReasonBlock(container, label, text, d) {
    if (!text || !String(text).trim()) return;
    const wrap = d.createElement('div');
    wrap.className = 'reason-block';
    const lb = d.createElement('span');
    lb.className = 'reason-label';
    lb.textContent = label;
    const p = d.createElement('p');
    p.className = 'reason-text';
    p.textContent = text;
    wrap.appendChild(lb);
    wrap.appendChild(p);
    container.appendChild(wrap);
  }

  function copyAnchorHref(id) {
    let text = `#${id}`;
    try {
      if (typeof location !== 'undefined' && location && typeof location.href === 'string' && location.href) {
        text = `${String(location.href).split('#')[0]}#${id}`;
      }
    } catch (_) {
      /* location 不可用 */
    }
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        const pending = navigator.clipboard.writeText(text);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      }
    } catch (_) {
      /* clipboard 不可用 */
    }
  }

  function appendAnchorControls(li, row, item, d) {
    if (!item || item.id == null || item.id === '') return;
    const id = anchorId(item);
    li.id = id;
    const link = d.createElement('a');
    link.className = 'anchor-link';
    link.setAttribute('href', `#${id}`);
    link.textContent = '#';
    link.setAttribute('aria-label', `锚点 ${id}`);
    const copyBtn = d.createElement('button');
    copyBtn.type = 'button';
    copyBtn.setAttribute('type', 'button');
    copyBtn.className = 'anchor-copy';
    copyBtn.textContent = '复制锚点';
    copyBtn.addEventListener('click', () => {
      try {
        copyAnchorHref(id);
      } catch (_) {}
    });
    row.appendChild(link);
    row.appendChild(copyBtn);
  }

  function renderCard(item, doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || typeof d.createElement !== 'function') {
      throw new Error('renderCard requires a document');
    }
    const li = d.createElement('li');
    li.className = 'record-item';

    const article = d.createElement('article');
    article.className = 'record-article';

    const row = d.createElement('div');
    row.className = 'record-head';
    if (item.skipTag) {
      const tag = d.createElement('span');
      tag.className = 'skip-tag';
      tag.title = '研究门控标签';
      tag.textContent = item.skipTag;
      row.appendChild(tag);
    }
    const h3 = d.createElement('h3');
    h3.className = 'record-title';
    h3.textContent = item.title || item.id || '（无标题）';
    row.appendChild(h3);
    appendAnchorControls(li, row, item, d);

    const sourceP = d.createElement('p');
    sourceP.className = 'record-source';
    if (item.sourceUrl) {
      const a = d.createElement('a');
      a.href = item.sourceUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = item.sourceUrl;
      sourceP.appendChild(d.createTextNode('来源 · '));
      sourceP.appendChild(a);
    } else {
      sourceP.textContent = '来源 · （无外链）';
    }

    let commitP = null;
    if (item.mergeCommit) {
      commitP = d.createElement('p');
      commitP.className = 'record-commit';
      commitP.appendChild(d.createTextNode('主仓合并提交 · '));
      if (item.commitUrl) {
        const ca = d.createElement('a');
        ca.href = item.commitUrl;
        ca.target = '_blank';
        ca.rel = 'noopener noreferrer';
        ca.title = item.mergeCommit;
        ca.textContent =
          item.mergeCommit.length > 7 ? `${item.mergeCommit.slice(0, 7)}…` : item.mergeCommit;
        commitP.appendChild(ca);
      } else {
        const code = d.createElement('code');
        code.className = 'commit-sha';
        code.textContent = item.mergeCommit;
        commitP.appendChild(code);
        commitP.appendChild(d.createTextNode('（构建未配置 GitHub 仓库，无跳转）'));
      }
    }

    const reasons = d.createElement('div');
    reasons.className = 'record-reasons';
    addReasonBlock(reasons, '为何继续演进（研究）', item.reasonChosen, d);
    addReasonBlock(reasons, '为何未采纳 / 跳过', item.reasonSkipped, d);
    addReasonBlock(reasons, '失败原因', item.reasonFailed, d);

    article.appendChild(row);
    article.appendChild(sourceP);
    if (commitP) article.appendChild(commitP);
    article.appendChild(reasons);

    if (item.summary && String(item.summary).trim()) {
      const dep = d.createElement('div');
      dep.className = 'record-deposit';
      const depositLabel = d.createElement('span');
      depositLabel.className = 'deposit-label';
      depositLabel.textContent = '沉淀 / 落地摘要';
      const depositText = d.createElement('p');
      depositText.className = 'deposit-text';
      depositText.textContent = item.summary;
      dep.appendChild(depositLabel);
      dep.appendChild(depositText);
      article.appendChild(dep);
    }

    li.appendChild(article);
    return li;
  }

  function renderDataAge(generatedAt, now = new Date(), doc) {
    const age = describeDataAge(generatedAt, now);
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (d && typeof d.getElementById === 'function') {
      const genEl = d.getElementById('dataGeneratedAt');
      if (genEl) {
        genEl.textContent = age.generatedAtText ? `生成于 ${age.generatedAtText}` : '';
      }
      const banner = d.getElementById('staleBanner');
      if (banner) {
        if (age.stale) {
          banner.hidden = false;
          banner.textContent = age.bannerText;
        } else {
          banner.hidden = true;
          banner.textContent = '';
        }
      }
    }
    return age;
  }

  function renderList() {
    if (!els.groupedRecords || !els.listCount) return;
    const showResearchLog = isResearchLogOn();
    const scoped = filterItems(rawItems, showResearchLog);
    const selected = getSelectedOutcomes();
    if (selected.size === 0) {
      els.groupedRecords.innerHTML = '';
      els.listCount.textContent = '请至少勾选一种结果类型';
      return;
    }

    const items = filterByTitle(scoped);
    const groups = groupByOutcome(items);
    els.groupedRecords.innerHTML = '';

    const parts = [];
    let total = 0;
    const displayOrder = [...OUTCOME_ORDER, '_other'];

    for (const key of displayOrder) {
      if (!selected.has(key)) continue;
      let groupItems = groups.get(key);
      if (!groupItems || groupItems.length === 0) continue;
      groupItems = sortGroupByDateDesc(groupItems);
      total += groupItems.length;

      const section = document.createElement('section');
      section.className = 'outcome-group';
      section.id = `outcome-${key.replace(/[^a-z0-9-]/gi, '-')}`;

      const h2 = document.createElement('h2');
      h2.className = 'outcome-group-title';
      const label = OUTCOME_LABELS[key] || key;
      h2.textContent = `${label} · ${groupItems.length}`;

      const ul = document.createElement('ul');
      ul.className = 'record-list';
      let prevDay = null;
      for (const item of groupItems) {
        const dk = utcDayKey(item.dateUtc);
        if (dk !== prevDay) {
          appendDayDivider(ul, dk);
          prevDay = dk;
        }
        ul.appendChild(renderCard(item));
      }

      section.appendChild(h2);
      section.appendChild(ul);
      els.groupedRecords.appendChild(section);
      parts.push(`${label} ${groupItems.length}`);
    }

    if (total === 0) {
      els.listCount.textContent = items.length === 0 && rawItems.length > 0 ? '无匹配' : '暂无数据';
    } else {
      els.listCount.textContent = `共 ${total} 条 · ${parts.join('，')}`;
    }
  }

  function showError(msg) {
    const el = els.loadError || document.getElementById('loadError');
    if (el) {
      el.hidden = false;
      el.textContent = msg;
    } else {
      console.error(msg);
    }
  }

  function readLocationHash() {
    try {
      if (typeof location === 'undefined' || !location) return '';
      return String(location.hash || '');
    } catch (_) {
      return '';
    }
  }

  function findHashedItem() {
    const hash = readLocationHash();
    if (!hash.startsWith('#ev-')) return null;
    const rawId = hash.slice(4);
    let id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch (_) {}
    return (
      rawItems.find((item) => item && (String(item.id) === id || String(item.id) === rawId)) ||
      null
    );
  }

  function revealHashTarget() {
    try {
      const item = findHashedItem();
      if (!item) return;
      if (DECIDED_OUTCOMES.includes(normalizeOutcome(item.outcome))) return;
      const toggle = document.getElementById('researchLogToggle');
      if (toggle) toggle.checked = true;
      setResearchOutcomes(true);
      const outcome = normalizeOutcome(item.outcome);
      if (outcome === '_other') {
        const host = document.getElementById('outcomeFilters');
        if (host) {
          host.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
            if (cb.dataset.outcome === '_other') cb.checked = true;
          });
        }
      }
    } catch (_) {}
  }

  function scrollToHashTarget() {
    try {
      const hash = readLocationHash();
      if (!hash.startsWith('#ev-')) return;
      const raw = hash.slice(1);
      let id = raw;
      try {
        id = decodeURIComponent(raw);
      } catch (_) {}
      const el = (id && document.getElementById(id)) || document.getElementById(raw);
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView();
    } catch (_) {}
  }

  async function init() {
    bindEls();
    if (!els.groupedRecords || !els.listCount) {
      showError(
        '页面缺少 #groupedRecords / #listCount，请与 evolution-showcase/static/index.html 一并部署。'
      );
      return;
    }
    try {
      const res = await fetch('data/evolution.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      rawItems = Array.isArray(data.items) ? data.items : [];

      wireOutcomeFilters();
      wireResearchLogToggle();
      if (els.q) els.q.oninput = () => renderList();
      revealHashTarget();
      setResearchOutcomes(isResearchLogOn());
      renderDataAge(data && data.generatedAt);
      renderList();
      scrollToHashTarget();
      if (els.loadError) els.loadError.hidden = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      showError(`无法加载或渲染 data/evolution.json：${msg}`);
    }
  }

  function start() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  const api = {
    STALE_DAYS,
    DECIDED_OUTCOMES,
    normalizeOutcome,
    filterItems,
    isDataStale,
    describeDataAge,
    anchorId,
    renderCard,
    renderDataAge
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  if (typeof document === "undefined") return;

  start();
})();

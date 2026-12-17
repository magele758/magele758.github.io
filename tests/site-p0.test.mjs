/**
 * P0：products/ 占位域名、四个产品页未上架、app.js 过滤与数据新鲜度。
 * 只依赖 node: 内置模块。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const productsDir = path.join(root, 'products');

const PRODUCT_INDEXES = [
  'products/pagelens-interpret/index.html',
  'products/pagelens-agent/index.html',
  'products/audiobook/index.html',
  'products/hyper-vibekanban/index.html',
];

const LEGAL_PAGES = ['privacy.html', 'terms.html', 'refund.html'];

function walkFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isJavaScriptType(type) {
  const value = String(type).trim().toLowerCase();
  return (
    value === 'text/javascript' ||
    value === 'application/javascript' ||
    value === 'text/ecmascript' ||
    value === 'application/ecmascript' ||
    value === 'module'
  );
}

/** 第一个内联脚本；跳过带 src 的外链，以及非 JS 的 type。 */
function firstInlineScript(html, rel) {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html))) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeMatch = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (typeMatch && !isJavaScriptType(typeMatch[1])) continue;
    const code = match[2];
    assert.ok(code.trim(), `${rel} inline <script> is empty`);
    return code;
  }
  assert.fail(`${rel} has no inline <script>`);
}

function runProductScript(code, filename) {
  const fetchCalls = [];
  const button = { disabled: false, textContent: '' };
  const statusEl = { textContent: '' };
  const submitListeners = [];
  const form = {
    addEventListener(type, fn) {
      if (String(type).toLowerCase() === 'submit' && typeof fn === 'function') {
        submitListeners.push(fn);
      }
    },
    querySelector(sel) {
      const normalized = String(sel).replace(/\s+/g, '');
      if (normalized === 'button[type="submit"]' || normalized === "button[type='submit']") {
        return button;
      }
      return null;
    },
  };
  const documentMock = {
    getElementById(id) {
      if (id === 'waitlist-form') return form;
      if (id === 'waitlist-status') return statusEl;
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  function fetchMock(...args) {
    fetchCalls.push(args);
    return Promise.resolve({
      ok: false,
      status: 0,
      json() {
        return Promise.resolve({});
      },
      text() {
        return Promise.resolve('');
      },
    });
  }
  const location = {
    search: '',
    origin: 'https://magele758.github.io',
    href: 'https://magele758.github.io/products/x/',
  };
  const sandbox = {
    URL,
    URLSearchParams,
    console,
    document: documentMock,
    fetch: fetchMock,
    window: {
      location,
      document: documentMock,
      fetch: fetchMock,
    },
  };
  vm.runInNewContext(code, sandbox, { filename });
  return { fetchCalls, button, statusEl, submitListeners, form };
}

function productFactsTable(html, rel) {
  const match = html.match(
    /<table\b[^>]*\bclass\s*=\s*(["'])\s*product-facts\s*\1[^>]*>[\s\S]*?<\/table>/i
  );
  assert.ok(match, `${rel} missing <table class="product-facts">`);
  return match[0];
}

function createNode(tag) {
  const node = {
    tag: String(tag),
    id: '',
    className: '',
    textContent: '',
    href: '',
    hidden: false,
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    append(...children) {
      for (const child of children) this.appendChild(child);
    },
    setAttribute(name, value) {
      const key = String(name);
      const val = value == null ? '' : String(value);
      if (key === 'id') this.id = val;
      else if (key === 'class' || key === 'className') this.className = val;
      else if (key === 'href') this.href = val;
      else if (key === 'hidden') this.hidden = val !== 'false' && val !== '0';
      else this[key] = val;
    },
    removeAttribute(name) {
      const key = String(name);
      if (key === 'id') this.id = '';
      else if (key === 'class' || key === 'className') this.className = '';
      else if (key === 'href') this.href = '';
      else if (key === 'hidden') this.hidden = false;
    },
    addEventListener() {},
  };
  node.classList = {
    add(...tokens) {
      const parts = new Set(String(node.className).split(/\s+/).filter(Boolean));
      for (const token of tokens) parts.add(String(token));
      node.className = [...parts].join(' ');
    },
    remove(...tokens) {
      const drop = new Set(tokens.map(String));
      node.className = String(node.className)
        .split(/\s+/)
        .filter((part) => part && !drop.has(part))
        .join(' ');
    },
    contains(token) {
      return String(node.className).split(/\s+/).includes(String(token));
    },
  };
  return node;
}

function createMockDocument() {
  const byId = new Map();
  const documentMock = {
    createElement(tag) {
      return createNode(tag);
    },
    createTextNode(text) {
      const node = createNode('#text');
      node.textContent = text == null ? '' : String(text);
      return node;
    },
    getElementById(id) {
      const key = String(id);
      if (!byId.has(key)) {
        const node = createNode('div');
        node.id = key;
        if (key === 'staleBanner') node.hidden = true;
        byId.set(key, node);
      }
      return byId.get(key);
    },
  };
  documentMock.getElementById('dataGeneratedAt');
  documentMock.getElementById('staleBanner');
  return documentMock;
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  if (!Array.isArray(node.children)) return;
  for (const child of node.children) walk(child, visit);
}

function collectText(node) {
  const parts = [];
  walk(node, (current) => {
    if (current.textContent) parts.push(String(current.textContent));
  });
  return parts.join('\n');
}

function hasClass(node, name) {
  return String(node.className || '')
    .split(/\s+/)
    .includes(name);
}

function outcomeOf(item) {
  return item && typeof item === 'object' ? item.outcome : item;
}

test('products/ 不含 example.com 或 opc-example', () => {
  const files = walkFiles(productsDir).sort();
  assert.ok(files.length > 0, `${productsDir} has no files`);
  const hits = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const found = [];
    if (text.includes('example.com')) found.push('example.com');
    if (text.includes('opc-example')) found.push('opc-example');
    if (found.length) hits.push(`${file}: ${found.join(', ')}`);
  }
  assert.equal(hits.length, 0, `forbidden placeholder host:\n${hits.join('\n')}`);
});

for (const rel of PRODUCT_INDEXES) {
  test(`产品页 ${rel}`, async () => {
    const abs = path.join(root, rel);
    const html = fs.readFileSync(abs, 'utf8');
    assert.ok(html.includes('"apiBase":""'), `${rel} missing "apiBase":""`);
    assert.equal(
      html.includes('/api/v1/waitlist/join'),
      false,
      `${rel} must not contain /api/v1/waitlist/join`
    );

    const table = productFactsTable(html, rel);
    const trCount = (table.match(/<tr\b/gi) || []).length;
    assert.equal(trCount, 6, `${rel} product-facts has ${trCount} <tr>, expected 6`);
    assert.match(
      table,
      /href\s*=\s*["']https:\/\/github\.com\/magele758\//,
      `${rel} table missing https://github.com/magele758/ link`
    );
    assert.ok(table.includes('尚未商业上架'), `${rel} table missing 尚未商业上架`);
    if (rel.includes('/audiobook/')) {
      assert.ok(table.includes('未标许可证'), `${rel} audiobook must not claim a license it does not have`);
    } else {
      assert.ok(table.includes('开源（Apache-2.0）'), `${rel} table missing Apache-2.0`);
    }
    assert.ok(table.includes('2026-12-18'), `${rel} table missing date 2026-12-18`);

    const dir = path.dirname(abs);
    for (const name of LEGAL_PAGES) {
      const href = `./${name}`;
      assert.ok(
        table.includes(`href="${href}"`) || table.includes(`href='${href}'`),
        `${rel} table missing href="${href}"`
      );
      const target = path.join(dir, name);
      assert.ok(isFile(target), `${rel} missing sibling file ${target}`);
    }

    const ran = runProductScript(firstInlineScript(html, rel), rel);
    assert.equal(ran.statusEl.textContent, '尚未开放名单', `${rel} waitlist status`);
    assert.equal(ran.button.disabled, true, `${rel} submit button disabled`);
    assert.equal(ran.fetchCalls.length, 0, `${rel} fetch count after init`);

    const handlers = ran.submitListeners.slice();
    if (typeof ran.form.onsubmit === 'function' && !handlers.includes(ran.form.onsubmit)) {
      handlers.push(ran.form.onsubmit);
    }
    for (const fn of handlers) {
      const ev = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      const ret = fn.call(ran.form, ev);
      if (ret && typeof ret.then === 'function') await ret;
    }
    await Promise.resolve();
    assert.equal(ran.fetchCalls.length, 0, `${rel} fetch count after submit`);
  });
}

test('app.js 过滤、新鲜度、锚点与首页研究日志', () => {
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const inputTags = indexHtml.match(/<input\b[^>]*>/gi) || [];
  const toggle = inputTags.find((tag) => /\bid\s*=\s*["']researchLogToggle["']/.test(tag));
  assert.ok(toggle, 'index.html missing <input id="researchLogToggle">');
  assert.equal(
    /\bchecked\b/.test(toggle),
    false,
    `researchLogToggle input must not contain checked: ${toggle}`
  );
  assert.match(indexHtml, /\bid\s*=\s*["']dataGeneratedAt["']/);
  assert.match(indexHtml, /\bid\s*=\s*["']staleBanner["']/);
  assert.ok(indexHtml.includes('研究日志 / 显示 no-op'), 'index.html missing 研究日志 / 显示 no-op');

  const appPath = path.join(root, 'app.js');
  const source = fs.readFileSync(appPath, 'utf8');
  assert.match(source, /const\s+STALE_DAYS\s*=\s*14\b/);
  new vm.Script(source, { filename: appPath });

  const app = require(appPath);
  assert.equal(app.STALE_DAYS, 14);
  for (const name of [
    'filterItems',
    'normalizeOutcome',
    'isDataStale',
    'describeDataAge',
    'anchorId',
    'renderCard',
    'renderDataAge',
  ]) {
    assert.equal(typeof app[name], 'function', `${name} export`);
  }

  const data = JSON.parse(fs.readFileSync(path.join(root, 'data', 'evolution.json'), 'utf8'));
  const items = data.items;
  assert.ok(Array.isArray(items) && items.length > 0, 'data/evolution.json items');

  const published = app.filterItems(items, false);
  assert.ok(Array.isArray(published), 'filterItems(items, false) returns an array');
  assert.ok(
    published.length > 0 && published.length <= 100,
    `filterItems(items, false) length ${published.length}`
  );
  const allowed = new Set(['success', 'failure', 'superseded']);
  for (const item of published) {
    const raw = outcomeOf(item);
    const norm = app.normalizeOutcome(raw);
    assert.ok(allowed.has(norm), `filterItems(false) ${item && item.id} outcome ${raw} -> ${norm}`);
  }

  const withResearch = app.filterItems(items, true);
  assert.ok(Array.isArray(withResearch), 'filterItems(items, true) returns an array');
  assert.ok(
    withResearch.some((item) => app.normalizeOutcome(outcomeOf(item)) === 'no-op'),
    'filterItems(items, true) should include at least one no-op'
  );

  // 仅 YYYY-MM-DD 按 UTC 零点；stale 当且仅当 timestamp < now - 14 * 86400000。
  const now = new Date('2026-12-18T00:00:00.000Z');
  assert.equal(app.isDataStale('2026-05-18', now), true);
  assert.equal(app.isDataStale('2026-12-18', now), false);
  assert.equal(app.isDataStale('2026-12-04', now), false);
  assert.equal(app.isDataStale('2026-12-03', now), true);

  const described = app.describeDataAge('2026-05-18', now);
  assert.equal(described.stale, true);
  assert.match(String(described.bannerText), /数据过期/);

  assert.equal(app.anchorId({ id: 'abc-1' }), 'ev-abc-1');

  const cardDoc = createMockDocument();
  const card = app.renderCard({ id: 'abc-1', title: 'T', outcome: 'success' }, cardDoc);
  assert.ok(card && typeof card === 'object', 'renderCard returns a node');
  assert.equal(card.id, 'ev-abc-1');
  let sawHref = false;
  let sawCopy = false;
  walk(card, (node) => {
    if (node.href === '#ev-abc-1') sawHref = true;
    if (node.tag === 'button' && hasClass(node, 'anchor-copy')) sawCopy = true;
  });
  assert.ok(sawHref, 'renderCard subtree missing href="#ev-abc-1"');
  assert.ok(sawCopy, 'renderCard subtree missing button with class anchor-copy');

  const ageDoc = createMockDocument();
  const age = ageDoc.getElementById('dataGeneratedAt');
  const banner = ageDoc.getElementById('staleBanner');
  assert.equal(banner.hidden, true);
  app.renderDataAge('2026-05-18', now, ageDoc);
  assert.equal(banner.hidden, false);
  assert.match(String(banner.textContent), /数据过期/);
  const ageText = collectText(age);
  assert.ok(ageText.includes('2026-05-18'), `dataGeneratedAt text missing 2026-05-18: ${ageText}`);
});

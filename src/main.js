import ePub from "epubjs";
import "./styles.css";

const BASE = import.meta.env.BASE_URL;
const BOOK_URL = `${BASE}book/alexiad.epub`;
const STORAGE_KEY = "alexiad-reader-state-v1";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const els = {
  app: $("#app"), viewer: $("#viewer"), loading: $("#loading"), toc: $("#toc"), sidebar: $("#sidebar"),
  menu: $("#menuButton"), scrim: $("#scrim"), sectionTitle: $("#sectionTitle"), location: $("#locationLabel"),
  percent: $("#percentLabel"), progress: $("#progressRange"), searchPanel: $("#searchPanel"),
  settingsPanel: $("#settingsPanel"), searchInput: $("#searchInput"), searchResults: $("#searchResults"),
  searchStatus: $("#searchStatus"), toast: $("#toast"), info: $("#bookInfo"),
};

const defaults = { theme: "parchment", fontSize: 100, lineHeight: 1.86, flow: "paginated", cfi: null };
let state = { ...defaults, ...safeParse(localStorage.getItem(STORAGE_KEY)) };
let book;
let rendition;
let navigation;
let tocIndex = new Map();
let searchToken = 0;

function safeParse(value) {
  try { return JSON.parse(value) || {}; } catch { return {}; }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => els.toast.classList.remove("show"), 2200);
}

function setTheme(name) {
  state.theme = name;
  els.app.dataset.theme = name;
  rendition?.themes.select(name);
  $$("[data-theme-value]").forEach((button) => button.classList.toggle("active", button.dataset.themeValue === name));
  saveState();
}

function applyTypography() {
  rendition?.themes.fontSize(`${state.fontSize}%`);
  rendition?.themes.override("line-height", String(state.lineHeight), true);
  $("#fontSize").value = state.fontSize;
  $("#fontSizeValue").value = `${state.fontSize}%`;
  $("#lineHeight").value = state.lineHeight;
  $("#lineHeightValue").value = Number(state.lineHeight).toFixed(2);
}

function openPanel(panel) {
  [els.searchPanel, els.settingsPanel].forEach((item) => { item.hidden = item !== panel; });
  els.scrim.hidden = false;
  requestAnimationFrame(() => panel.classList.add("open"));
  if (panel === els.searchPanel) setTimeout(() => els.searchInput.focus(), 120);
}

function closePanels() {
  [els.searchPanel, els.settingsPanel].forEach((panel) => {
    panel.classList.remove("open");
    panel.hidden = true;
  });
  els.scrim.hidden = true;
  els.sidebar.classList.remove("open");
  els.menu.setAttribute("aria-expanded", "false");
}

function renderToc(items, parent = els.toc) {
  const list = document.createElement("ol");
  for (const item of items) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.label.trim();
    button.dataset.href = item.href;
    button.addEventListener("click", () => { rendition.display(item.href); if (innerWidth < 900) closePanels(); });
    li.append(button);
    if (item.subitems?.length) renderToc(item.subitems, li);
    list.append(li);
  }
  parent.append(list);
}

function markActiveToc(href) {
  const baseHref = decodeURI(href || "").split("#")[0];
  $$("#toc button").forEach((button) => {
    const active = decodeURI(button.dataset.href).split("#")[0] === baseHref;
    button.classList.toggle("active", active);
    if (active) button.scrollIntoView({ block: "nearest" });
  });
}

function indexToc(items) {
  for (const item of items) {
    const key = decodeURI(item.href || "").split("#")[0];
    if (key && !tocIndex.has(key)) tocIndex.set(key, item);
    if (item.subitems?.length) indexToc(item.subitems);
  }
}

function tocForHref(href) {
  return tocIndex.get(decodeURI(href || "").split("#")[0]);
}

function updateLocation(location) {
  if (!location?.start) return;
  const percentage = location.start.percentage ?? 0;
  const pct = Math.max(0, Math.min(100, percentage * 100));
  els.progress.value = Math.round(pct * 10);
  els.percent.textContent = `${pct.toFixed(pct < 10 ? 1 : 0)}%`;
  const href = location.start.href;
  const tocItem = tocForHref(href);
  const label = tocItem?.label?.trim() || "阿莱克修斯传";
  els.location.textContent = label;
  els.sectionTitle.textContent = label;
  markActiveToc(href);
  state.cfi = location.start.cfi;
  saveState();
  history.replaceState(null, "", `${location.start.cfi ? `#${encodeURIComponent(location.start.cfi)}` : ""}`);
}

function setFlow(flow, redisplay = true) {
  state.flow = flow;
  $$("[data-flow-value]").forEach((button) => button.classList.toggle("active", button.dataset.flowValue === flow));
  els.app.dataset.flow = flow;
  if (rendition) {
    rendition.flow(flow);
    rendition.spread(flow === "paginated" ? "auto" : "none");
    if (redisplay && state.cfi) rendition.display(state.cfi);
  }
  saveState();
}

async function runSearch(query) {
  const term = query.trim();
  if (term.length < 2) {
    els.searchStatus.textContent = "请输入至少两个字符。";
    return;
  }
  const token = ++searchToken;
  els.searchResults.replaceChildren();
  els.searchStatus.textContent = "正在检索全书…";
  const results = [];
  const sections = book.spine.spineItems.filter((item) => item.linear !== "no");
  for (let index = 0; index < sections.length; index += 1) {
    if (token !== searchToken) return;
    const section = sections[index];
    try {
      await section.load(book.load.bind(book));
      results.push(...section.find(term).slice(0, 20).map((result) => ({ ...result, href: section.href })));
      section.unload();
    } catch (error) {
      console.warn("Search skipped a section", section.href, error);
    }
    els.searchStatus.textContent = `正在检索全书… ${index + 1}/${sections.length}`;
  }
  if (token !== searchToken) return;
  els.searchStatus.textContent = results.length ? `找到 ${results.length} 处结果` : `没有找到“${term}”`;
  const fragment = document.createDocumentFragment();
  results.forEach((result) => {
    const button = document.createElement("button");
    button.type = "button";
    const title = tocForHref(result.href)?.label?.trim() || "正文";
    button.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${highlight(escapeHtml(result.excerpt), term)}</span>`;
    button.addEventListener("click", () => { rendition.display(result.cfi); closePanels(); });
    fragment.append(button);
  });
  els.searchResults.append(fragment);
}

function escapeHtml(text = "") {
  return text.replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);
}

function highlight(escapedText, query) {
  const escapedQuery = escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return escapedText.replace(new RegExp(`(${escapedQuery})`, "gi"), "<mark>$1</mark>");
}

async function init() {
  setTheme(state.theme);
  book = ePub(BOOK_URL, { openAs: "epub" });
  rendition = book.renderTo("viewer", {
    width: "100%", height: "100%", flow: state.flow, spread: "auto", minSpreadWidth: 1100,
    allowScriptedContent: false,
  });
  rendition.themes.register({
    parchment: {
      body: { color: "#2f271f", background: "#f7f0e2" },
      a: { color: "#684b7a" },
      ".footnotes aside, blockquote": { color: "#2f271f", background: "#f7f3ea" },
    },
    light: {
      body: { color: "#202124", background: "#fffefa" },
      a: { color: "#60427a" },
      ".footnotes aside, blockquote": { color: "#202124", background: "#f7f3ea" },
    },
    night: {
      body: { color: "#ddd4c6", background: "#171513" },
      a: { color: "#d4b7e5" },
      ".footnotes aside, blockquote": { background: "#24211d" },
    },
  });
  rendition.hooks.content.register((contents) => {
    const doc = contents.document;
    doc.documentElement.lang = "zh-CN";
    doc.addEventListener("keydown", handleKeydown);
  });
  rendition.on("relocated", updateLocation);
  rendition.on("rendered", () => els.loading.classList.add("hidden"));

  try {
    const loaded = await book.loaded.navigation;
    navigation = loaded;
    tocIndex = new Map();
    indexToc(navigation.toc);
    els.toc.replaceChildren();
    renderToc(navigation.toc);
    await book.ready;
    applyTypography();
    setTheme(state.theme);
    setFlow(state.flow, false);
    const hashCfi = location.hash ? decodeURIComponent(location.hash.slice(1)) : null;
    await rendition.display(hashCfi || state.cfi || undefined);
    book.locations.generate(1500).catch((error) => console.warn("Location generation unavailable", error));
  } catch (error) {
    console.error(error);
    els.loading.innerHTML = `<div class="load-error"><strong>书籍暂时无法载入</strong><p>请检查网络连接后刷新页面，或下载 EPUB 原件阅读。</p><a href="${BOOK_URL}" download>下载 EPUB</a></div>`;
  }
}

function handleKeydown(event) {
  if (["INPUT", "TEXTAREA"].includes(event.target?.tagName)) return;
  if (event.key === "ArrowLeft" || event.key === "PageUp") rendition?.prev();
  if (event.key === "ArrowRight" || event.key === "PageDown" || event.key === " ") rendition?.next();
  if (event.key === "Escape") closePanels();
  if (event.key === "/") { event.preventDefault(); openPanel(els.searchPanel); }
}

$("#prevButton").addEventListener("click", () => rendition.prev());
$("#nextButton").addEventListener("click", () => rendition.next());
$("#prevFooter").addEventListener("click", () => rendition.prev());
$("#nextFooter").addEventListener("click", () => rendition.next());
$("#searchButton").addEventListener("click", () => openPanel(els.searchPanel));
$("#settingsButton").addEventListener("click", () => openPanel(els.settingsPanel));
$("#fullscreenButton").addEventListener("click", async () => {
  if (!document.fullscreenElement) await els.app.requestFullscreen?.(); else await document.exitFullscreen?.();
});
els.menu.addEventListener("click", () => {
  const open = els.sidebar.classList.toggle("open");
  els.menu.setAttribute("aria-expanded", String(open));
  els.scrim.hidden = !open;
});
els.scrim.addEventListener("click", closePanels);
$$('.close-panel').forEach((button) => button.addEventListener("click", closePanels));
document.addEventListener("keydown", handleKeydown);

$("#searchForm").addEventListener("submit", (event) => { event.preventDefault(); runSearch(els.searchInput.value); });
$$("[data-theme-value]").forEach((button) => button.addEventListener("click", () => setTheme(button.dataset.themeValue)));
$$("[data-flow-value]").forEach((button) => button.addEventListener("click", () => setFlow(button.dataset.flowValue)));
$("#fontSize").addEventListener("input", (event) => { state.fontSize = Number(event.target.value); applyTypography(); saveState(); });
$("#lineHeight").addEventListener("input", (event) => { state.lineHeight = Number(event.target.value); applyTypography(); saveState(); });
$("#resetSettings").addEventListener("click", () => {
  state = { ...defaults, cfi: state.cfi };
  setTheme(state.theme); applyTypography(); setFlow(state.flow); toast("已恢复原版排版");
});
els.progress.addEventListener("change", (event) => {
  const percentage = Number(event.target.value) / 1000;
  const cfi = book.locations.cfiFromPercentage(percentage);
  if (cfi) rendition.display(cfi);
});
$("#bookInfoButton").addEventListener("click", () => els.info.showModal());
$("#closeBookInfo").addEventListener("click", () => els.info.close());
els.info.addEventListener("click", (event) => { if (event.target === els.info) els.info.close(); });

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).catch(console.warn));
}

init();

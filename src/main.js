import ePub from "epubjs";
import "./styles.css";

const BASE = import.meta.env.BASE_URL;
const BOOK_URL = `${BASE}book/alexiad.epub`;
const STORAGE_KEY = "alexiad-reader-state-v1";
const FONT_DB_NAME = "alexiad-reader-fonts";
const CUSTOM_FONT_FAMILY = "Alexiad Reader Custom";
const FONT_OPTIONS = {
  sans: { label: "舒适黑体", stack: '"Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif' },
  serif: { label: "雅致宋体", stack: '"Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", STSong, SimSun, serif' },
  kai: { label: "清朗楷体", stack: 'KaiTi, STKaiti, "Kaiti SC", serif' },
  system: { label: "系统字体", stack: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
  custom: { label: "自定义字体", stack: `"${CUSTOM_FONT_FAMILY}", serif` },
};
const MOBILE_READER_QUERY = "(max-width: 560px)";
const mobileReader = matchMedia(MOBILE_READER_QUERY);

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const els = {
  app: $("#app"), viewer: $("#viewer"), loading: $("#loading"), toc: $("#toc"), sidebar: $("#sidebar"),
  menu: $("#menuButton"), scrim: $("#scrim"), sectionTitle: $("#sectionTitle"), location: $("#locationLabel"),
  percent: $("#percentLabel"), progress: $("#progressRange"), progressbar: $(".progressbar"), searchPanel: $("#searchPanel"),
  settingsPanel: $("#settingsPanel"), searchInput: $("#searchInput"), searchResults: $("#searchResults"),
  searchStatus: $("#searchStatus"), toast: $("#toast"), info: $("#bookInfo"),
  footnote: $("#footnotePopover"), footnoteNumber: $("#footnoteNumber"), footnoteContent: $("#footnoteContent"),
  fontLabel: $("#fontFamilyLabel"), customFontName: $("#customFontName"), customFontInput: $("#customFontInput"),
};

const defaults = { theme: "parchment", fontSize: 100, lineHeight: 1.86, fontFamily: "sans", flow: "paginated", cfi: null };
let state = { ...defaults, ...safeParse(localStorage.getItem(STORAGE_KEY)) };
let book;
let rendition;
let navigation;
let tocIndex = new Map();
let searchToken = 0;
let customFontUrl;
let activeFootnoteAnchor;
let mobileProgressTimer;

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

function setMobileProgressVisible(visible, autoHide = true) {
  clearTimeout(mobileProgressTimer);
  if (!mobileReader.matches) {
    els.app.classList.remove("mobile-progress-visible");
    els.progressbar.removeAttribute("aria-hidden");
    els.progressbar.inert = false;
    return;
  }
  els.app.classList.toggle("mobile-progress-visible", visible);
  els.progressbar.setAttribute("aria-hidden", String(!visible));
  els.progressbar.inert = !visible;
  if (visible && autoHide) {
    mobileProgressTimer = setTimeout(() => setMobileProgressVisible(false), 4200);
  }
}

function toggleMobileProgress() {
  if (!mobileReader.matches) return;
  setMobileProgressVisible(!els.app.classList.contains("mobile-progress-visible"));
}

function installMobileGestures(contents) {
  const doc = contents.document;
  let pointerStart;
  doc.documentElement.style.touchAction = "pan-y pinch-zoom";

  doc.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    pointerStart = {
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      target: event.target,
    };
  }, { passive: true });

  doc.addEventListener("pointercancel", () => { pointerStart = undefined; }, { passive: true });

  doc.addEventListener("pointerup", (event) => {
    if (!pointerStart || !event.isPrimary || !mobileReader.matches) return;
    const start = pointerStart;
    pointerStart = undefined;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    const distance = Math.hypot(deltaX, deltaY);
    const duration = event.timeStamp - start.time;
    const interactive = start.target.closest?.("a, button, input, textarea, select, [contenteditable='true']");

    if (Math.abs(deltaX) >= 52 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25 && duration < 900) {
      event.preventDefault();
      setMobileProgressVisible(false);
      if (deltaX < 0) rendition.next(); else rendition.prev();
      return;
    }

    if (!interactive && distance < 12 && duration < 650) toggleMobileProgress();
  }, { passive: false });
}

function setTheme(name) {
  state.theme = name;
  els.app.dataset.theme = name;
  rendition?.themes.select(name);
  $$("[data-theme-value]").forEach((button) => button.classList.toggle("active", button.dataset.themeValue === name));
  saveState();
}

function applyFont() {
  const option = FONT_OPTIONS[state.fontFamily] || FONT_OPTIONS.sans;
  rendition?.themes.font(option.stack);
  els.fontLabel.textContent = state.fontFamily === "custom" && state.customFontName
    ? state.customFontName
    : option.label;
  $$('[data-font-value]').forEach((button) => {
    button.classList.toggle("active", button.dataset.fontValue === state.fontFamily);
  });
  $("#customFontButton").classList.toggle("active", state.fontFamily === "custom");
}

function applyTypography() {
  rendition?.themes.fontSize(`${state.fontSize}%`);
  rendition?.themes.override("line-height", String(state.lineHeight), true);
  applyFont();
  $("#fontSize").value = state.fontSize;
  $("#fontSizeValue").value = `${state.fontSize}%`;
  $("#lineHeight").value = state.lineHeight;
  $("#lineHeightValue").value = Number(state.lineHeight).toFixed(2);
}

function openFontDatabase() {
  if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB unavailable"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(FONT_DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("fonts", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStoredFont() {
  const db = await openFontDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("fonts", "readonly").objectStore("fonts").get("custom");
    request.onsuccess = () => { db.close(); resolve(request.result); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function storeFont(file, data) {
  const db = await openFontDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("fonts", "readwrite");
    transaction.objectStore("fonts").put({ id: "custom", name: file.name, type: file.type, data });
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

function installCustomFontInContents(contents) {
  if (!customFontUrl || !contents.window?.FontFace) return;
  const face = new contents.window.FontFace(CUSTOM_FONT_FAMILY, `url("${customFontUrl}")`);
  face.load().then((loaded) => contents.document.fonts.add(loaded)).catch((error) => {
    console.warn("Custom font could not be loaded in this chapter", error);
  });
}

function activateCustomFont(record) {
  if (!record?.data) return false;
  if (customFontUrl) URL.revokeObjectURL(customFontUrl);
  customFontUrl = URL.createObjectURL(new Blob([record.data], { type: record.type || "font/ttf" }));
  state.fontFamily = "custom";
  state.customFontName = record.name || "自定义字体";
  els.customFontName.textContent = state.customFontName;
  rendition?.getContents().forEach(installCustomFontInContents);
  applyFont();
  saveState();
  return true;
}

async function restoreCustomFont() {
  if (state.fontFamily !== "custom") return;
  try {
    const record = await readStoredFont();
    if (!activateCustomFont(record)) throw new Error("No stored font");
  } catch {
    state.fontFamily = "sans";
    delete state.customFontName;
    saveState();
  }
}

async function importCustomFont(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) {
    toast("字体文件请勿超过 25 MB");
    return;
  }
  try {
    const data = await file.arrayBuffer();
    const record = { name: file.name, type: file.type, data };
    activateCustomFont(record);
    await storeFont(file, data);
    toast(`已启用字体：${file.name}`);
  } catch (error) {
    console.error(error);
    toast("无法读取这个字体文件");
  } finally {
    els.customFontInput.value = "";
  }
}

function openPanel(panel) {
  setMobileProgressVisible(false);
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

function closeFootnote() {
  els.footnote.hidden = true;
  if (activeFootnoteAnchor) {
    activeFootnoteAnchor.removeAttribute("aria-expanded");
    activeFootnoteAnchor.style.removeProperty("outline");
    activeFootnoteAnchor.style.removeProperty("outline-offset");
  }
  activeFootnoteAnchor = undefined;
}

function positionFootnote(anchor, contents) {
  if (innerWidth <= 560) return;
  const frame = contents.window.frameElement;
  const anchorRect = anchor.getBoundingClientRect();
  const frameRect = frame?.getBoundingClientRect() || { left: 0, top: 0 };
  const anchorX = frameRect.left + anchorRect.left + anchorRect.width / 2;
  const anchorY = frameRect.top + anchorRect.bottom;
  const width = Math.min(430, innerWidth - 32);
  els.footnote.style.width = `${width}px`;
  els.footnote.style.left = `${Math.max(16, Math.min(innerWidth - width - 16, anchorX - width / 2))}px`;
  els.footnote.style.top = `${Math.max(76, anchorY + 14)}px`;
  requestAnimationFrame(() => {
    const rect = els.footnote.getBoundingClientRect();
    const footerClearance = 60;
    if (rect.bottom > innerHeight - footerClearance) {
      const above = frameRect.top + anchorRect.top - rect.height - 14;
      els.footnote.style.top = `${Math.max(76, above)}px`;
    }
  });
}

function showFootnote(anchor, contents) {
  setMobileProgressVisible(false);
  const href = anchor.getAttribute("href") || "";
  const encodedId = href.includes("#") ? href.slice(href.lastIndexOf("#") + 1) : "";
  let targetId = encodedId;
  try { targetId = decodeURIComponent(encodedId); } catch { /* Use the literal fragment. */ }
  const target = targetId ? contents.document.getElementById(targetId) : null;
  if (!target) {
    toast("没有找到这条注释，请下载 EPUB 查看原件");
    return;
  }

  const clone = target.cloneNode(true);
  clone.removeAttribute("id");
  clone.querySelectorAll("script, style, .footnote-back, [role='doc-backlink']").forEach((node) => node.remove());
  clone.querySelectorAll("a").forEach((link) => {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  });

  if (activeFootnoteAnchor && activeFootnoteAnchor !== anchor) {
    activeFootnoteAnchor.removeAttribute("aria-expanded");
    activeFootnoteAnchor.style.removeProperty("outline");
    activeFootnoteAnchor.style.removeProperty("outline-offset");
  }
  activeFootnoteAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  anchor.style.setProperty("outline", "2px solid #9d8152");
  anchor.style.setProperty("outline-offset", "2px");

  els.footnoteNumber.textContent = anchor.textContent.trim() || targetId.replace(/\D/g, "");
  els.footnoteContent.replaceChildren(clone);
  els.footnote.hidden = false;
  positionFootnote(anchor, contents);
  requestAnimationFrame(() => els.footnoteContent.focus({ preventScroll: true }));
}

function handleFootnoteClick(event, contents) {
  const anchor = event.target.closest?.("a.footnote-ref, a[epub\\:type='noteref'], a[role='doc-noteref']");
  if (!anchor) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  showFootnote(anchor, contents);
}

async function copyFootnote() {
  const text = els.footnoteContent.innerText.trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("注释已复制");
  } catch {
    const selection = getSelection();
    const range = document.createRange();
    range.selectNodeContents(els.footnoteContent);
    selection.removeAllRanges();
    selection.addRange(range);
    toast("已选中注释文字，请复制");
  }
}

function renderToc(items, parent = els.toc) {
  const list = document.createElement("ol");
  for (const item of items) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.label.trim();
    button.dataset.href = item.href;
    button.addEventListener("click", () => { closeFootnote(); rendition.display(item.href); if (innerWidth < 900) closePanels(); });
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
    button.addEventListener("click", () => { closeFootnote(); rendition.display(result.cfi); closePanels(); });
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
    doc.querySelectorAll("a.footnote-ref, a[role='doc-noteref']").forEach((anchor) => {
      anchor.setAttribute("aria-haspopup", "dialog");
      anchor.setAttribute("title", `查看第 ${anchor.textContent.trim()} 注`);
    });
    doc.addEventListener("click", (event) => handleFootnoteClick(event, contents), true);
    installMobileGestures(contents);
    installCustomFontInContents(contents);
  });
  rendition.on("relocated", updateLocation);
  rendition.on("rendered", () => els.loading.classList.add("hidden"));

  try {
    await restoreCustomFont();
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
  if (event.key === "Escape" && !els.footnote.hidden) { closeFootnote(); return; }
  if (!els.footnote.hidden && els.footnote.contains(event.target)) return;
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
$$("[data-font-value]").forEach((button) => button.addEventListener("click", () => {
  state.fontFamily = button.dataset.fontValue;
  applyFont();
  saveState();
}));
$("#fontSize").addEventListener("input", (event) => { state.fontSize = Number(event.target.value); applyTypography(); saveState(); });
$("#lineHeight").addEventListener("input", (event) => { state.lineHeight = Number(event.target.value); applyTypography(); saveState(); });
$("#customFontButton").addEventListener("click", () => els.customFontInput.click());
els.customFontInput.addEventListener("change", () => importCustomFont(els.customFontInput.files?.[0]));
$("#closeFootnote").addEventListener("click", closeFootnote);
$("#copyFootnote").addEventListener("click", copyFootnote);
$("#resetSettings").addEventListener("click", () => {
  state = { ...defaults, cfi: state.cfi };
  setTheme(state.theme); applyTypography(); setFlow(state.flow); toast("已恢复原版排版");
});
els.progress.addEventListener("change", (event) => {
  const percentage = Number(event.target.value) / 1000;
  const cfi = book.locations.cfiFromPercentage(percentage);
  if (cfi) rendition.display(cfi);
});
els.progress.addEventListener("pointerdown", () => setMobileProgressVisible(true, false));
els.progress.addEventListener("pointerup", () => setMobileProgressVisible(true));
mobileReader.addEventListener("change", () => setMobileProgressVisible(false));
$("#bookInfoButton").addEventListener("click", () => els.info.showModal());
$("#closeBookInfo").addEventListener("click", () => els.info.close());
els.info.addEventListener("click", (event) => { if (event.target === els.info) els.info.close(); });

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).catch(console.warn));
}

setMobileProgressVisible(false);
init();

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const svg = id => `<svg class="ico" aria-hidden="true"><use href="#${id}"/></svg>`;

const MotionMod = await import("https://cdn.jsdelivr.net/npm/motion@11.11.13/+esm").catch(() => null);
const LenisMod = await import("https://cdn.jsdelivr.net/npm/lenis@1.1.13/+esm").catch(() => null);
const animate = MotionMod?.animate ?? (() => ({ then: r => r() }));
const stagger = MotionMod?.stagger ?? (() => 0);
const LenisCtor = LenisMod?.default ?? null;

const store = {
  get(k, f) {
    try { const v = localStorage.getItem(k); return v === null ? f : JSON.parse(v); } catch { return f; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch { toast("Penyimpanan perangkat penuh atau diblokir.", "error"); return false; }
  },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};

const DEFAULTS = { endpoint: "https://api.openai.com/v1", model: "gpt-4o-mini", theme: "neon", motion: true, smooth: true };
const KEY_STORE = "orbix.apiKey";
const MAX_NOTES = 12;
const reduceQuery = matchMedia("(prefers-reduced-motion: reduce)");
let settings = { ...DEFAULTS, ...store.get("orbix.settings", {}) };
const motionOn = () => settings.motion && !reduceQuery.matches && !!MotionMod;
const getKey = () => store.get(KEY_STORE, "") || "";
const persist = () => store.set("orbix.settings", settings);
const EASE = [0.22, 1, 0.36, 1];

let chat = { history: store.get("orbix.chat", []) };
if (!Array.isArray(chat.history)) chat.history = [];
let notes = store.get("orbix.notes", []);
if (!Array.isArray(notes)) notes = [];
notes = notes.filter(n => n && typeof n.text === "string" && n.id).slice(0, MAX_NOTES);

let lenis = null;
let currentView = "home";
let busy = false;
let activeTool = null;

/* ---------- Feedback ---------- */
function toast(msg, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  $("#toasts").append(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("show")));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 450);
  }, 3000);
}

function enter(selector, root = document) {
  const els = $$(selector, root);
  if (!els.length || !motionOn()) return;
  animate(els,
    { opacity: [0, 1], transform: ["translateY(18px) scale(.98)", "translateY(0px) scale(1)"] },
    { delay: stagger(0.07), duration: 0.6, ease: EASE });
}

function confirmButton(btn, action) {
  const original = btn.textContent;
  let timer = null;
  const reset = () => { clearTimeout(timer); btn.textContent = original; btn.classList.remove("armed"); };
  btn.addEventListener("click", () => {
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed");
      btn.textContent = "Ketuk lagi untuk konfirmasi";
      timer = setTimeout(reset, 3000);
      return;
    }
    reset();
    action();
  });
}

document.addEventListener("pointerdown", e => {
  const t = e.target.closest(".btn,.card,.nav-btn,.chip,.icon-btn");
  if (!t || !motionOn()) return;
  const r = t.getBoundingClientRect();
  const size = Math.max(r.width, r.height);
  const s = document.createElement("span");
  s.className = "ripple";
  s.style.width = s.style.height = `${size}px`;
  s.style.left = `${e.clientX - r.left - size / 2}px`;
  s.style.top = `${e.clientY - r.top - size / 2}px`;
  t.append(s);
  s.addEventListener("animationend", () => s.remove());
}, { passive: true });

/* ---------- Smooth scroll & motion ---------- */
function loop(t) {
  if (!lenis) return;
  lenis.raf(t);
  requestAnimationFrame(loop);
}

function applySmooth() {
  if (settings.smooth && LenisCtor && !reduceQuery.matches && !lenis) {
    lenis = new LenisCtor({ duration: 1.1, smoothWheel: true });
    requestAnimationFrame(loop);
  }
  if ((!settings.smooth || reduceQuery.matches) && lenis) {
    lenis.destroy();
    lenis = null;
  }
}

function applyMotion() {
  document.documentElement.classList.toggle("no-motion", !settings.motion);
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  const meta = { neon: "#02040a", black: "#000000", white: "#ffffff" };
  document.querySelector('meta[name="theme-color"]').content = meta[settings.theme] || "#02040a";
  $$(".chip[data-theme-set]").forEach(c => c.classList.toggle("active", c.dataset.themeSet === settings.theme));
}

/* ---------- Navigation ---------- */
const nav = $("#nav");
const ind = $("#navIndicator");

function moveIndicator(btn, instant = false) {
  const pr = nav.getBoundingClientRect();
  const r = btn.getBoundingClientRect();
  const to = { x: r.left - pr.left, w: r.width };
  const from = { x: Number(ind.dataset.x ?? to.x), w: Number(ind.dataset.w ?? to.w) };
  ind.dataset.x = to.x;
  ind.dataset.w = to.w;
  if (instant || !motionOn()) {
    ind.style.transform = `translateX(${to.x}px)`;
    ind.style.width = `${to.w}px`;
    return;
  }
  animate(ind,
    { transform: [`translateX(${from.x}px)`, `translateX(${to.x}px)`], width: [`${from.w}px`, `${to.w}px`] },
    { duration: 0.5, ease: EASE });
}

function show(view) {
  if (view === currentView) return;
  const from = $(`.view[data-view="${currentView}"]`);
  const to = $(`.view[data-view="${view}"]`);
  if (!to) return;
  from.classList.remove("active");
  to.classList.add("active");
  currentView = view;
  $$(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.nav === view));
  moveIndicator($(`.nav-btn[data-nav="${view}"]`));
  lenis ? lenis.scrollTo(0, { immediate: true }) : window.scrollTo(0, 0);
  if (view === "chat") msgsEl.scrollTop = msgsEl.scrollHeight;
  enter(`.view[data-view="${view}"] .card`);
}

/* ---------- AI API (OpenAI Chat Completions compatible) ---------- */
async function callAI(messages, { temperature = 0.7 } = {}) {
  const endpoint = (settings.endpoint || "").trim().replace(/\/+$/, "");
  const key = getKey();
  const model = (settings.model || "").trim();
  if (!endpoint) throw new Error("Endpoint API belum diisi di Settings.");
  if (!key) throw new Error("API key belum diisi di Settings.");
  if (!model) throw new Error("Model belum diisi di Settings.");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature }),
      signal: ctrl.signal
    });
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error(data?.error?.message || `Permintaan gagal (HTTP ${res.status}).`);
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("Respons API tidak berisi teks.");
    return text.trim();
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Permintaan melewati batas waktu 60 detik.");
    if (err instanceof TypeError) throw new Error("Tidak dapat terhubung ke endpoint. Periksa koneksi, URL, atau kebijakan CORS provider.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- AI Chat ---------- */
const msgsEl = $("#messages");
const chatInput = $("#chatInput");
const sendBtn = $("#sendBtn");

function scrollBottom() {
  msgsEl.scrollTo({ top: msgsEl.scrollHeight, behavior: "smooth" });
}

function renderMessage(m, animateIn = true) {
  const el = document.createElement("div");
  el.className = `msg ${m.role === "user" ? "user" : m.role === "error" ? "error" : "ai"}`;
  el.textContent = m.content;
  msgsEl.append(el);
  scrollBottom();
  if (animateIn && motionOn()) {
    animate(el, { opacity: [0, 1], transform: ["translateY(10px)", "translateY(0px)"] }, { duration: 0.35, ease: EASE });
  }
  return el;
}

function showTyping() {
  const el = document.createElement("div");
  el.className = "msg ai typing";
  el.innerHTML = '<span class="skeleton sk-line"></span><span class="skeleton sk-line short"></span>';
  msgsEl.append(el);
  scrollBottom();
  return el;
}

function renderChat() {
  msgsEl.innerHTML = "";
  if (!chat.history.length) {
    msgsEl.innerHTML = `<div class="empty" id="emptyChat">${svg("i-spark").replace('class="ico"', 'class="ico big"')}<strong>Mulai percakapan</strong><p>Tanyakan apa saja kepada ORBIX AI.</p></div>`;
    return;
  }
  chat.history.forEach(m => renderMessage(m, false));
  msgsEl.scrollTop = msgsEl.scrollHeight;
}

function autoGrow(el) {
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
}

async function sendChat() {
  const text = chatInput.value.trim();
  if (!text || busy) return;
  busy = true;
  sendBtn.disabled = true;
  chatInput.value = "";
  autoGrow(chatInput);
  $("#emptyChat")?.remove();

  chat.history.push({ role: "user", content: text });
  store.set("orbix.chat", chat.history);
  renderMessage({ role: "user", content: text });
  const typing = showTyping();

  try {
    const reply = await callAI([
      { role: "system", content: "Kamu adalah ORBIX AI, asisten personal yang membantu, jelas, dan ringkas. Jawab dalam bahasa yang digunakan pengguna." },
      ...chat.history.slice(-20)
    ]);
    typing.remove();
    chat.history.push({ role: "assistant", content: reply });
    store.set("orbix.chat", chat.history);
    renderMessage({ role: "assistant", content: reply });
    toast("Respons diterima.", "success");
  } catch (err) {
    typing.remove();
    renderMessage({ role: "error", content: `Gagal: ${err.message}` });
  } finally {
    busy = false;
    sendBtn.disabled = false;
    chatInput.focus();
    renderStats();
  }
}

chatInput.addEventListener("input", () => autoGrow(chatInput));
chatInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendChat();
  }
});
sendBtn.addEventListener("click", sendChat);

confirmButton($("#clearChatBtn"), () => {
  chat.history = [];
  store.del("orbix.chat");
  renderChat();
  renderStats();
  toast("Percakapan dihapus.", "success");
});

/* ---------- AI Tools ---------- */
const TOOLS = [
  { id: "summarizer", title: "AI Summarizer", icon: "i-sum", desc: "Ringkas teks panjang menjadi poin utama.", placeholder: "Tempel teks yang ingin diringkas...",
    system: "Ringkas teks berikut dalam bahasa aslinya. Format: 3 sampai 7 poin utama singkat, diikuti satu kalimat kesimpulan." },
  { id: "translator", title: "AI Translator", icon: "i-translate", desc: "Terjemahkan teks dengan makna dan nada yang natural.", placeholder: "Teks yang akan diterjemahkan...",
    options: { label: "Bahasa tujuan", key: "lang", values: ["Indonesia", "English", "日本語", "한국어", "Español", "العربية"] },
    system: o => `Terjemahkan teks pengguna ke bahasa ${o.lang}. Pertahankan makna, nada, dan format. Keluarkan hanya hasil terjemahan.` },
  { id: "ideas", title: "AI Idea Generator", icon: "i-bulb", desc: "Hasilkan ide kreatif yang bisa langsung dieksekusi.", placeholder: "Topik atau tujuan kamu...",
    system: "Hasilkan 8 ide kreatif yang konkret dan bisa langsung dieksekusi berdasarkan topik pengguna. Beri nomor dan satu kalimat penjelas untuk tiap ide." },
  { id: "improver", title: "AI Text Improver", icon: "i-pen", desc: "Perbaiki tata bahasa dan kejelasan tulisan.", placeholder: "Tulisan yang ingin diperbaiki...",
    system: "Perbaiki tata bahasa, kejelasan, dan gaya tulisan tanpa mengubah makna. Keluarkan teks hasil perbaikan, lalu dua perubahan utama dalam satu kalimat." },
  { id: "code", title: "AI Code Helper", icon: "i-code", desc: "Bantu debug, refactor, dan jelaskan kode.", placeholder: "Tempel kode atau jelaskan masalahmu...",
    system: "Bantu pengguna dengan kode. Jelaskan masalah secara singkat, berikan kode perbaikan dalam blok kode, lalu jelaskan perubahannya." },
  { id: "explainer", title: "AI Explainer", icon: "i-explain", desc: "Jelaskan konsep dengan bahasa sederhana.", placeholder: "Konsep yang ingin dijelaskan...",
    system: "Jelaskan konsep berikut dengan bahasa sederhana: definisi singkat, analogi, lalu satu contoh nyata." },
  { id: "email", title: "AI Email Writer", icon: "i-mail", desc: "Tulis email siap kirim sesuai nada.", placeholder: "Jelaskan tujuan dan isi email...",
    options: { label: "Nada", key: "tone", values: ["Formal", "Ramah", "Singkat", "Persuasif"] },
    system: o => `Tulis email dalam nada ${o.tone} berdasarkan instruksi pengguna. Sertakan baris subjek dan isi email yang siap kirim.` },
  { id: "content", title: "AI Content Generator", icon: "i-content", desc: "Buat hook, isi, dan CTA untuk berbagai platform.", placeholder: "Topik atau produk yang ingin dibuatkan konten...",
    options: { label: "Platform", key: "platform", values: ["Instagram", "TikTok", "LinkedIn", "Blog", "YouTube"] },
    system: o => `Buat konten untuk platform ${o.platform} berdasarkan topik pengguna, termasuk hook, isi, dan call-to-action.` }
];

const toolPanel = $("#toolPanel");
const toolInput = $("#toolInput");
const toolOutput = $("#toolOutput");
const toolRunBtn = $("#toolRunBtn");
const toolCopyBtn = $("#toolCopyBtn");

function renderTools() {
  $("#toolsGrid").innerHTML = TOOLS.map(t =>
    `<button class="card glass tile tool-card" data-tool="${t.id}">
      <span class="tile-ico">${svg(t.icon)}</span>
      <strong>${t.title}</strong><small>${t.desc}</small>
    </button>`).join("");
}

function selectTool(id) {
  const t = TOOLS.find(x => x.id === id);
  if (!t) return;
  activeTool = t;
  $$(".tool-card").forEach(c => c.classList.toggle("selected", c.dataset.tool === id));
  $("#toolTitle").textContent = t.title;
  $("#toolDesc").textContent = t.desc;
  $("#toolPanelIcon").setAttribute("href", `#${t.icon}`);
  toolInput.placeholder = t.placeholder;
  toolInput.value = "";
  toolOutput.textContent = "";
  toolCopyBtn.hidden = true;
  const wrap = $("#toolOptWrap");
  if (t.options) {
    wrap.hidden = false;
    $("#toolOptLabel").textContent = t.options.label;
    $("#toolSelect").innerHTML = t.options.values.map(v => `<option>${v}</option>`).join("");
  } else {
    wrap.hidden = true;
  }
  toolPanel.hidden = false;
  if (motionOn()) {
    animate(toolPanel, { opacity: [0, 1], transform: ["translateY(14px)", "translateY(0px)"] }, { duration: 0.45, ease: EASE });
  }
  toolPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function runTool() {
  if (!activeTool) return;
  const text = toolInput.value.trim();
  if (!text) return toast("Isi teks terlebih dahulu.", "error");

  const opt = {};
  if (activeTool.options) opt[activeTool.options.key] = $("#toolSelect").value;
  const system = typeof activeTool.system === "function" ? activeTool.system(opt) : activeTool.system;

  toolRunBtn.disabled = true;
  toolCopyBtn.hidden = true;
  toolOutput.classList.remove("error");
  toolOutput.innerHTML = '<div class="skeleton sk-line"></div><div class="skeleton sk-line short"></div><div class="skeleton sk-line"></div>';
  try {
    const out = await callAI([
      { role: "system", content: system },
      { role: "user", content: text }
    ]);
    toolOutput.textContent = out;
    toolCopyBtn.hidden = false;
    if (motionOn()) animate(toolOutput, { opacity: [0, 1] }, { duration: 0.4 });
  } catch (err) {
    toolOutput.textContent = `Gagal: ${err.message}`;
    toolOutput.classList.add("error");
  } finally {
    toolRunBtn.disabled = false;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Disalin ke clipboard.", "success");
  } catch {
    toast("Gagal menyalin.", "error");
  }
}

$("#toolsGrid").addEventListener("click", e => {
  const btn = e.target.closest("[data-tool]");
  if (btn) selectTool(btn.dataset.tool);
});
toolRunBtn.addEventListener("click", runTool);
toolCopyBtn.addEventListener("click", () => copyText(toolOutput.textContent));

/* ---------- Pinned Space ---------- */
const pinList = $("#pinList");
const pinInput = $("#pinInput");

function renderNotes(newIndex) {
  pinList.innerHTML = notes.map((n, i) =>
    `<li class="card glass pin-item" data-id="${n.id}">
      <span class="pin-num">${String(i + 1).padStart(2, "0")}</span>
      <p></p>
      <button class="icon-btn" data-del aria-label="Hapus catatan">${svg("i-x")}</button>
    </li>`).join("");
  $$(".pin-item p", pinList).forEach((p, i) => { p.textContent = notes[i].text; });
  $("#pinCount").textContent = `${notes.length}/${MAX_NOTES}`;
  $("#pinEmpty").hidden = notes.length > 0;
  $("#pinAddBtn").disabled = notes.length >= MAX_NOTES;
  pinInput.disabled = notes.length >= MAX_NOTES;
  if (newIndex !== undefined && motionOn() && pinList.children[newIndex]) {
    animate(pinList.children[newIndex],
      { opacity: [0, 1], transform: ["translateY(18px) scale(.96)", "translateY(0px) scale(1)"] },
      { duration: 0.55, ease: EASE });
  }
}

$("#pinForm").addEventListener("submit", e => {
  e.preventDefault();
  const text = pinInput.value.trim();
  if (!text) return toast("Catatan tidak boleh kosong.", "error");
  if (notes.length >= MAX_NOTES) return toast(`Maksimal ${MAX_NOTES} catatan.`, "error");
  notes.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), text: text.slice(0, 500) });
  if (!store.set("orbix.notes", notes)) { notes.pop(); return; }
  pinInput.value = "";
  renderNotes(notes.length - 1);
  renderStats();
  toast("Catatan ditambahkan.", "success");
});

pinInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("#pinForm").requestSubmit();
  }
});

pinList.addEventListener("click", async e => {
  const btn = e.target.closest("[data-del]");
  if (!btn) return;
  const li = btn.closest(".pin-item");
  const id = li.dataset.id;
  if (motionOn()) {
    await animate(li,
      { opacity: [1, 0], transform: ["translateX(0px) scale(1)", "translateX(-30px) scale(.94)"] },
      { duration: 0.3, ease: EASE });
  }
  notes = notes.filter(n => n.id !== id);
  store.set("orbix.notes", notes);
  renderNotes();
  renderStats();
  toast("Catatan dihapus.", "success");
});

/* ---------- Settings ---------- */
function fillSettings() {
  $("#setEndpoint").value = settings.endpoint;
  $("#setModel").value = settings.model;
  $("#setKey").value = getKey();
  $("#setMotion").checked = settings.motion;
  $("#setSmooth").checked = settings.smooth;
}

function updateStatus() {
  const el = $("#apiStatus");
  const ready = !!(settings.endpoint && settings.model && getKey());
  el.classList.toggle("ok", ready);
  el.querySelector("span").textContent = ready ? "API siap" : "Belum dikonfigurasi";
}

function saveSettings() {
  const endpoint = $("#setEndpoint").value.trim().replace(/\/+$/, "");
  try {
    new URL(endpoint);
  } catch {
    return toast("Endpoint harus URL lengkap, contoh https://api.openai.com/v1", "error");
  }
  if (!endpoint.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(endpoint)) {
    return toast("Gunakan HTTPS untuk endpoint.", "error");
  }
  settings.endpoint = endpoint;
  settings.model = $("#setModel").value.trim() || DEFAULTS.model;
  const key = $("#setKey").value.trim();
  if (key) store.set(KEY_STORE, key);
  else store.del(KEY_STORE);
  persist();
  updateStatus();
  toast("Pengaturan disimpan.", "success");
}

$("#saveSettingsBtn").addEventListener("click", saveSettings);

confirmButton($("#clearCredBtn"), () => {
  store.del(KEY_STORE);
  $("#setKey").value = "";
  updateStatus();
  toast("API key dihapus dari perangkat.", "success");
});

$("#toggleKeyBtn").addEventListener("click", () => {
  const input = $("#setKey");
  input.type = input.type === "password" ? "text" : "password";
});

$$(".chip[data-theme-set]").forEach(btn => btn.addEventListener("click", () => {
  settings.theme = btn.dataset.themeSet;
  p

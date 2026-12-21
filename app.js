/* Mlauncher.UK.NF Interactive Preview, Live Downloads & OS Build Uploads */

const DEMO_INSTANCES = [
  { id: "1", name: "Survival SMP", mc: "26.3", loader: "fabric", loaderVer: "0.16.10", mods: 14, played: "18.4h" },
  { id: "2", name: "Bedrock Survival", mc: "1.26.65.1", loader: "bedrock", loaderVer: "Windows UWP", mods: 0, played: "9.1h" },
  { id: "3", name: "Create Tech Pack", mc: "1.21.4", loader: "neoforge", loaderVer: "21.4.82", mods: 42, played: "31.0h" },
  { id: "4", name: "Classic Modded", mc: "1.20.1", loader: "forge", loaderVer: "47.3.0", mods: 28, played: "12.5h" },
];

const DEMO_ADDONS = [
  { id: "iris", title: "Iris Shaders", author: "coderbot", downloads: "197.9M", deps: "Sodium, Fabric API", desc: "Modern shader loader for Minecraft compatible with OptiFine shader packs." },
  { id: "sodium", title: "Sodium", author: "jellysquid3", downloads: "257.1M", deps: "Fabric API", desc: "High-performance rendering engine that boosts frame rates and removes stutter." },
  { id: "modmenu", title: "Mod Menu", author: "Prospector", downloads: "164.2M", deps: "Fabric API", desc: "Adds a clean in-game menu to view and configure installed mods." },
  { id: "xaero", title: "Xaero's Minimap", author: "thexaero", downloads: "122.3M", deps: "Fabric API", desc: "Real-time minimap, waypoints, and entity radar inside Minecraft." },
];

const DEFAULT_STATS = { total: 0, windows: 0, linux: 0, android: 0, other: 0 };
const PLATFORMS = ["windows", "linux", "android", "other"];
const COUNTER_STATE_KEY = "mlauncher_uk_nf_dl_guard_v1";
const PUBLISH_DELAY_MS = 180 * 1000; // 3 minutes before downloader's own browser reflects their hit on refresh
const SPAM_COOLDOWN_MS = 1800 * 1000; // 30 min anti-spam per downloader per OS

// Shared global counter providers (work across ALL visitors/devices on static GitHub Pages)
const GLOBAL_NAMESPACE = "mlauncher-uk-nf-dl-v1";
const GLOBAL_PROVIDERS = [
  {
    name: "abacus",
    getUrl: (bucket) => `https://abacus.jasoncameron.dev/get/${GLOBAL_NAMESPACE}/${bucket}`,
    hitUrl: (bucket) => `https://abacus.jasoncameron.dev/hit/${GLOBAL_NAMESPACE}/${bucket}`,
  },
  {
    name: "countapi",
    getUrl: (bucket) => `https://countapi.mileshilliard.com/api/v1/get/${GLOBAL_NAMESPACE.replace(/-/g, "_")}_${bucket}`,
    hitUrl: (bucket) => `https://countapi.mileshilliard.com/api/v1/hit/${GLOBAL_NAMESPACE.replace(/-/g, "_")}_${bucket}`,
  },
];

let statsCache = { ...DEFAULT_STATS };
let hasLocalApi = false;
let demoFilter = "all";
let launchTimer = null;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg) {
  const el = document.getElementById("webToast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 3600);
}

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function renderStats(stats, builds) {
  statsCache = { ...DEFAULT_STATS, ...stats };

  const setNum = (id, n) => {
    const el = document.getElementById(id);
    if (el) el.textContent = Number(n || 0).toLocaleString();
  };

  setNum("heroTotalDownloads", statsCache.total);
  setNum("hubTotalDownloads", statsCache.total);
  setNum("modalTotalDownloads", statsCache.total);
  setNum("dlCountWindows", statsCache.windows);
  setNum("modalWinCount", statsCache.windows);
  setNum("dlCountLinux", statsCache.linux);
  setNum("modalLinuxCount", statsCache.linux);
  setNum("dlCountAndroid", statsCache.android);
  setNum("modalAndroidCount", statsCache.android);
  setNum("dlCountOther", statsCache.other);

  if (builds) {
    const map = [
      ["windows", "buildInfoWindows", "setup.exe (Includes Python 3.12 + Auto-Setup)"],
      ["linux", "buildInfoLinux", "MLauncher-Linux-v1.0.0.tar.gz"],
      ["android", "buildInfoAndroid", "MLauncher-Android-v1.0.0.zip (upload your .apk)"],
      ["other", "buildInfoOther", "MLauncher-Universal-v1.0.0.zip"],
    ];
    for (const [key, elId, fallback] of map) {
      const el = document.getElementById(elId);
      const info = builds[key];
      if (!el) continue;
      if (info && info.uploaded && info.filename) {
        const hashNote = info.sha256 ? ` · SHA256: ${info.sha256.slice(0, 12)}…` : "";
        el.textContent = `Uploaded: ${info.filename} (${formatBytes(info.size_bytes)})${hashNote}`;
      } else if (info && info.sha256) {
        el.textContent = `Ready: ${fallback} · SHA256: ${info.sha256.slice(0, 12)}…`;
      } else {
        el.textContent = `Ready: ${fallback}`;
      }
    }
  }
}

function readGuardState() {
  try {
    const raw = localStorage.getItem(COUNTER_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        lastByBucket: parsed.lastByBucket && typeof parsed.lastByBucket === "object" ? parsed.lastByBucket : {},
        selfHolds: Array.isArray(parsed.selfHolds) ? parsed.selfHolds : [],
      };
    }
  } catch {}
  return { lastByBucket: {}, selfHolds: [] };
}

function writeGuardState(state) {
  try {
    localStorage.setItem(COUNTER_STATE_KEY, JSON.stringify(state));
  } catch {}
}

function applySelfHold(globalStats) {
  const now = Date.now();
  const guard = readGuardState();
  const activeHolds = guard.selfHolds.filter((h) => h && typeof h.releaseAt === "number" && now < h.releaseAt);
  if (activeHolds.length !== guard.selfHolds.length) {
    guard.selfHolds = activeHolds;
    writeGuardState(guard);
  }
  const adjusted = { ...globalStats };
  for (const h of activeHolds) {
    const b = PLATFORMS.includes(h.bucket) ? h.bucket : "windows";
    adjusted[b] = Math.max(0, Number(adjusted[b] || 0) - 1);
  }
  adjusted.total = PLATFORMS.reduce((sum, b) => sum + Number(adjusted[b] || 0), 0);
  return adjusted;
}

async function fetchBucketCount(provider, bucket) {
  const res = await fetch(provider.getUrl(bucket), {
    method: "GET",
    mode: "cors",
    cache: "no-store",
  });
  if (res.status === 404) return 0; // Key has not been incremented yet -> 0 downloads
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const val = Number(data && data.value);
  return Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
}

async function fetchGlobalStats() {
  for (const provider of GLOBAL_PROVIDERS) {
    try {
      const values = await Promise.all(PLATFORMS.map((b) => fetchBucketCount(provider, b)));
      const stats = {
        windows: values[0],
        linux: values[1],
        android: values[2],
        other: values[3],
        total: values[0] + values[1] + values[2] + values[3],
      };
      return stats;
    } catch {
      // Try next failover provider
    }
  }
  return { ...DEFAULT_STATS };
}

function recordGlobalDownload(bucket) {
  const safeBucket = PLATFORMS.includes(bucket) ? bucket : "windows";
  const now = Date.now();
  const guard = readGuardState();
  const lastTs = Number(guard.lastByBucket[safeBucket] || 0);

  // Anti-spam: same visitor spamming the download button still gets setup.exe every time,
  // but only 1 download per 30-minute window increments the shared global counter.
  if (now - lastTs < SPAM_COOLDOWN_MS) {
    return false;
  }

  guard.lastByBucket[safeBucket] = now;
  guard.selfHolds.push({ bucket: safeBucket, releaseAt: now + PUBLISH_DELAY_MS });
  writeGuardState(guard);

  // Fire global increment immediately with keepalive so it completes even if visitor closes the tab right away.
  // Primary provider first, automatic failover if unreachable.
  (async () => {
    for (const provider of GLOBAL_PROVIDERS) {
      try {
        const res = await fetch(provider.hitUrl(safeBucket), {
          method: "GET",
          mode: "cors",
          cache: "no-store",
          keepalive: true,
        });
        if (res.ok) return;
      } catch {
        // Try fallback provider
      }
    }
  })();

  return true;
}

async function fetchDownloadStats() {
  // Only runs on initial page load / manual refresh (NEVER auto-changes when clicking Download!)
  const isLocalServerHost =
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "::1" ||
    window.location.port === "8080";

  if (window.location.protocol.startsWith("http") && isLocalServerHost) {
    try {
      const res = await fetch("/api/downloads", { cache: "no-store" });
      if (res.ok) {
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("application/json")) {
          const data = await res.json();
          if (data && data.ok) {
            hasLocalApi = true;
            renderStats(data.stats, data.builds);
            return;
          }
        }
      }
    } catch {
      // Fall through to shared global cloud counter
    }
  }

  hasLocalApi = false;
  const globalStats = await fetchGlobalStats();
  renderStats(applySelfHold(globalStats), null);
}

async function triggerOsDownload(platform) {
  const bucket = platform === "setup.exe" || platform.startsWith("windows") ? "windows" : platform;
  const isWinSetup = platform === "windows" || platform === "setup.exe" || platform === "windows-portable";

  // 1. Local Python serve.py mode (full server-side download & anti-spam 3-min delayed ledger)
  if (hasLocalApi) {
    const a = document.createElement("a");
    a.href = `/api/download/${encodeURIComponent(platform === "windows" ? "setup.exe" : platform)}?t=${Date.now()}`;
    a.download = isWinSetup && platform !== "windows-portable" ? "setup.exe" : "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(isWinSetup ? "Downloading setup.exe — run it to install MLauncher!" : `Downloading MLauncher for ${platform}...`);
    return;
  }

  // 2. Static global hosting mode (Mlauncher.UK.NF / GitHub Pages)
  if (!isWinSetup) {
    showToast("Windows setup.exe is available now — Linux & Android builds are coming soon!");
    return;
  }

  // Always let the user download setup.exe every time they click — WITHOUT auto-changing the displayed counter.
  // Legitimate downloads increment the shared global counter so ALL visitors (and you) see the count!
  recordGlobalDownload(bucket);

  const a = document.createElement("a");
  a.href = "setup.exe";
  a.download = "setup.exe";
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast("Downloading setup.exe — run it to install MLauncher!");
}

async function uploadOsBuild(platform, file) {
  if (!file) return;
  let token = "";
  try {
    token = sessionStorage.getItem("mlauncher_owner_token") || "";
  } catch {}
  if (!token) {
    token = (window.prompt("Enter your Owner Upload Token (printed in Preview_Website.bat console):") || "").trim();
    if (!token) {
      showToast("Upload cancelled — Owner Upload Token is required.");
      return;
    }
  }
  showToast(`Uploading ${file.name} for ${platform}...`);
  try {
    const res = await fetch(`/api/upload/${encodeURIComponent(platform)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name),
        "X-Admin-Token": token,
      },
      body: file,
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      try {
        sessionStorage.setItem("mlauncher_owner_token", token);
      } catch {}
      renderStats(data.stats, data.builds);
      showToast(`Verified & uploaded ${data.filename} for ${platform}!`);
    } else {
      if (res.status === 401) {
        try {
          sessionStorage.removeItem("mlauncher_owner_token");
        } catch {}
      }
      showToast(data.error || "Upload rejected.");
    }
  } catch {
    showToast("Start Preview_Website.bat to upload custom build files.");
  }
}

function renderDemoInstances() {
  const grid = document.getElementById("demoInstancesGrid");
  const list = DEMO_INSTANCES.filter((i) => demoFilter === "all" || i.loader === demoFilter);
  grid.innerHTML = list
    .map((inst) => {
      const loaderLabel = inst.loader === "neoforge" ? "NeoForge" : inst.loader[0].toUpperCase() + inst.loader.slice(1);
      return `
        <div class="demo-card">
          <div>
            <h4>${escapeHtml(inst.name)}</h4>
            <div class="demo-tags">
              <span class="demo-tag">${escapeHtml(inst.mc)}</span>
              <span class="demo-tag ${escapeHtml(inst.loader)}">${escapeHtml(loaderLabel)}${inst.loaderVer ? " · " + escapeHtml(inst.loaderVer) : ""}</span>
            </div>
          </div>
          <div class="demo-card-foot">
            <span class="muted" style="font-size:12px">${inst.loader === "bedrock" ? "Bedrock Edition" : `${Number(inst.mods)} mods`} · ${escapeHtml(inst.played)}</span>
            <button class="btn btn-primary btn-sm" data-demo-launch="${escapeHtml(inst.id)}">Launch</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderDemoAddons() {
  const grid = document.getElementById("demoAddonsGrid");
  grid.innerHTML = DEMO_ADDONS.map(
    (mod) => `
    <div class="demo-card">
      <div>
        <h4>${escapeHtml(mod.title)}</h4>
        <span class="muted" style="font-size:12px">by ${escapeHtml(mod.author)} · ${escapeHtml(mod.downloads)} downloads</span>
      </div>
      <p class="muted" style="font-size:12.5px">${escapeHtml(mod.desc)}</p>
      <div class="demo-card-foot">
        <div class="demo-btn-group">
          <button class="btn btn-deps-glow btn-sm" data-demo-addon="${escapeHtml(mod.title)}" data-with-deps="true">With dependencies</button>
          <button class="btn btn-primary btn-sm" data-demo-addon="${escapeHtml(mod.title)}" data-with-deps="false">Install</button>
        </div>
      </div>
    </div>
  `
  ).join("");
}

function simulateLaunch(inst) {
  if (launchTimer) clearInterval(launchTimer);
  const wrap = document.getElementById("demoProgress");
  const pill = document.getElementById("demoProgressPill");
  const msg = document.getElementById("demoProgressMsg");
  const bar = document.getElementById("demoBarFill");

  wrap.classList.remove("hidden");
  const steps =
    inst.loader === "bedrock"
      ? [
          { pct: 35, pill: "Preparing", text: `Preparing Bedrock ${inst.mc} for ${inst.name}...` },
          { pct: 80, pill: "Preparing", text: "Verifying isolated behavior & resource pack folders..." },
          { pct: 100, pill: "Running", text: `${inst.name} (Bedrock ${inst.mc}) launched (Mlauncher.UK.NF preview)` },
        ]
      : [
          { pct: 25, pill: "Preparing", text: `Checking Java runtime for Minecraft ${inst.mc}...` },
          { pct: 60, pill: "Preparing", text: `Verifying ${inst.loader} libraries & assets...` },
          { pct: 90, pill: "Preparing", text: `Loading ${inst.mods} isolated mods...` },
          { pct: 100, pill: "Running", text: `${inst.name} is running (Mlauncher.UK.NF preview)` },
        ];
  let idx = 0;
  const step = () => {
    pill.textContent = steps[idx].pill;
    msg.textContent = steps[idx].text;
    bar.style.width = `${steps[idx].pct}%`;
    idx += 1;
    if (idx >= steps.length) {
      clearInterval(launchTimer);
      launchTimer = null;
    }
  };
  step();
  launchTimer = setInterval(step, 650);
}

document.addEventListener("DOMContentLoaded", () => {
  renderDemoInstances();
  renderDemoAddons();
  fetchDownloadStats();

  // OS Chooser Dialog
  const osDialog = document.getElementById("osDialog");
  const winSub = document.getElementById("osWinSubchoices");
  const openOsDialog = (expandWin = false) => {
    winSub.classList.toggle("hidden", !expandWin);
    osDialog.showModal();
  };
  document.getElementById("heroDownloadWinBtn").addEventListener("click", () => openOsDialog(true));
  document.getElementById("heroOtherVersionsBtn").addEventListener("click", () => openOsDialog(false));
  document.getElementById("topbarDownloadBtn").addEventListener("click", () => openOsDialog(true));
  document.getElementById("openOsChooserFromHubBtn").addEventListener("click", () => openOsDialog(false));
  document.getElementById("closeOsDialogBtn").addEventListener("click", () => osDialog.close());
  document.getElementById("osWinExpandBtn").addEventListener("click", () => {
    winSub.classList.toggle("hidden");
  });

  // Download buttons everywhere
  document.querySelectorAll("[data-download-os]").forEach((btn) => {
    btn.addEventListener("click", () => triggerOsDownload(btn.dataset.downloadOs));
  });

  // Owner Upload build inputs
  document.querySelectorAll("[data-upload-os]").forEach((input) => {
    input.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) uploadOsBuild(input.dataset.uploadOs, file);
      input.value = "";
    });
  });

  // Slim icon rail tabs in interactive demo
  document.querySelectorAll(".demo-rail-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.demoTab;
      document.querySelectorAll(".demo-rail-btn").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".demo-panel").forEach((p) => p.classList.toggle("active", p.id === `demo-tab-${tab}`));
    });
  });

  // Instance loader filters
  document.querySelectorAll("#demoFilters .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#demoFilters .chip").forEach((c) => c.classList.toggle("active", c === chip));
      demoFilter = chip.dataset.f;
      renderDemoInstances();
    });
  });

  // Simulated launch
  document.getElementById("demoInstancesGrid").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-demo-launch]");
    if (!btn) return;
    const inst = DEMO_INSTANCES.find((i) => i.id === btn.dataset.demoLaunch);
    if (inst) simulateLaunch(inst);
  });

  // Simulated addon install buttons
  document.getElementById("demoAddonsGrid").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-demo-addon]");
    if (!btn) return;
    const withDeps = btn.dataset.withDeps === "true";
    btn.textContent = withDeps ? "Installed + Deps ✓" : "Installed ✓";
    btn.disabled = true;
  });

  // Simulated Server owner commands
  document.querySelectorAll("[data-demo-srv-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const log = document.getElementById("demoServerLog");
      const cmd = btn.dataset.demoSrvCmd;
      const ts = new Date().toTimeString().slice(0, 8);
      log.textContent += `\n[${ts}] > ${cmd}\n[${ts}] [Server] Executed "${cmd}"`;
      log.scrollTop = log.scrollHeight;
    });
  });

  // Demo mode switcher (Dark / OLED / Light)
  document.querySelectorAll("[data-demo-mode-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-demo-mode-btn]").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("demoWindowFrame").setAttribute("data-demo-mode", btn.dataset.demoModeBtn);
    });
  });

  // Copy buttons
  document.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        const orig = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = orig), 1500);
      } catch {
        btn.textContent = "Select & Copy";
      }
    });
  });

  // Setup guide modal
  const dialog = document.getElementById("guideDialog");
  document.getElementById("openLaunchGuideBtn").addEventListener("click", () => dialog.showModal());
  document.getElementById("closeGuideBtn").addEventListener("click", () => dialog.close());
});

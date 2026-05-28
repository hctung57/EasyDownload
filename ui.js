const linksInput = document.getElementById("links");
const zipBtn = document.getElementById("zipBtn");
const mergeBtn = document.getElementById("mergeBtn");
const cancelBtn = document.getElementById("cancelBtn");
const statusText = document.getElementById("statusText");
const countText = document.getElementById("countText");
const progressBar = document.getElementById("progress");
const progressPercent = document.getElementById("progressPercent");
const errorBox = document.getElementById("errorBox");
const fileList = document.getElementById("fileList");
const filterButtons = Array.from(document.querySelectorAll(".chip"));
const confirmModal = document.getElementById("confirmModal");
const confirmMessage = document.getElementById("confirmMessage");
const confirmOk = document.getElementById("confirmOk");
const confirmCancel = document.getElementById("confirmCancel");

const MAX_LINKS = 1000;
let currentLinks = [];
const fileState = new Map();
const linkIndex = new Map();
let currentFilter = "all";

filterButtons.forEach((button) => {
  button.addEventListener("click", () => {
    filterButtons.forEach((btn) => btn.classList.remove("active"));
    button.classList.add("active");
    currentFilter = button.dataset.filter || "all";
    applyFilter();
  });
});

zipBtn.addEventListener("click", () => startJob("zip"));
mergeBtn.addEventListener("click", () => startJob("merge"));
cancelBtn.addEventListener("click", cancelJob);

checkBackground();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) {
    return;
  }
  if (message.type === "confirm-download") {
    const failed = Number(message.failedCount || 0);
    const total = Number(message.total || 0);
    const label = message.action === "merge" ? "merged PDF" : "ZIP";
    showConfirm(
      `There are ${failed} failed links out of ${total}. The ${label} will exclude those files. Continue?`
    ).then((confirmed) => sendResponse({ ok: confirmed }));
    return true;
  }
  if (message.type === "progress") {
    updateStatus(message.job, message.stage, message.currentUrl);
  }
  return false;
});

async function startJob(action) {
  const links = parseLinks(linksInput.value);
  const invalid = links.filter((link) => !isValidUrl(link));
  if (invalid.length > 0) {
    setStatus("Invalid link format.", 0, links.length);
    showErrors(invalid.map((link) => ({ url: link, message: "Invalid URL" })));
    return;
  }
  if (links.length === 0) {
    setStatus("Paste at least one link.", 0, 0);
    return;
  }
  if (links.length > MAX_LINKS) {
    setStatus(`Too many links (max ${MAX_LINKS}).`, 0, 0);
    return;
  }

  currentLinks = links;
  initFileList(links);
  setRunning(true);
  clearErrors();
  setStatus("Starting...", 0, links.length);

  chrome.runtime.sendMessage(
    {
      type: "start",
      action,
      links,
      zipName: "",
      mergeName: ""
    },
    (response) => {
      if (chrome.runtime.lastError) {
        setRunning(false);
        setStatus(chrome.runtime.lastError.message || "Message failed.", 0, links.length);
        return;
      }
      if (!response || !response.ok) {
        setRunning(false);
        setStatus(response?.error || "Failed to start.", 0, links.length);
      }
    }
  );
}

function showConfirm(message) {
  return new Promise((resolve) => {
    confirmMessage.textContent = message;
    confirmModal.classList.remove("hidden");

    const cleanup = (result) => {
      confirmModal.classList.add("hidden");
      confirmOk.removeEventListener("click", onOk);
      confirmCancel.removeEventListener("click", onCancel);
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);

    confirmOk.addEventListener("click", onOk);
    confirmCancel.addEventListener("click", onCancel);
  });
}

function cancelJob() {
  chrome.runtime.sendMessage({ type: "cancel" }, (response) => {
    if (chrome.runtime.lastError) {
      setStatus(chrome.runtime.lastError.message || "Cancel failed.", 0, 0);
      return;
    }
    if (response && response.ok) {
      setStatus("Cancelled", 0, 0);
    }
  });
}

function checkBackground() {
  chrome.runtime.sendMessage({ type: "status" }, (response) => {
    if (chrome.runtime.lastError) {
      setStatus(chrome.runtime.lastError.message || "Background unavailable.", 0, 0);
      return;
    }
    if (!response || !response.ok) {
      setStatus("Background not responding.", 0, 0);
      return;
    }
    setStatus("Ready", 0, 0);
  });
}

function parseLinks(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function isValidUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (error) {
    return false;
  }
}

function updateStatus(job, stage, currentUrl) {
  if (!job) {
    return;
  }
  const completed = job.completed || 0;
  const total = job.total || 0;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  progressBar.value = percent;
  progressPercent.textContent = `${percent}%`;

  if (stage === "start") {
    setStatus("Running...", completed, total);
  } else if (stage === "progress") {
    setStatus("Running...", completed, total);
  } else if (stage === "error") {
    setStatus("Some files failed", completed, total);
  } else if (stage === "done") {
    setStatus(job.cancelled ? "Cancelled" : "Done", completed, total);
    setRunning(false);
  }

  if (job.errors && job.errors.length > 0) {
    showErrors(job.errors);
  }

  if (currentUrl) {
    const isFailed = job.errors?.some((item) => item.url === currentUrl);
    if (stage === "processing") {
      setFileState(currentUrl, "processing");
    } else {
      setFileState(currentUrl, isFailed ? "failed" : "done");
    }
  }
}

function setRunning(running) {
  zipBtn.disabled = running;
  mergeBtn.disabled = running;
  cancelBtn.disabled = !running;
}

function setStatus(text, completed, total) {
  statusText.textContent = text;
  countText.textContent = `${completed} / ${total}`;
}

function showErrors(errors) {
  errorBox.hidden = false;
  errorBox.textContent = errors
    .slice(0, 10)
    .map((item) => `- ${item.url}: ${item.message}`)
    .join("\n");
}

function clearErrors() {
  errorBox.hidden = true;
  errorBox.textContent = "";
}

function initFileList(links) {
  fileState.clear();
  linkIndex.clear();
  fileList.innerHTML = "";
  links.forEach((link, index) => {
    linkIndex.set(link, index + 1);
    fileState.set(link, "queued");
    fileList.appendChild(buildFileItem(link, "queued"));
  });
  applyFilter();
}

function setFileState(link, state) {
  fileState.set(link, state);
  const item = fileList.querySelector(`[data-url="${cssEscape(link)}"]`);
  if (!item) {
    return;
  }
  item.classList.remove("queued", "processing", "done", "failed");
  item.classList.add(state);
  item.dataset.state = state;
  const stateEl = item.querySelector(".state");
  if (stateEl) {
    stateEl.textContent = labelForState(state);
  }
  applyFilter();
}

function buildFileItem(link, state) {
  const item = document.createElement("li");
  item.className = `file-item ${state}`;
  item.dataset.url = link;
  item.dataset.state = state;

  const index = document.createElement("span");
  index.className = "index";
  index.textContent = String(linkIndex.get(link) || "--").padStart(2, "0");

  const label = document.createElement("span");
  label.className = "label";
  label.textContent = deriveDisplayName(link);

  const status = document.createElement("span");
  status.className = "state";
  status.textContent = labelForState(state);

  item.appendChild(index);
  item.appendChild(label);
  item.appendChild(status);
  return item;
}

function applyFilter() {
  const items = fileList.querySelectorAll(".file-item");
  items.forEach((item) => {
    const state = item.dataset.state || "queued";
    const isFailed = state === "failed";
    const show = currentFilter === "all" || (currentFilter === "failed" && isFailed);
    item.style.display = show ? "grid" : "none";
  });
}

function deriveDisplayName(link) {
  try {
    const url = new URL(link);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
    return url.hostname;
  } catch (error) {
    return link;
  }
}

function labelForState(state) {
  if (state === "done") {
    return "Done";
  }
  if (state === "failed") {
    return "Failed";
  }
  if (state === "processing") {
    return "Processing";
  }
  return "Queued";
}

function cssEscape(value) {
  if (window.CSS && window.CSS.escape) {
    return window.CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}



importScripts("vendor/jszip.min.js");
importScripts("vendor/pdf-lib.min.js");

const MAX_LINKS = 1000;
const MAX_SIZE_BYTES = 10 * 1024 * 1024;
const DEFAULT_BATCH_SIZE = 5;
const BATCH_DELAY_MS = 500;
const ZIP_DEFAULT_PREFIX = "pdfs_";
const MERGE_DEFAULT_PREFIX = "merged_";

let currentJob = null;

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("ui.html") });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === "start") {
    if (currentJob && currentJob.running) {
      sendResponse({ ok: false, error: "Job already running" });
      return false;
    }

    startJob(message)
      .then(() => {
        sendResponse({ ok: true });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: error.message || "Failed to start" });
      });

    return true;
  }

  if (message && message.type === "cancel") {
    if (currentJob) {
      currentJob.cancelled = true;
      for (const controller of currentJob.controllers) {
        controller.abort();
      }
      sendResponse({ ok: true });
    } else {
      sendResponse({ ok: false, error: "No active job" });
    }
    return false;
  }

  if (message && message.type === "status") {
    sendResponse({ ok: true, job: currentJob ? snapshotJob(currentJob) : null });
    return false;
  }

  return false;
});

async function startJob(message) {
  if (!globalThis.JSZip || !globalThis.PDFLib) {
    throw new Error("Missing vendor libraries (JSZip, PDFLib). See README.");
  }

  const links = Array.isArray(message.links) ? message.links : [];
  const action = message.action === "merge" ? "merge" : "zip";
  const batchSize = DEFAULT_BATCH_SIZE;
  const zipName = defaultName(ZIP_DEFAULT_PREFIX, "zip");
  const mergeName = defaultName(MERGE_DEFAULT_PREFIX, "pdf");

  if (links.length === 0) {
    throw new Error("No links provided");
  }
  if (links.length > MAX_LINKS) {
    throw new Error(`Too many links (max ${MAX_LINKS})`);
  }

  currentJob = {
    running: true,
    cancelled: false,
    action,
    total: links.length,
    processed: 0,
    succeeded: 0,
    errors: [],
    controllers: [],
    startedAt: Date.now()
  };

  notifyProgress("start", currentJob);

  if (action === "zip") {
    const zip = new JSZip();
    await processLinks(links, batchSize, (item) => {
      zip.file(item.filename, item.bytes);
    });

    if (currentJob.cancelled) {
      finishJob("cancelled");
      return;
    }

    const zipBlob = await zip.generateAsync({ type: "blob" });
    const ok = await confirmDownloadIfErrors();
    if (!ok) {
      finishJob("cancelled");
      return;
    }
    await downloadBlob(zipBlob, ensureExtension(zipName, ".zip"));
    finishJob("done");
    return;
  }

  const merged = await PDFLib.PDFDocument.create();
  await processLinks(links, batchSize, async (item) => {
    const doc = await PDFLib.PDFDocument.load(item.bytes);
    const pages = await merged.copyPages(doc, doc.getPageIndices());
    for (const page of pages) {
      merged.addPage(page);
    }
  });

  if (currentJob.cancelled) {
    finishJob("cancelled");
    return;
  }

  const mergedBytes = await merged.save();
  const mergedBlob = new Blob([mergedBytes], { type: "application/pdf" });
  const ok = await confirmDownloadIfErrors();
  if (!ok) {
    finishJob("cancelled");
    return;
  }
  await downloadBlob(mergedBlob, ensureExtension(mergeName, ".pdf"));
  finishJob("done");
}

async function processLinks(links, batchSize, onItem) {
  for (let index = 0; index < links.length; index += batchSize) {
    if (currentJob.cancelled) {
      break;
    }
    const batch = links.slice(index, index + batchSize);
    const results = await Promise.all(
      batch.map(async (url) => {
        if (currentJob.cancelled) {
          return { ok: false, url, error: new Error("Cancelled") };
        }
        try {
          notifyProgress("processing", currentJob, url);
          const item = await fetchPdf(url);
          return { ok: true, item };
        } catch (error) {
          return { ok: false, url, error };
        }
      })
    );

    for (const result of results) {
      if (currentJob.cancelled) {
        break;
      }
      currentJob.processed += 1;
      if (result.ok) {
        await onItem(result.item);
        currentJob.succeeded += 1;
      } else {
        recordError(result.url, result.error);
      }
      notifyProgress("progress", currentJob, result.ok ? result.item.url : result.url);
    }

    if (!currentJob.cancelled && index + batchSize < links.length) {
      await delay(BATCH_DELAY_MS);
    }
  }
}

async function fetchPdf(url) {
  const controller = new AbortController();
  currentJob.controllers.push(controller);

  try {
    const headResponse = await fetch(url, { method: "HEAD", signal: controller.signal });
    if (headResponse.ok) {
      const length = Number(headResponse.headers.get("content-length") || "0");
      if (length && length > MAX_SIZE_BYTES) {
        throw new Error("File exceeds 10 MB limit");
      }
    }
  } catch (error) {
    if (error.name === "AbortError") {
      throw error;
    }
  }

  const response = await fetch(url, { signal: controller.signal });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_SIZE_BYTES) {
    throw new Error("File exceeds 10 MB limit");
  }

  const contentType = response.headers.get("content-type") || "";
  if (!isPdfBytes(arrayBuffer) && !contentType.toLowerCase().includes("pdf")) {
    throw new Error("Response is not a PDF");
  }

  const filename = deriveFilename(url, contentType);
  return { url, filename, bytes: arrayBuffer };
}

function isPdfBytes(buffer) {
  if (!buffer || buffer.byteLength < 4) {
    return false;
  }
  const header = new Uint8Array(buffer.slice(0, 4));
  return header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46;
}

function recordError(url, error) {
  currentJob.errors.push({ url, message: error.message || "Unknown error" });
}

function notifyProgress(stage, job, currentUrl) {
  chrome.runtime.sendMessage({
    type: "progress",
    stage,
    job: snapshotJob(job),
    currentUrl: currentUrl || null
  });
}

function snapshotJob(job) {
  return {
    running: job.running,
    cancelled: job.cancelled,
    action: job.action,
    total: job.total,
    completed: job.processed,
    succeeded: job.succeeded,
    errors: job.errors.slice(0, 50),
    startedAt: job.startedAt
  };
}

async function downloadBlob(blob, filename) {
  const buffer = await blob.arrayBuffer();
  const mimeType = blob.type || "application/octet-stream";
  const base64 = arrayBufferToBase64(buffer);
  const url = `data:${mimeType};base64,${base64}`;
  await chrome.downloads.download({
    url,
    filename,
    saveAs: true
  });
}

async function confirmDownloadIfErrors() {
  if (!currentJob || currentJob.errors.length === 0) {
    return true;
  }
  const response = await sendMessageAsync({
    type: "confirm-download",
    failedCount: currentJob.errors.length,
    total: currentJob.total,
    action: currentJob.action
  });
  return Boolean(response && response.ok);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function sendMessageAsync(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function finishJob(status) {
  if (currentJob) {
    currentJob.running = false;
    currentJob.status = status;
  }
  notifyProgress("done", currentJob);
}

function deriveFilename(urlString, contentType) {
  let name = "file.pdf";
  try {
    const url = new URL(urlString);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length > 0) {
      name = parts[parts.length - 1];
    }
  } catch (error) {
    name = "file.pdf";
  }

  name = sanitizeFilename(name);
  if (!name.toLowerCase().endsWith(".pdf")) {
    if (contentType && contentType.includes("pdf")) {
      name += ".pdf";
    } else {
      name += ".pdf";
    }
  }
  return name;
}

function sanitizeFilename(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200);
}

function safeName(name) {
  if (typeof name !== "string") {
    return "";
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return "";
  }
  return sanitizeFilename(trimmed);
}

function defaultName(prefix, extension) {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    pad2(now.getMonth() + 1),
    pad2(now.getDate())
  ].join("") + "_" + [pad2(now.getHours()), pad2(now.getMinutes()), pad2(now.getSeconds())].join("");
  return `${prefix}${stamp}.${extension}`;
}

function ensureExtension(name, extension) {
  if (name.toLowerCase().endsWith(extension)) {
    return name;
  }
  return `${name}${extension}`;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(Math.max(number, min), max);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

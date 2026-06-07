const tg = window.Telegram?.WebApp;

const state = {
  items: [],
  profileSeed: crypto.getRandomValues(new Uint32Array(1))[0],
};

const els = {
  tgStatus: document.querySelector("#tgStatus"),
  fileInput: document.querySelector("#fileInput"),
  dropzone: document.querySelector("#dropzone"),
  queue: document.querySelector("#queue"),
  template: document.querySelector("#itemTemplate"),
  preset: document.querySelector("#preset"),
  stripMeta: document.querySelector("#stripMeta"),
  watermark: document.querySelector("#watermark"),
  autoDownload: document.querySelector("#autoDownload"),
  randomizeBtn: document.querySelector("#randomizeBtn"),
  processBtn: document.querySelector("#processBtn"),
  downloadAllBtn: document.querySelector("#downloadAllBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  fileCount: document.querySelector("#fileCount"),
  doneCount: document.querySelector("#doneCount"),
  profileId: document.querySelector("#profileId"),
  crop: document.querySelector("#crop"),
  rotate: document.querySelector("#rotate"),
  color: document.querySelector("#color"),
  noise: document.querySelector("#noise"),
  resize: document.querySelector("#resize"),
  cropValue: document.querySelector("#cropValue"),
  rotateValue: document.querySelector("#rotateValue"),
  colorValue: document.querySelector("#colorValue"),
  noiseValue: document.querySelector("#noiseValue"),
  resizeValue: document.querySelector("#resizeValue"),
};

const presets = {
  soft: { crop: 1, rotate: 0.2, color: 4, noise: 2, resize: 100 },
  balanced: { crop: 3, rotate: 0.4, color: 8, noise: 5, resize: 96 },
  strong: { crop: 7, rotate: 1.1, color: 16, noise: 11, resize: 91 },
  marketplace: { crop: 2, rotate: 0, color: 6, noise: 3, resize: 100 },
};

initTelegram();
bindEvents();
applyPreset("balanced");
updateCounters();

function initTelegram() {
  if (!tg) return;

  tg.ready();
  tg.expand();
  els.tgStatus.textContent = "Telegram mode";
  document.documentElement.style.setProperty("--bg", tg.themeParams.bg_color || "#eef2f7");
  document.documentElement.style.setProperty("--panel", tg.themeParams.secondary_bg_color || "#ffffff");
  document.documentElement.style.setProperty("--text", tg.themeParams.text_color || "#111827");
  document.documentElement.style.setProperty("--muted", tg.themeParams.hint_color || "#64748b");
  document.documentElement.style.setProperty("--accent", tg.themeParams.button_color || "#168acd");

  tg.MainButton.setText("НАДІСЛАТИ ЗВІТ БОТУ");
  tg.MainButton.onClick(sendReportToBot);
}

function bindEvents() {
  els.fileInput.addEventListener("change", () => addFiles(els.fileInput.files));
  els.dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    els.dropzone.classList.add("dragover");
  });
  els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("dragover"));
  els.dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    els.dropzone.classList.remove("dragover");
    addFiles(event.dataTransfer.files);
  });

  els.preset.addEventListener("change", () => applyPreset(els.preset.value));
  els.randomizeBtn.addEventListener("click", randomizeProfile);
  els.processBtn.addEventListener("click", processQueue);
  els.downloadAllBtn.addEventListener("click", downloadAll);
  els.clearBtn.addEventListener("click", clearQueue);

  [els.crop, els.rotate, els.color, els.noise, els.resize].forEach((input) => {
    input.addEventListener("input", updateRangeLabels);
  });
}

function addFiles(fileList) {
  const files = [...fileList].filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/"));
  files.forEach((file) => {
    const item = {
      id: crypto.randomUUID(),
      file,
      type: file.type.startsWith("video/") ? "video" : "image",
      status: "waiting",
      outputBlob: null,
      outputName: makeOutputName(file),
      fingerprint: null,
    };
    state.items.push(item);
    renderItem(item);
  });
  els.fileInput.value = "";
  updateCounters();
}

function renderItem(item) {
  if (state.items.length === 1) els.queue.innerHTML = "";

  const node = els.template.content.firstElementChild.cloneNode(true);
  node.dataset.id = item.id;
  node.querySelector("h3").textContent = item.file.name;
  node.querySelector(".meta").textContent = `${item.type.toUpperCase()} · ${formatBytes(item.file.size)}`;

  const thumb = node.querySelector(".thumb-wrap");
  const media = document.createElement(item.type === "video" ? "video" : "img");
  media.src = URL.createObjectURL(item.file);
  if (item.type === "video") {
    media.muted = true;
    media.controls = false;
    media.playsInline = true;
  }
  thumb.append(media);

  node.querySelector(".process-one").addEventListener("click", () => processItem(item));
  node.querySelector(".download-one").addEventListener("click", () => downloadItem(item));
  els.queue.append(node);
}

async function processQueue() {
  for (const item of state.items) {
    if (item.status !== "done") await processItem(item);
  }
}

async function processItem(item) {
  setItemStatus(item, "processing", "Обробка", 12);
  try {
    if (item.type === "image") {
      item.outputBlob = await processImage(item.file, item.id);
    } else {
      item.outputBlob = await processVideo(item.file, item.id, (progress) => {
        setItemStatus(item, "processing", "Відео", Math.max(12, progress));
      });
    }
    item.fingerprint = await fingerprintBlob(item.outputBlob);
    setItemStatus(item, "done", "Готово", 100);
    replacePreview(item);
    if (els.autoDownload.checked) downloadItem(item);
  } catch (error) {
    console.error(error);
    setItemStatus(item, "error", "Помилка", 100);
  }
  updateCounters();
}

async function processImage(file, salt) {
  const bitmap = await createImageBitmap(file);
  const settings = readSettings();
  const resize = settings.resize / 100;
  const cropRatio = settings.crop / 100;
  const outputWidth = Math.max(1, Math.round(bitmap.width * resize * (1 - cropRatio)));
  const outputHeight = Math.max(1, Math.round(bitmap.height * resize * (1 - cropRatio)));
  const canvas = makeCanvas(outputWidth, outputHeight);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  drawTransformed(ctx, bitmap, outputWidth, outputHeight, settings, salt);
  applyPixelUniqueness(ctx, outputWidth, outputHeight, settings, salt);
  if (settings.watermark) drawWatermark(ctx, outputWidth, outputHeight, salt);

  return canvasToBlob(canvas, "image/jpeg", 0.91);
}

async function processVideo(file, salt, onProgress) {
  const video = document.createElement("video");
  video.src = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  await once(video, "loadedmetadata");

  const settings = readSettings();
  const duration = Math.min(video.duration || 0, 18);
  const width = Math.max(240, Math.round(video.videoWidth * settings.resize / 100));
  const height = Math.max(240, Math.round(video.videoHeight * settings.resize / 100));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const stream = canvas.captureStream(24);
  if (!window.MediaRecorder || !canvas.captureStream) {
    throw new Error("Video processing is not supported in this WebView");
  }

  const mimeType = pickVideoMimeType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  const stopped = once(recorder, "stop");

  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data);
  };

  video.currentTime = 0;
  await once(video, "seeked");
  recorder.start(500);
  await video.play();

  const started = performance.now();
  await new Promise((resolve) => {
    const paint = () => {
      if (video.paused || video.ended || video.currentTime >= duration) {
        if (recorder.state !== "inactive") recorder.stop();
        resolve();
        return;
      }
      drawTransformed(ctx, video, width, height, settings, salt);
      applyPixelUniqueness(ctx, width, height, { ...settings, noise: Math.min(settings.noise, 6) }, salt);
      if (settings.watermark) drawWatermark(ctx, width, height, salt);
      onProgress(Math.min(96, (video.currentTime / duration) * 100));
      requestAnimationFrame(paint);
    };
    paint();

    setTimeout(() => {
      if (!video.paused) video.pause();
    }, Math.max(1000, duration * 1000 + 400));
  });

  if (recorder.state !== "inactive") recorder.stop();
  await stopped;
  URL.revokeObjectURL(video.src);
  const elapsed = performance.now() - started;
  console.info(`Video processed in ${Math.round(elapsed)}ms`);
  return new Blob(chunks, { type: recorder.mimeType || "video/webm" });
}

function makeCanvas(width, height) {
  if (window.OffscreenCanvas) return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function drawTransformed(ctx, source, width, height, settings, salt) {
  const rand = seededRandom(`${state.profileSeed}:${salt}`);
  const rotate = ((rand() > 0.5 ? 1 : -1) * settings.rotate * Math.PI) / 180;
  const colorShift = settings.color;
  const crop = settings.crop / 100;
  const sourceWidth = source.videoWidth || source.width;
  const sourceHeight = source.videoHeight || source.height;
  const cropX = sourceWidth * crop * rand();
  const cropY = sourceHeight * crop * rand();
  const cropW = sourceWidth * (1 - crop);
  const cropH = sourceHeight * (1 - crop);

  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.rotate(rotate);
  ctx.filter = `saturate(${100 + colorShift}%) contrast(${100 + colorShift / 2}%) brightness(${100 + colorShift / 5}%)`;
  ctx.drawImage(source, cropX, cropY, cropW, cropH, -width / 2, -height / 2, width, height);
  ctx.restore();
  ctx.filter = "none";
}

function applyPixelUniqueness(ctx, width, height, settings, salt) {
  if (!settings.noise && !settings.color) return;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const rand = seededRandom(`${salt}:${state.profileSeed}:pixels`);
  const stride = Math.max(4, Math.round(40 - settings.noise * 1.7));
  const colorNudge = Math.round(settings.color / 7);

  for (let i = 0; i < data.length; i += 4 * stride) {
    const nudge = Math.round((rand() - 0.5) * settings.noise);
    data[i] = clamp(data[i] + nudge + colorNudge, 0, 255);
    data[i + 1] = clamp(data[i + 1] + nudge, 0, 255);
    data[i + 2] = clamp(data[i + 2] - nudge, 0, 255);
  }

  ctx.putImageData(imageData, 0, 0);
}

function drawWatermark(ctx, width, height, salt) {
  const text = `mf-${String(hashString(`${salt}:${state.profileSeed}`)).slice(0, 6)}`;
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#111827";
  ctx.lineWidth = 2;
  ctx.font = `${Math.max(12, Math.round(width / 46))}px ui-sans-serif, system-ui`;
  ctx.translate(width - 18, height - 18);
  ctx.rotate(-0.04);
  ctx.strokeText(text, -ctx.measureText(text).width, 0);
  ctx.fillText(text, -ctx.measureText(text).width, 0);
  ctx.restore();
}

function setItemStatus(item, status, label, progress) {
  item.status = status;
  const node = getItemNode(item);
  if (!node) return;
  const badge = node.querySelector(".badge");
  badge.className = `badge ${status}`;
  badge.textContent = label;
  node.querySelector(".progress-track span").style.width = `${progress}%`;
  node.querySelector(".download-one").disabled = status !== "done";
}

function replacePreview(item) {
  const node = getItemNode(item);
  if (!node || !item.outputBlob) return;
  const wrap = node.querySelector(".thumb-wrap");
  wrap.innerHTML = "";
  const url = URL.createObjectURL(item.outputBlob);
  const media = document.createElement(item.type === "video" ? "video" : "img");
  media.src = url;
  if (item.type === "video") {
    media.controls = true;
    media.muted = true;
  }
  wrap.append(media);
  node.querySelector(".meta").textContent += ` · ${formatBytes(item.outputBlob.size)} · ${item.fingerprint.slice(0, 10)}`;
}

function downloadItem(item) {
  if (!item.outputBlob) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(item.outputBlob);
  link.download = item.outputName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function downloadAll() {
  state.items.filter((item) => item.outputBlob).forEach(downloadItem);
}

function clearQueue() {
  state.items = [];
  els.queue.innerHTML = `<div class="empty-state"><h2>Черга порожня</h2><p>Після додавання файлів тут з'являться прев'ю, статуси та кнопки експорту.</p></div>`;
  updateCounters();
}

function sendReportToBot() {
  const payload = {
    action: "mediaforge_report",
    profileId: getProfileId(),
    preset: els.preset.value,
    settings: readSettings(),
    files: state.items.map((item) => ({
      name: item.file.name,
      type: item.type,
      status: item.status,
      outputName: item.outputName,
      fingerprint: item.fingerprint,
      sourceSize: item.file.size,
      outputSize: item.outputBlob?.size || null,
    })),
  };
  tg?.sendData(JSON.stringify(payload));
}

function applyPreset(name) {
  const preset = presets[name];
  if (!preset) return;
  Object.entries(preset).forEach(([key, value]) => {
    els[key].value = value;
  });
  updateRangeLabels();
  updateCounters();
}

function randomizeProfile() {
  state.profileSeed = crypto.getRandomValues(new Uint32Array(1))[0];
  els.crop.value = clamp(Number(els.crop.value) + Math.round(Math.random() * 4 - 2), 0, 12);
  els.rotate.value = clamp((Number(els.rotate.value) + Math.random() * 0.6).toFixed(1), 0, 2);
  els.color.value = clamp(Number(els.color.value) + Math.round(Math.random() * 8 - 3), 0, 25);
  els.noise.value = clamp(Number(els.noise.value) + Math.round(Math.random() * 6 - 2), 0, 18);
  els.resize.value = clamp(Number(els.resize.value) + Math.round(Math.random() * 8 - 4), 80, 112);
  updateRangeLabels();
  updateCounters();
}

function updateRangeLabels() {
  els.cropValue.textContent = `${els.crop.value}%`;
  els.rotateValue.textContent = `${els.rotate.value}°`;
  els.colorValue.textContent = els.color.value;
  els.noiseValue.textContent = els.noise.value;
  els.resizeValue.textContent = `${els.resize.value}%`;
}

function updateCounters() {
  const done = state.items.filter((item) => item.status === "done").length;
  els.fileCount.textContent = state.items.length;
  els.doneCount.textContent = done;
  els.profileId.textContent = getProfileId();
  els.downloadAllBtn.disabled = done === 0;

  if (tg) {
    if (done > 0) tg.MainButton.show();
    else tg.MainButton.hide();
  }
}

function readSettings() {
  return {
    crop: Number(els.crop.value),
    rotate: Number(els.rotate.value),
    color: Number(els.color.value),
    noise: Number(els.noise.value),
    resize: Number(els.resize.value),
    stripMeta: els.stripMeta.checked,
    watermark: els.watermark.checked,
  };
}

function makeOutputName(file) {
  const base = file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "media";
  const ext = file.type.startsWith("video/") ? "webm" : "jpg";
  return `${base}-unique-${Date.now().toString(36)}.${ext}`;
}

async function fingerprintBlob(blob) {
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getProfileId() {
  return hashString(String(state.profileSeed)).toString(36).toUpperCase().slice(0, 6);
}

function getItemNode(item) {
  return els.queue.querySelector(`[data-id="${item.id}"]`);
}

function once(target, eventName) {
  return new Promise((resolve, reject) => {
    target.addEventListener(eventName, resolve, { once: true });
    target.addEventListener("error", reject, { once: true });
  });
}

function pickVideoMimeType() {
  const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value)));
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed) {
  let value = hashString(seed);
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

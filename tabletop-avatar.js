(function attachTabletopAvatar(globalScope) {
  "use strict";

  const STORAGE_KEY = "dnd.tabletopAvatar.v1";
  const VISIBILITY_STORAGE_KEY = "dnd.tabletopAvatarVisible.v1";
  const OUTPUT_SIZE = 512;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const SHARE_MAX_BYTES = 64 * 1024;
  const pointers = new Map();
  let objectUrl = "";
  let lastGesture = null;
  let state = { x: 0, y: 0, scale: 1, minimumScale: 1 };

  function getElements() {
    return {
      button: document.getElementById("tabletop-avatar-button"),
      layout: document.querySelector(".tabletop-health-layout"),
      visibilityToggle: document.getElementById("tabletop-avatar-visibility-toggle"),
      image: document.getElementById("tabletop-avatar-image"),
      placeholder: document.querySelector(".tabletop-avatar__placeholder"),
      file: document.getElementById("tabletop-avatar-file"),
      modal: document.getElementById("tabletop-avatar-modal"),
      crop: document.getElementById("tabletop-avatar-crop"),
      cropImage: document.getElementById("tabletop-avatar-crop-image"),
      cancel: document.getElementById("tabletop-avatar-cancel"),
      confirm: document.getElementById("tabletop-avatar-confirm")
    };
  }

  function renderTransform(elements) {
    const cropSize = elements.crop.clientWidth;
    const halfWidth = elements.cropImage.naturalWidth * state.scale / 2;
    const halfHeight = elements.cropImage.naturalHeight * state.scale / 2;
    state.x = Math.max(cropSize / 2 - halfWidth, Math.min(halfWidth - cropSize / 2, state.x));
    state.y = Math.max(cropSize / 2 - halfHeight, Math.min(halfHeight - cropSize / 2, state.y));
    elements.cropImage.style.transform = `translate(-50%, -50%) translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
  }

  function setSavedAvatar(elements, dataUrl) {
    elements.image.src = dataUrl || "";
    elements.image.hidden = !dataUrl;
    elements.placeholder.hidden = Boolean(dataUrl);
    elements.button.setAttribute("aria-label", dataUrl ? "放大角色頭像" : "選擇角色圖片");
  }

  function setAvatarVisible(elements, visible, persist = false) {
    elements.layout?.classList.toggle("tabletop-health-layout--avatar-collapsed", !visible);
    elements.button.hidden = !visible;
    elements.visibilityToggle.setAttribute("aria-expanded", String(visible));
    elements.visibilityToggle.setAttribute("aria-label", visible ? "收合角色圖片" : "展開角色圖片");
    elements.visibilityToggle.querySelector("span").textContent = visible ? "‹" : "›";
    if (persist) globalScope.dndStorage?.setItem(VISIBILITY_STORAGE_KEY, String(visible));
  }

  async function prepareAvatarForShare(dataUrl) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    let type = "image/webp";
    let previousSize = 0;
    for (const limit of [OUTPUT_SIZE, 384, 256]) {
      const size = Math.min(limit, longest);
      if (size === previousSize) continue;
      previousSize = size;
      canvas.width = Math.max(1, Math.round(image.naturalWidth * size / longest));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * size / longest));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const encode = quality => new Promise(resolve => canvas.toBlob(resolve, type, quality));
      let blob = await encode(type === "image/webp" ? 0.82 : 0.85);
      if (blob?.type !== type && type === "image/webp") {
        type = "image/jpeg";
        blob = await encode(0.85);
      }
      if (blob?.type === type && blob.size > SHARE_MAX_BYTES && size === 384) {
        blob = await encode(type === "image/webp" ? 0.7 : 0.75);
      }
      if (blob?.type === type && blob.size && blob.size <= SHARE_MAX_BYTES) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      }
    }
    throw new Error("無法把角色頭像縮到 64 KiB。");
  }

  async function validateSharedAvatar(dataUrl) {
    const invalid = () => new TypeError("分享的角色頭像格式不正確或過大。");
    if (typeof dataUrl !== "string" || dataUrl.length > 30 + Math.ceil(SHARE_MAX_BYTES / 3) * 4) throw invalid();
    const parts = /^data:image\/(webp|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!parts) throw invalid();
    try {
      const bytes = atob(parts[2]);
      const matchesType = parts[1] === "webp"
        ? bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP"
        : bytes.charCodeAt(0) === 255 && bytes.charCodeAt(1) === 216 && bytes.charCodeAt(2) === 255;
      if (!matchesType || bytes.length > SHARE_MAX_BYTES) throw invalid();
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      if (Math.max(image.naturalWidth, image.naturalHeight) > OUTPUT_SIZE) throw invalid();
    } catch (_error) {
      throw invalid();
    }
  }

  function showSharedAvatar(dataUrl) {
    const elements = getElements();
    setSavedAvatar(elements, dataUrl);
    setAvatarVisible(elements, Boolean(dataUrl));
    elements.button.disabled = !dataUrl;
    elements.file.disabled = true;
    elements.visibilityToggle.disabled = !dataUrl;
    elements.visibilityToggle.title = "";
  }

  async function openAvatar(elements) {
    if (elements.image.hidden) {
      if (!globalScope.SHARE_MODE) elements.file.click();
      return;
    }
    const result = await globalScope.AppDialog.showContent({
      title: "角色頭像",
      variant: "tabletop-avatar-preview",
      trigger: elements.button,
      actions: [
        { label: "關閉", value: false },
        ...(globalScope.SHARE_MODE ? [] : [{ label: "更換圖片", value: "replace" }])
      ],
      renderContent(body) {
        const preview = document.createElement("img");
        preview.className = "tabletop-avatar-preview";
        preview.alt = "角色頭像";
        preview.src = elements.image.src;
        body.appendChild(preview);
      }
    });
    if (result === "replace") elements.file.click();
  }

  function closeCropper(elements) {
    elements.modal.hidden = true;
    elements.modal.inert = true;
    document.documentElement.classList.remove("tabletop-avatar-modal-open");
    pointers.clear();
    lastGesture = null;
    elements.file.value = "";
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = "";
    elements.button.focus();
  }

  function openFile(elements, file) {
    if (!file) return;
    if (!/^image\/(?:jpeg|png|webp)$/.test(file.type) || file.size > MAX_FILE_BYTES) {
      globalScope.AppDialog?.notify?.("請選擇 20MB 以下的 JPG、PNG 或 WebP 圖片。", { tone: "danger" });
      elements.file.value = "";
      return;
    }
    objectUrl = URL.createObjectURL(file);
    elements.cropImage.onload = () => {
      const cropSize = elements.crop.clientWidth;
      const minimumScale = Math.max(
        cropSize / elements.cropImage.naturalWidth,
        cropSize / elements.cropImage.naturalHeight
      );
      state = { x: 0, y: 0, scale: minimumScale, minimumScale };
      renderTransform(elements);
    };
    elements.cropImage.src = objectUrl;
    elements.modal.hidden = false;
    elements.modal.inert = false;
    document.documentElement.classList.add("tabletop-avatar-modal-open");
    elements.cancel.focus();
  }

  function gestureSnapshot() {
    const active = Array.from(pointers.values());
    if (!active.length) return null;
    const center = active.reduce((sum, point) => ({ x: sum.x + point.x / active.length, y: sum.y + point.y / active.length }), { x: 0, y: 0 });
    const distance = active.length > 1 ? Math.hypot(active[0].x - active[1].x, active[0].y - active[1].y) : 0;
    return { center, distance };
  }

  function init() {
    const elements = getElements();
    if (!elements.button || !elements.crop) return;
    elements.button.addEventListener("click", () => openAvatar(elements));
    // Share decoding is asynchronous, so check the hash before reading local images.
    const shareHash = globalScope.location?.hash || "";
    if (globalScope.SHARE_MODE || /^#(?:s2?|share)=/.test(shareHash)) {
      showSharedAvatar("");
      elements.visibilityToggle.addEventListener("click", () => {
        setAvatarVisible(elements, elements.visibilityToggle.getAttribute("aria-expanded") !== "true");
      });
      return;
    }
    const restoreAvatar = () => {
      const savedAvatar = globalScope.dndStorage?.getItem(STORAGE_KEY) || "";
      const savedVisibility = globalScope.dndStorage?.getItem(VISIBILITY_STORAGE_KEY);
      setSavedAvatar(elements, savedAvatar);
      setAvatarVisible(elements, savedVisibility === null ? Boolean(savedAvatar) : savedVisibility === "true");
    };
    document.addEventListener("workspace:character-ready", restoreAvatar, { once: true });
    if (!globalScope.WorkspaceCharacters) restoreAvatar();

    elements.visibilityToggle.addEventListener("click", () => {
      setAvatarVisible(elements, elements.visibilityToggle.getAttribute("aria-expanded") !== "true", true);
    });
    elements.file.addEventListener("change", () => openFile(elements, elements.file.files?.[0]));
    elements.cancel.addEventListener("click", () => closeCropper(elements));

    elements.crop.addEventListener("wheel", (event) => {
      event.preventDefault();
      const previous = state.scale;
      state.scale = Math.max(state.minimumScale, Math.min(state.minimumScale * 5, state.scale * Math.exp(-event.deltaY * 0.0015)));
      const rect = elements.crop.getBoundingClientRect();
      const cursorX = event.clientX - rect.left - rect.width / 2;
      const cursorY = event.clientY - rect.top - rect.height / 2;
      const ratio = state.scale / previous;
      state.x = cursorX - (cursorX - state.x) * ratio;
      state.y = cursorY - (cursorY - state.y) * ratio;
      renderTransform(elements);
    }, { passive: false });

    elements.crop.addEventListener("pointerdown", (event) => {
      elements.crop.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      lastGesture = gestureSnapshot();
    });
    elements.crop.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const next = gestureSnapshot();
      if (!lastGesture || !next) return;
      state.x += next.center.x - lastGesture.center.x;
      state.y += next.center.y - lastGesture.center.y;
      if (next.distance && lastGesture.distance) {
        state.scale = Math.max(state.minimumScale, Math.min(state.minimumScale * 5, state.scale * next.distance / lastGesture.distance));
      }
      lastGesture = next;
      renderTransform(elements);
    });
    const endPointer = (event) => {
      pointers.delete(event.pointerId);
      lastGesture = gestureSnapshot();
    };
    elements.crop.addEventListener("pointerup", endPointer);
    elements.crop.addEventListener("pointercancel", endPointer);

    elements.confirm.addEventListener("click", async () => {
      const canvas = document.createElement("canvas");
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const ratio = OUTPUT_SIZE / elements.crop.clientWidth;
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      context.translate(OUTPUT_SIZE / 2 + state.x * ratio, OUTPUT_SIZE / 2 + state.y * ratio);
      context.scale(state.scale * ratio, state.scale * ratio);
      context.drawImage(elements.cropImage, -elements.cropImage.naturalWidth / 2, -elements.cropImage.naturalHeight / 2);
      // Safari 的 canvas 不能輸出 WebP，會改給大很多的 PNG；畫布已鋪白底，這時改存 JPEG。
      const webp = canvas.toDataURL("image/webp", 0.82);
      const dataUrl = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85);
      const previousAvatar = globalScope.dndStorage?.getItem(STORAGE_KEY);
      const saved = globalScope.dndStorage?.setItem(STORAGE_KEY, dataUrl);
      if (!saved || (globalScope.WorkspaceCharacters?.ready() && !await globalScope.saveAllFields?.())) {
        if (saved) {
          if (previousAvatar === null) globalScope.dndStorage.removeItem(STORAGE_KEY);
          else globalScope.dndStorage.setItem(STORAGE_KEY, previousAvatar);
        }
        globalScope.AppDialog?.notify?.("圖片無法儲存，本機空間可能已滿。", { tone: "danger" });
        return;
      }
      setSavedAvatar(elements, dataUrl);
      globalScope.twAnalytics?.track?.("avatar_set");
      closeCropper(elements);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.modal.hidden) closeCropper(elements);
    });
  }

  globalScope.TabletopAvatar = Object.freeze({ prepareForShare: prepareAvatarForShare, validateShared: validateSharedAvatar, showShared: showSharedAvatar });
  if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", init);
})(typeof window !== "undefined" ? window : globalThis);

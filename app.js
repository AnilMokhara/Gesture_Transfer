import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// Hidden prefix so user only sees/types a 4-digit number
const PEER_PREFIX = "anilgft2026-";

// Setup UI
const setupScreen = document.getElementById("setup-screen");
const statusEl = document.getElementById("status");
const tabSend = document.getElementById("tab-send");
const tabReceive = document.getElementById("tab-receive");
const sendPanel = document.getElementById("send-panel");
const receivePanel = document.getElementById("receive-panel");

const peerCodeInput = document.getElementById("peer-code-input");
const connectBtn = document.getElementById("connect-btn");
const photoInput = document.getElementById("photo-input");
const fileInfo = document.getElementById("file-info");
const startSenderBtn = document.getElementById("start-sender-btn");

const myCodeEl = document.getElementById("my-code");
const startReceiverBtn = document.getElementById("start-receiver-btn");

// Full-Screen Stage UI
const stage = document.getElementById("fullscreen-stage");
const stagePhoto = document.getElementById("stage-photo");
const stageEmpty = document.getElementById("stage-empty");
const exitStageBtn = document.getElementById("exit-stage-btn");
const changePhotoBtn = document.getElementById("change-photo-btn");
const savePhotoBtn = document.getElementById("save-photo-btn");
const stagePill = document.getElementById("stage-pill");
const hiddenCam = document.getElementById("hidden-cam");

// State
let mode = "send";
let peer = null;
let conn = null;
let selectedFile = null;
let compressedCache = null; // Pre-compressed ArrayBuffer for instant sending
let handLandmarker = null;
let camStream = null;
let camRunning = false;
let lastVideoTime = -1;
let wakeLock = null;

// Sender grab state (OPEN_HAND -> FIST)
let sawOpenHandAt = null;
let isSending = false;
let sendCooldown = false;
const GESTURE_WINDOW_MS = 2800;
const CHUNK_SIZE = 128 * 1024; // 128 KB chunks for fast transfer

// Receiver pre-load & instant reveal state (FIST -> OPEN_HAND)
let incomingChunks = [];
let incomingMeta = null;
let preloadedUrl = null;
let preloadedName = null;
let revealWhenFinished = false;
let sawFistAt = null;

function setPill(text) {
  if (!text) {
    stagePill.classList.add("hidden");
  } else {
    stagePill.textContent = text;
    stagePill.classList.remove("hidden");
  }
}

// Tabs
tabSend.onclick = () => {
  mode = "send";
  tabSend.classList.add("active");
  tabReceive.classList.remove("active");
  sendPanel.classList.remove("hidden");
  receivePanel.classList.add("hidden");
};

tabReceive.onclick = () => {
  mode = "receive";
  tabReceive.classList.add("active");
  tabSend.classList.remove("active");
  receivePanel.classList.remove("hidden");
  sendPanel.classList.add("hidden");
};

// PeerJS with 4-digit display code
function initPeer() {
  const fourDigit = String(Math.floor(1000 + Math.random() * 9000));
  peer = new Peer(PEER_PREFIX + fourDigit);

  peer.on("open", () => {
    myCodeEl.textContent = fourDigit;
    statusEl.textContent = "Ready to pair";
  });

  peer.on("connection", (incomingConn) => {
    conn = incomingConn;
    setupConnection(conn);
    statusEl.textContent = "Paired!";
  });

  peer.on("error", (err) => {
    statusEl.textContent = "Connection error: " + err.type;
  });
}

function setupConnection(connection) {
  connection.on("open", () => {
    statusEl.textContent = "Paired!";
    updateSenderButton();
  });

  connection.on("data", (data) => {
    if (data.type === "file-start") {
      incomingMeta = data;
      incomingChunks = [];
      preloadedUrl = null;
      revealWhenFinished = false;
    } else if (data.type === "file-chunk") {
      incomingChunks.push(data.chunk);
    } else if (data.type === "file-end") {
      if (!incomingMeta) return;
      const blob = new Blob(incomingChunks, { type: incomingMeta.mime });
      preloadedUrl = URL.createObjectURL(blob);
      preloadedName = incomingMeta.name || "photo.jpg";
      incomingChunks = [];
      incomingMeta = null;

      if (revealWhenFinished) {
        revealPreloadedPhoto();
      } else {
        setPill("Open your fist");
      }
    }
  });

  connection.on("close", () => {
    statusEl.textContent = "Disconnected";
    conn = null;
    updateSenderButton();
  });
}

// Fast image compression (max 1600px, JPEG 0.82) for near-instant transfer
function compressImage(file) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const cnv = document.createElement("canvas");
      cnv.width = width;
      cnv.height = height;
      cnv.getContext("2d").drawImage(img, 0, 0, width, height);
      cnv.toBlob(
        async (blob) => {
          const buffer = await blob.arrayBuffer();
          resolve({ buffer, mime: "image/jpeg", name: file.name });
        },
        "image/jpeg",
        0.82
      );
    };
    img.onerror = async () => {
      URL.revokeObjectURL(url);
      const buffer = await file.arrayBuffer();
      resolve({ buffer, mime: file.type || "image/jpeg", name: file.name });
    };
    img.src = url;
  });
}

// Sender: Pair with 4-digit code
connectBtn.onclick = () => {
  const digits = peerCodeInput.value.replace(/\D/g, "").slice(0, 4);
  if (digits.length !== 4) {
    statusEl.textContent = "Enter a 4-digit code";
    return;
  }
  statusEl.textContent = `Pairing with ${digits}...`;
  conn = peer.connect(PEER_PREFIX + digits, { reliable: true });
  setupConnection(conn);
};

// Sender: Pick photo and pre-compress immediately so grab is instant
photoInput.onchange = async () => {
  selectedFile = photoInput.files[0] || null;
  compressedCache = null;
  if (selectedFile) {
    fileInfo.textContent = `Selected: ${selectedFile.name}`;
    if (!stage.classList.contains("hidden") && mode === "send") {
      showSenderPhoto();
    }
    compressedCache = await compressImage(selectedFile);
  } else {
    fileInfo.textContent = "No photo selected yet.";
  }
  updateSenderButton();
};

function updateSenderButton() {
  startSenderBtn.disabled = !(conn && conn.open && selectedFile);
}

function showSenderPhoto() {
  stagePhoto.src = URL.createObjectURL(selectedFile);
  stagePhoto.classList.remove("hidden", "grabbed");
  stageEmpty.classList.add("hidden");
  setPill("Close your fist");
}

// Enter Full-Screen Mode
startSenderBtn.onclick = async () => {
  mode = "send";
  setupScreen.classList.add("hidden");
  stage.classList.remove("hidden");
  changePhotoBtn.classList.remove("hidden");
  savePhotoBtn.classList.add("hidden");
  showSenderPhoto();
  await startBackgroundSensor();
};

startReceiverBtn.onclick = async () => {
  mode = "receive";
  setupScreen.classList.add("hidden");
  stage.classList.remove("hidden");
  changePhotoBtn.classList.add("hidden");
  savePhotoBtn.classList.add("hidden");
  stagePhoto.classList.add("hidden");
  stageEmpty.classList.add("hidden");
  setPill(preloadedUrl ? "Open your fist" : "");
  await startBackgroundSensor();
};

changePhotoBtn.onclick = () => photoInput.click();

exitStageBtn.onclick = () => {
  stopBackgroundSensor();
  stage.classList.add("hidden");
  setupScreen.classList.remove("hidden");
};

// Sender: Instant pre-transfer when fist closes
async function grabAndPreTransfer() {
  if (!conn || !conn.open || !selectedFile || isSending) return;
  isSending = true;
  sendCooldown = true;
  stagePhoto.classList.add("grabbed");

  const payload = compressedCache || (await compressImage(selectedFile));
  const { buffer, mime, name } = payload;
  const totalChunks = Math.ceil(buffer.byteLength / CHUNK_SIZE);

  conn.send({ type: "file-start", name, mime, totalChunks });

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, buffer.byteLength);
    conn.send({ type: "file-chunk", chunk: buffer.slice(start, end) });
    // Only pause if WebRTC send buffer is getting full
    if (conn.dataChannel && conn.dataChannel.bufferedAmount > 512 * 1024) {
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  conn.send({ type: "file-end" });
  isSending = false;

  setTimeout(() => {
    stagePhoto.classList.remove("grabbed");
    sendCooldown = false;
  }, 2000);
}

// Receiver: Instantly display already-buffered photo
function revealPreloadedPhoto() {
  if (!preloadedUrl) return;
  stagePhoto.src = preloadedUrl;
  stagePhoto.classList.remove("hidden", "pop-in");
  void stagePhoto.offsetWidth;
  stagePhoto.classList.add("pop-in");
  stageEmpty.classList.add("hidden");

  savePhotoBtn.href = preloadedUrl;
  savePhotoBtn.download = preloadedName || "photo.jpg";
  savePhotoBtn.classList.remove("hidden");

  setPill("");
  preloadedUrl = null;
  revealWhenFinished = false;
  sawFistAt = null;
}

// MediaPipe Background Sensor
async function loadHandLandmarker() {
  if (handLandmarker) return;
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  try {
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      numHands: 1
    });
  } catch {
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        delegate: "CPU"
      },
      runningMode: "VIDEO",
      numHands: 1
    });
  }
}

function classifyGesture(lm) {
  const indexUp = lm[8].y < lm[6].y;
  const middleUp = lm[12].y < lm[10].y;
  const ringUp = lm[16].y < lm[14].y;
  const pinkyUp = lm[20].y < lm[18].y;

  if (indexUp && middleUp && ringUp && pinkyUp) return "OPEN_HAND";
  if (!indexUp && !middleUp && !ringUp && !pinkyUp) return "FIST";
  return "OTHER";
}

async function startBackgroundSensor() {
  try {
    if ("wakeLock" in navigator) {
      wakeLock = await navigator.wakeLock.request("screen").catch(() => null);
    }
    await loadHandLandmarker();
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });
    hiddenCam.srcObject = camStream;
    await hiddenCam.play();
    camRunning = true;
    if (mode === "send") setPill("Close your fist");
    detectLoop();
  } catch (err) {
    setPill("Camera error");
  }
}

function stopBackgroundSensor() {
  camRunning = false;
  if (camStream) {
    camStream.getTracks().forEach((t) => t.stop());
    camStream = null;
  }
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

function detectLoop() {
  if (!camRunning) return;
  if (hiddenCam.readyState >= 2 && hiddenCam.currentTime !== lastVideoTime) {
    lastVideoTime = hiddenCam.currentTime;
    const now = performance.now();
    try {
      const result = handLandmarker.detectForVideo(hiddenCam, now);
      if (result.landmarks && result.landmarks.length > 0) {
        const gesture = classifyGesture(result.landmarks[0]);

        // SENDER: OPEN_HAND -> FIST
        if (mode === "send" && !sendCooldown && !isSending) {
          if (gesture === "OPEN_HAND") {
            sawOpenHandAt = now;
          } else if (
            gesture === "FIST" &&
            sawOpenHandAt &&
            now - sawOpenHandAt <= GESTURE_WINDOW_MS
          ) {
            sawOpenHandAt = null;
            grabAndPreTransfer();
          }
        }

        // RECEIVER: FIST -> OPEN_HAND
        if (mode === "receive") {
          if (gesture === "FIST") {
            sawFistAt = now;
          } else if (
            gesture === "OPEN_HAND" &&
            sawFistAt &&
            now - sawFistAt <= GESTURE_WINDOW_MS
          ) {
            sawFistAt = null;
            if (preloadedUrl) {
              revealPreloadedPhoto();
            } else if (incomingMeta) {
              revealWhenFinished = true;
            }
          }
        }
      }
    } catch {}
  }
  requestAnimationFrame(detectLoop);
}

initPeer();

import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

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
const stageBar = document.getElementById("stage-bar");
const hiddenCam = document.getElementById("hidden-cam");

// State
let mode = "send"; // "send" | "receive"
let peer = null;
let conn = null;
let selectedFile = null;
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
const CHUNK_SIZE = 64 * 1024;

// Receiver pre-load & instant reveal state (FIST -> OPEN_HAND)
let incomingChunks = [];
let incomingMeta = null;
let preloadedUrl = null;
let preloadedName = null;
let revealWhenFinished = false;
let sawFistAt = null;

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

// PeerJS
function initPeer() {
  const shortId = "GFT-" + Math.floor(1000 + Math.random() * 9000);
  peer = new Peer(shortId);

  peer.on("open", (id) => {
    myCodeEl.textContent = id;
    statusEl.textContent = "Ready to pair";
  });

  peer.on("connection", (incomingConn) => {
    conn = incomingConn;
    setupConnection(conn);
    statusEl.textContent = "Paired with sender!";
    if (!stage.classList.contains("hidden")) {
      stagePill.textContent = "Paired — waiting for grab";
    }
  });

  peer.on("error", (err) => {
    statusEl.textContent = "Connection error: " + err.type;
  });
}

function setupConnection(connection) {
  connection.on("open", () => {
    statusEl.textContent = "Paired and ready!";
    updateSenderButton();
  });

  connection.on("data", (data) => {
    // Receiver: silently pre-load incoming photo chunks in memory
    if (data.type === "file-start") {
      incomingMeta = data;
      incomingChunks = [];
      preloadedUrl = null;
      revealWhenFinished = false;
      stageBar.style.width = "0%";
      stagePill.textContent = "Incoming...";
    } else if (data.type === "file-chunk") {
      incomingChunks.push(data.chunk);
      if (incomingMeta && incomingMeta.totalChunks) {
        const pct = Math.round((incomingChunks.length / incomingMeta.totalChunks) * 100);
        stageBar.style.width = pct + "%";
      }
    } else if (data.type === "file-end") {
      if (!incomingMeta) return;
      const blob = new Blob(incomingChunks, { type: incomingMeta.mime });
      preloadedUrl = URL.createObjectURL(blob);
      preloadedName = incomingMeta.name || "photo.jpg";
      incomingChunks = [];
      incomingMeta = null;
      stageBar.style.width = "100%";

      if (revealWhenFinished) {
        revealPreloadedPhoto();
      } else {
        stagePill.textContent = "Photo ready — open fist to show";
      }
    } else if (data.type === "revealed-ack") {
      stagePill.textContent = "Opened on 2nd device!";
    }
  });

  connection.on("close", () => {
    statusEl.textContent = "Disconnected";
    conn = null;
    updateSenderButton();
  });
}

// Sender: Pair & Pick Photo
connectBtn.onclick = () => {
  const code = peerCodeInput.value.trim().toUpperCase();
  if (!code) return;
  statusEl.textContent = `Pairing with ${code}...`;
  conn = peer.connect(code, { reliable: true });
  setupConnection(conn);
};

photoInput.onchange = () => {
  selectedFile = photoInput.files[0] || null;
  if (selectedFile) {
    fileInfo.textContent = `Selected: ${selectedFile.name}`;
    if (!stage.classList.contains("hidden") && mode === "send") {
      showSenderPhoto();
    }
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
  stageBar.style.width = "0%";
  stagePill.textContent = "Close fist to grab & send";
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
  stageEmpty.classList.remove("hidden");
  stageEmpty.textContent = "Waiting for photo...";
  stageBar.style.width = "0%";
  stagePill.textContent = conn && conn.open ? "Paired — waiting for grab" : "Waiting to pair...";
  await startBackgroundSensor();
};

changePhotoBtn.onclick = () => photoInput.click();

exitStageBtn.onclick = () => {
  stopBackgroundSensor();
  stage.classList.add("hidden");
  setupScreen.classList.remove("hidden");
};

// Sender: Immediately pre-transfer chunks when fist closes
async function grabAndPreTransfer() {
  if (!conn || !conn.open || !selectedFile || isSending) return;
  isSending = true;
  sendCooldown = true;
  stagePhoto.classList.add("grabbed");
  stagePill.textContent = "Grabbed! Sending...";

  const buffer = await selectedFile.arrayBuffer();
  const totalChunks = Math.ceil(buffer.byteLength / CHUNK_SIZE);

  conn.send({
    type: "file-start",
    name: selectedFile.name,
    mime: selectedFile.type || "image/jpeg",
    size: selectedFile.size,
    totalChunks
  });

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, buffer.byteLength);
    conn.send({ type: "file-chunk", chunk: buffer.slice(start, end) });
    const pct = Math.round(((i + 1) / totalChunks) * 100);
    stageBar.style.width = pct + "%";
    if (i % 8 === 0) await new Promise((r) => setTimeout(r, 12));
  }

  conn.send({ type: "file-end" });
  stagePill.textContent = "Sent! Open fist on 2nd device";
  isSending = false;

  setTimeout(() => {
    stagePhoto.classList.remove("grabbed");
    sendCooldown = false;
  }, 2500);
}

// Receiver: Instantly display already-buffered photo
function revealPreloadedPhoto() {
  if (!preloadedUrl) return;
  stagePhoto.src = preloadedUrl;
  stagePhoto.classList.remove("hidden", "pop-in");
  void stagePhoto.offsetWidth; // restart animation
  stagePhoto.classList.add("pop-in");
  stageEmpty.classList.add("hidden");

  savePhotoBtn.href = preloadedUrl;
  savePhotoBtn.download = preloadedName || "photo.jpg";
  savePhotoBtn.classList.remove("hidden");

  stagePill.textContent = "Photo Opened";
  stageBar.style.width = "0%";

  if (conn && conn.open) conn.send({ type: "revealed-ack" });
  preloadedUrl = null;
  revealWhenFinished = false;
  sawFistAt = null;
}

// MediaPipe Background Sensor
async function loadHandLandmarker() {
  if (handLandmarker) return;
  stagePill.textContent = "Starting gesture sensor...";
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
    stagePill.textContent =
      mode === "send" ? "Close fist to grab & send" : "Sensor ready";
    detectLoop();
  } catch (err) {
    stagePill.textContent = "Camera error: " + err.message;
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

        // SENDER: OPEN_HAND -> FIST (grab & pre-transfer immediately)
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

        // RECEIVER: FIST -> OPEN_HAND (instant reveal)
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
              stagePill.textContent = "Opening...";
            }
          }
        }
      }
    } catch {}
  }
  requestAnimationFrame(detectLoop);
}

initPeer();

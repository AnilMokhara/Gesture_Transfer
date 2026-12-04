import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// UI Elements
const statusEl = document.getElementById("status");
const tabSend = document.getElementById("tab-send");
const tabReceive = document.getElementById("tab-receive");
const sendPanel = document.getElementById("send-panel");
const receivePanel = document.getElementById("receive-panel");

// Sender UI
const peerCodeInput = document.getElementById("peer-code-input");
const connectBtn = document.getElementById("connect-btn");
const photoInput = document.getElementById("photo-input");
const fileInfo = document.getElementById("file-info");
const cameraBtn = document.getElementById("camera-btn");
const manualSendBtn = document.getElementById("manual-send-btn");
const video = document.getElementById("webcam");
const canvas = document.getElementById("overlay");
const ctx = canvas.getContext("2d");
const gestureBadge = document.getElementById("gesture-badge");
const holdBar = document.getElementById("hold-bar");

// Receiver UI
const myCodeEl = document.getElementById("my-code");
const recvCameraBtn = document.getElementById("recv-camera-btn");
const recvVideo = document.getElementById("recv-webcam");
const recvCanvas = document.getElementById("recv-overlay");
const recvCtx = recvCanvas.getContext("2d");
const recvBadge = document.getElementById("recv-gesture-badge");
const incomingBox = document.getElementById("incoming-box");
const incomingText = document.getElementById("incoming-text");
const acceptBtn = document.getElementById("accept-btn");
const declineBtn = document.getElementById("decline-btn");
const gallery = document.getElementById("received-gallery");

// State
let peer = null;
let conn = null;
let selectedFile = null;
let handLandmarker = null;

// Sender gesture state
let senderCamRunning = false;
let holdStart = null;
let waitingForCatch = false;
let waitTimeout = null;
let lastSenderTime = -1;
const HOLD_MS = 1200;
const CHUNK_SIZE = 64 * 1024; // 64 KB chunks for reliable WebRTC transfer

// Receiver gesture & chunk state
let receiverCamRunning = false;
let pendingReady = null;
let sawFistAt = null;
let lastRecvTime = -1;
let incomingChunks = [];
let incomingMeta = null;
const FIST_WINDOW_MS = 3500;

// Tab switching
tabSend.onclick = () => {
  tabSend.classList.add("active");
  tabReceive.classList.remove("active");
  sendPanel.classList.remove("hidden");
  receivePanel.classList.add("hidden");
};

tabReceive.onclick = () => {
  tabReceive.classList.add("active");
  tabSend.classList.remove("active");
  receivePanel.classList.remove("hidden");
  sendPanel.classList.add("hidden");
};

// PeerJS setup
function initPeer() {
  const shortId = "GFT-" + Math.floor(1000 + Math.random() * 9000);
  peer = new Peer(shortId);

  peer.on("open", (id) => {
    myCodeEl.textContent = id;
    statusEl.textContent = "Ready to pair";
  });

  peer.on("connection", (incomingConn) => {
    conn = incomingConn;
    setupConnectionHandlers(conn);
    statusEl.textContent = "Paired with sender!";
  });

  peer.on("error", (err) => {
    statusEl.textContent = "Connection error: " + err.type;
  });
}

function setupConnectionHandlers(connection) {
  connection.on("open", () => {
    statusEl.textContent = "Paired and ready!";
    updateSendButton();
  });

  connection.on("data", async (data) => {
    // 1. Receiver gets "ready" signal from Sender
    if (data.type === "ready-to-send") {
      pendingReady = data;
      sawFistAt = null;
      incomingText.textContent = `Ready: ${data.name} (${Math.round(data.size / 1024)} KB). Make a FIST, then OPEN_HAND to catch!`;
      incomingBox.classList.remove("hidden");
      statusEl.textContent = "Sender is waiting for your FIST -> OPEN_HAND!";
    }
    // 2. Sender gets "catch-now" from Receiver -> send file in 64 KB chunks
    else if (data.type === "catch-now") {
      clearTimeout(waitTimeout);
      if (!selectedFile) return;
      await sendFileInChunks(selectedFile);
      waitingForCatch = false;
    }
    // 3. Receiver: start of chunked file
    else if (data.type === "file-start") {
      incomingMeta = data;
      incomingChunks = [];
      statusEl.textContent = "Receiving photo: 0%";
    }
    // 4. Receiver: each chunk
    else if (data.type === "file-chunk") {
      incomingChunks.push(data.chunk);
      if (incomingMeta && incomingMeta.totalChunks) {
        const pct = Math.round((incomingChunks.length / incomingMeta.totalChunks) * 100);
        statusEl.textContent = `Receiving photo: ${pct}%`;
      }
    }
    // 5. Receiver: end of file -> assemble & display
    else if (data.type === "file-end") {
      if (!incomingMeta) return;
      const blob = new Blob(incomingChunks, { type: incomingMeta.mime });
      displayReceivedPhoto(blob, incomingMeta.name);
      incomingBox.classList.add("hidden");
      incomingChunks = [];
      incomingMeta = null;
      pendingReady = null;
      sawFistAt = null;
      statusEl.textContent = "Photo received!";
    }
    // 6. Receiver declined
    else if (data.type === "photo-declined") {
      clearTimeout(waitTimeout);
      waitingForCatch = false;
      statusEl.textContent = "Receiver declined the transfer.";
    }
  });

  connection.on("close", () => {
    statusEl.textContent = "Disconnected";
    conn = null;
    waitingForCatch = false;
    updateSendButton();
  });
}

async function sendFileInChunks(file) {
  const buffer = await file.arrayBuffer();
  const totalChunks = Math.ceil(buffer.byteLength / CHUNK_SIZE);

  conn.send({
    type: "file-start",
    name: file.name,
    mime: file.type || "image/jpeg",
    size: file.size,
    totalChunks
  });

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, buffer.byteLength);
    conn.send({
      type: "file-chunk",
      chunk: buffer.slice(start, end)
    });
    const pct = Math.round(((i + 1) / totalChunks) * 100);
    statusEl.textContent = `Sending photo: ${pct}%`;
    // Small pause every 8 chunks so mobile WebRTC buffer doesn't overflow
    if (i % 8 === 0) await new Promise((r) => setTimeout(r, 15));
  }

  conn.send({ type: "file-end" });
  statusEl.textContent = "Photo delivered!";
}

// Sender: Pair
connectBtn.onclick = () => {
  const code = peerCodeInput.value.trim().toUpperCase();
  if (!code) return;
  statusEl.textContent = `Pairing with ${code}...`;
  conn = peer.connect(code, { reliable: true });
  setupConnectionHandlers(conn);
};

// Sender: Pick photo
photoInput.onchange = () => {
  selectedFile = photoInput.files[0] || null;
  fileInfo.textContent = selectedFile
    ? `Selected: ${selectedFile.name} (${Math.round(selectedFile.size / 1024)} KB)`
    : "No photo selected yet.";
  updateSendButton();
};

function updateSendButton() {
  manualSendBtn.disabled = !(conn && conn.open && selectedFile);
}

// Sender: Send ready signal and wait for Receiver's FIST -> OPEN_HAND
function sendReadySignal() {
  if (!conn || !conn.open) {
    statusEl.textContent = "Not paired yet! Enter receiver code and tap Pair.";
    return;
  }
  if (!selectedFile) {
    statusEl.textContent = "Pick a photo first!";
    return;
  }
  waitingForCatch = true;
  conn.send({
    type: "ready-to-send",
    name: selectedFile.name,
    size: selectedFile.size
  });
  statusEl.textContent = "Waiting for 2nd device to do FIST -> OPEN_HAND...";

  // Auto-reset after 15s if receiver doesn't catch so user isn't stuck
  clearTimeout(waitTimeout);
  waitTimeout = setTimeout(() => {
    if (waitingForCatch) {
      waitingForCatch = false;
      statusEl.textContent = "Timed out waiting. Hold OPEN_HAND again to retry.";
    }
  }, 15000);
}

manualSendBtn.onclick = sendReadySignal;

// Receiver: Trigger catch
function triggerCatch() {
  if (!pendingReady || !conn || !conn.open) return;
  conn.send({ type: "catch-now" });
  incomingText.textContent = "Catch detected! Downloading photo...";
  statusEl.textContent = "Receiving photo...";
  pendingReady = null;
  sawFistAt = null;
}

acceptBtn.onclick = triggerCatch;

declineBtn.onclick = () => {
  if (conn && conn.open) conn.send({ type: "photo-declined" });
  incomingBox.classList.add("hidden");
  pendingReady = null;
  sawFistAt = null;
  statusEl.textContent = "Transfer declined.";
};

function displayReceivedPhoto(blob, name) {
  const url = URL.createObjectURL(blob);
  const wrapper = document.createElement("div");
  const img = document.createElement("img");
  img.src = url;

  const dl = document.createElement("a");
  dl.href = url;
  dl.download = name || "received-photo.jpg";
  dl.textContent = `Save ${name || "Photo"}`;

  wrapper.appendChild(img);
  wrapper.appendChild(dl);
  gallery.prepend(wrapper);
}

// MediaPipe Hand Landmarker (with CPU fallback for Android)
async function loadHandLandmarker(badgeEl) {
  if (handLandmarker) return;
  badgeEl.textContent = "LOADING MODEL...";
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

  const pinchDist = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y);
  if (pinchDist < 0.06) return "PINCH";
  if (indexUp && middleUp && ringUp && pinkyUp) return "OPEN_HAND";
  if (!indexUp && !middleUp && !ringUp && !pinkyUp) return "FIST";
  if (indexUp && middleUp && !ringUp && !pinkyUp) return "PEACE";
  if (indexUp && !middleUp && !ringUp && !pinkyUp) return "POINT";
  return "OTHER";
}

function drawLandmarks(context, cnv, lm) {
  context.fillStyle = "#38bdf8";
  for (const pt of lm) {
    context.beginPath();
    context.arc(pt.x * cnv.width, pt.y * cnv.height, 4, 0, Math.PI * 2);
    context.fill();
  }
}

// Start Sender Camera
cameraBtn.onclick = async () => {
  if (senderCamRunning) return;
  cameraBtn.disabled = true;
  try {
    await loadHandLandmarker(gestureBadge);
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    senderCamRunning = true;
    cameraBtn.textContent = "Sender Camera Running";
    senderDetectLoop();
  } catch (err) {
    cameraBtn.disabled = false;
    gestureBadge.textContent = "CAMERA ERROR";
    statusEl.textContent = "Camera error: " + err.message;
  }
};

function senderDetectLoop() {
  if (!senderCamRunning) return;
  if (video.readyState >= 2 && video.currentTime !== lastSenderTime) {
    lastSenderTime = video.currentTime;
    const now = performance.now();
    try {
      const result = handLandmarker.detectForVideo(video, now);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (result.landmarks && result.landmarks.length > 0) {
        const lm = result.landmarks[0];
        drawLandmarks(ctx, canvas, lm);
        const gesture = classifyGesture(lm);
        gestureBadge.textContent = `GESTURE: ${gesture}`;

        if (gesture === "OPEN_HAND" && !waitingForCatch && conn && conn.open && selectedFile) {
          if (!holdStart) holdStart = now;
          const pct = Math.min(100, ((now - holdStart) / HOLD_MS) * 100);
          holdBar.style.width = pct + "%";

          if (now - holdStart >= HOLD_MS) {
            holdStart = null;
            holdBar.style.width = "0%";
            sendReadySignal();
          }
        } else {
          holdStart = null;
          holdBar.style.width = "0%";
        }
      } else {
        gestureBadge.textContent = "GESTURE: NO_HAND";
        holdStart = null;
        holdBar.style.width = "0%";
      }
    } catch (e) {
      // Ignore single-frame detection errors
    }
  }
  requestAnimationFrame(senderDetectLoop);
}

// Start Receiver Camera
recvCameraBtn.onclick = async () => {
  if (receiverCamRunning) return;
  recvCameraBtn.disabled = true;
  try {
    await loadHandLandmarker(recvBadge);
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });
    recvVideo.srcObject = stream;
    await recvVideo.play();
    recvCanvas.width = recvVideo.videoWidth || 640;
    recvCanvas.height = recvVideo.videoHeight || 480;
    receiverCamRunning = true;
    recvCameraBtn.textContent = "Receiver Camera Running";
    receiverDetectLoop();
  } catch (err) {
    recvCameraBtn.disabled = false;
    recvBadge.textContent = "CAMERA ERROR";
    statusEl.textContent = "Camera error: " + err.message;
  }
};

function receiverDetectLoop() {
  if (!receiverCamRunning) return;
  if (recvVideo.readyState >= 2 && recvVideo.currentTime !== lastRecvTime) {
    lastRecvTime = recvVideo.currentTime;
    const now = performance.now();
    try {
      const result = handLandmarker.detectForVideo(recvVideo, now);
      recvCtx.clearRect(0, 0, recvCanvas.width, recvCanvas.height);

      if (result.landmarks && result.landmarks.length > 0) {
        const lm = result.landmarks[0];
        drawLandmarks(recvCtx, recvCanvas, lm);
        const gesture = classifyGesture(lm);

        if (pendingReady) {
          if (gesture === "FIST") {
            sawFistAt = now;
            recvBadge.textContent = "FIST DETECTED -> NOW OPEN HAND!";
          } else if (gesture === "OPEN_HAND" && sawFistAt && now - sawFistAt <= FIST_WINDOW_MS) {
            recvBadge.textContent = "CAUGHT!";
            triggerCatch();
          } else {
            recvBadge.textContent = sawFistAt ? "NOW OPEN HAND!" : `GESTURE: ${gesture}`;
          }
        } else {
          recvBadge.textContent = `GESTURE: ${gesture}`;
        }
      } else {
        recvBadge.textContent = "GESTURE: NO_HAND";
      }
    } catch (e) {
      // Ignore single-frame detection errors
    }
  }
  requestAnimationFrame(receiverDetectLoop);
}

initPeer();

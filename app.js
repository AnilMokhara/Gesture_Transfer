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
const senderPreview = document.getElementById("sender-preview");
const senderPlaceholder = document.getElementById("sender-placeholder");
const gestureSignal = document.getElementById("gesture-signal");
const holdBar = document.getElementById("hold-bar");
const cameraBtn = document.getElementById("camera-btn");
const manualSendBtn = document.getElementById("manual-send-btn");
const video = document.getElementById("webcam");

// Receiver UI
const myCodeEl = document.getElementById("my-code");
const recvCameraBtn = document.getElementById("recv-camera-btn");
const receivedImg = document.getElementById("received-img");
const recvPlaceholder = document.getElementById("recv-placeholder");
const recvSignal = document.getElementById("recv-signal");
const recvBar = document.getElementById("recv-bar");
const saveBtn = document.getElementById("save-btn");
const incomingActions = document.getElementById("incoming-actions");
const acceptBtn = document.getElementById("accept-btn");
const declineBtn = document.getElementById("decline-btn");
const recvVideo = document.getElementById("recv-webcam");

// State
let peer = null;
let conn = null;
let selectedFile = null;
let handLandmarker = null;

// Sender state
let senderCamRunning = false;
let holdStart = null;
let waitingForCatch = false;
let waitTimeout = null;
let lastSenderTime = -1;
const HOLD_MS = 1200;
const CHUNK_SIZE = 64 * 1024;

// Receiver state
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
    if (data.type === "ready-to-send") {
      pendingReady = data;
      sawFistAt = null;
      recvPlaceholder.textContent = "Photo ready! Make a FIST, then OPEN HAND to receive.";
      recvSignal.textContent = "Ready to catch";
      recvSignal.classList.remove("hidden");
      incomingActions.classList.remove("hidden");
      statusEl.textContent = "Photo waiting — open your fist to receive!";
    } else if (data.type === "catch-now") {
      clearTimeout(waitTimeout);
      if (!selectedFile) return;
      gestureSignal.textContent = "Sending photo...";
      await sendFileInChunks(selectedFile);
      waitingForCatch = false;
    } else if (data.type === "file-start") {
      incomingMeta = data;
      incomingChunks = [];
      recvBar.style.width = "0%";
      recvSignal.textContent = "Receiving 0%";
      statusEl.textContent = "Receiving photo...";
    } else if (data.type === "file-chunk") {
      incomingChunks.push(data.chunk);
      if (incomingMeta && incomingMeta.totalChunks) {
        const pct = Math.round((incomingChunks.length / incomingMeta.totalChunks) * 100);
        recvBar.style.width = pct + "%";
        recvSignal.textContent = `Receiving ${pct}%`;
      }
    } else if (data.type === "file-end") {
      if (!incomingMeta) return;
      const blob = new Blob(incomingChunks, { type: incomingMeta.mime });
      displayReceivedPhoto(blob, incomingMeta.name);
      incomingActions.classList.add("hidden");
      recvSignal.textContent = "Photo Received";
      recvBar.style.width = "100%";
      incomingChunks = [];
      incomingMeta = null;
      pendingReady = null;
      sawFistAt = null;
      statusEl.textContent = "Photo received!";
    } else if (data.type === "photo-declined") {
      clearTimeout(waitTimeout);
      waitingForCatch = false;
      gestureSignal.textContent = "Declined";
      holdBar.style.width = "0%";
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
    holdBar.style.width = pct + "%";
    gestureSignal.textContent = `Sending ${pct}%`;
    if (i % 8 === 0) await new Promise((r) => setTimeout(r, 15));
  }

  conn.send({ type: "file-end" });
  gestureSignal.textContent = "Sent!";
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

// Sender: Pick photo and show it on screen
photoInput.onchange = () => {
  selectedFile = photoInput.files[0] || null;
  if (selectedFile) {
    senderPreview.src = URL.createObjectURL(selectedFile);
    senderPreview.classList.remove("hidden");
    senderPlaceholder.classList.add("hidden");
  } else {
    senderPreview.classList.add("hidden");
    senderPlaceholder.classList.remove("hidden");
  }
  updateSendButton();
};

function updateSendButton() {
  manualSendBtn.disabled = !(conn && conn.open && selectedFile);
}

// Sender: Ready signal (waits for 2nd device)
function sendReadySignal() {
  if (!conn || !conn.open) {
    statusEl.textContent = "Pair with the 2nd device first.";
    return;
  }
  if (!selectedFile) {
    statusEl.textContent = "Select a photo first.";
    return;
  }
  waitingForCatch = true;
  conn.send({
    type: "ready-to-send",
    name: selectedFile.name,
    size: selectedFile.size
  });
  gestureSignal.textContent = "Gesture done — waiting for 2nd device";
  gestureSignal.classList.remove("hidden");
  statusEl.textContent = "Waiting for 2nd device to open fist...";

  clearTimeout(waitTimeout);
  waitTimeout = setTimeout(() => {
    if (waitingForCatch) {
      waitingForCatch = false;
      gestureSignal.textContent = "Timed out — show hand again";
      holdBar.style.width = "0%";
    }
  }, 15000);
}

manualSendBtn.onclick = sendReadySignal;

// Receiver: Trigger catch
function triggerCatch() {
  if (!pendingReady || !conn || !conn.open) return;
  conn.send({ type: "catch-now" });
  recvSignal.textContent = "Catch detected! Loading...";
  statusEl.textContent = "Downloading photo...";
  pendingReady = null;
  sawFistAt = null;
}

acceptBtn.onclick = triggerCatch;

declineBtn.onclick = () => {
  if (conn && conn.open) conn.send({ type: "photo-declined" });
  incomingActions.classList.add("hidden");
  pendingReady = null;
  sawFistAt = null;
  recvSignal.textContent = "Declined";
  statusEl.textContent = "Transfer declined.";
};

function displayReceivedPhoto(blob, name) {
  const url = URL.createObjectURL(blob);
  receivedImg.src = url;
  receivedImg.classList.remove("hidden");
  recvPlaceholder.classList.add("hidden");

  saveBtn.href = url;
  saveBtn.download = name || "received-photo.jpg";
  saveBtn.classList.remove("hidden");
}

// MediaPipe Hand Landmarker
async function loadHandLandmarker(signalEl) {
  if (handLandmarker) return;
  signalEl.textContent = "Loading gesture sensor...";
  signalEl.classList.remove("hidden");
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

// Start Sender Background Sensor
cameraBtn.onclick = async () => {
  if (senderCamRunning) return;
  cameraBtn.disabled = true;
  try {
    await loadHandLandmarker(gestureSignal);
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    senderCamRunning = true;
    cameraBtn.textContent = "Gesture Sensor Active";
    gestureSignal.textContent = "Sensor Active — Show Hand";
    senderDetectLoop();
  } catch (err) {
    cameraBtn.disabled = false;
    gestureSignal.textContent = "Sensor Error";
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
      if (result.landmarks && result.landmarks.length > 0) {
        const gesture = classifyGesture(result.landmarks[0]);
        if (gesture === "OPEN_HAND" && !waitingForCatch && conn && conn.open && selectedFile) {
          if (!holdStart) holdStart = now;
          const pct = Math.min(100, ((now - holdStart) / HOLD_MS) * 100);
          holdBar.style.width = pct + "%";
          gestureSignal.textContent = "Hold steady...";

          if (now - holdStart >= HOLD_MS) {
            holdStart = null;
            holdBar.style.width = "100%";
            sendReadySignal();
          }
        } else if (!waitingForCatch) {
          holdStart = null;
          holdBar.style.width = "0%";
          gestureSignal.textContent = "Sensor Active — Show Open Hand";
        }
      } else if (!waitingForCatch) {
        holdStart = null;
        holdBar.style.width = "0%";
      }
    } catch {}
  }
  requestAnimationFrame(senderDetectLoop);
}

// Start Receiver Background Sensor
recvCameraBtn.onclick = async () => {
  if (receiverCamRunning) return;
  recvCameraBtn.disabled = true;
  try {
    await loadHandLandmarker(recvSignal);
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });
    recvVideo.srcObject = stream;
    await recvVideo.play();
    receiverCamRunning = true;
    recvCameraBtn.textContent = "Gesture Sensor Active";
    recvSignal.textContent = "Sensor Active";
    receiverDetectLoop();
  } catch (err) {
    recvCameraBtn.disabled = false;
    recvSignal.textContent = "Sensor Error";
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
      if (result.landmarks && result.landmarks.length > 0 && pendingReady) {
        const gesture = classifyGesture(result.landmarks[0]);
        if (gesture === "FIST") {
          sawFistAt = now;
          recvSignal.textContent = "Fist detected — now open hand!";
        } else if (gesture === "OPEN_HAND" && sawFistAt && now - sawFistAt <= FIST_WINDOW_MS) {
          triggerCatch();
        }
      }
    } catch {}
  }
  requestAnimationFrame(receiverDetectLoop);
}

initPeer();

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
const HOLD_MS = 1500;

// Receiver gesture state
let receiverCamRunning = false;
let pendingReady = null;   // { name, size }
let sawFistAt = null;      // timestamp when FIST was detected
const FIST_WINDOW_MS = 3000;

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
    // 1. Receiver gets "ready" signal from Sender (no bytes yet)
    if (data.type === "ready-to-send") {
      pendingReady = data;
      sawFistAt = null;
      incomingText.textContent = `Ready: ${data.name} (${Math.round(data.size / 1024)} KB). Make a FIST, then OPEN_HAND to catch!`;
      incomingBox.classList.remove("hidden");
      statusEl.textContent = "Sender is waiting for your FIST -> OPEN_HAND gesture!";
    }
    // 2. Sender gets "catch-now" from Receiver -> NOW send actual photo bytes
    else if (data.type === "catch-now") {
      if (!selectedFile) return;
      statusEl.textContent = "Receiver caught it! Sending photo bytes...";
      const buffer = await selectedFile.arrayBuffer();
      conn.send({
        type: "photo-data",
        name: selectedFile.name,
        mime: selectedFile.type || "image/jpeg",
        size: selectedFile.size,
        buffer: buffer
      });
      waitingForCatch = false;
      statusEl.textContent = "Photo delivered!";
    }
    // 3. Receiver gets actual photo bytes -> display & allow download
    else if (data.type === "photo-data") {
      displayReceivedPhoto(data);
      incomingBox.classList.add("hidden");
      pendingReady = null;
      sawFistAt = null;
      statusEl.textContent = "Photo received!";
    }
    // 4. Receiver declined
    else if (data.type === "photo-declined") {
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

// Sender: Send ONLY the ready signal and wait for Receiver's fist-open
function sendReadySignal() {
  if (!conn || !conn.open || !selectedFile) {
    statusEl.textContent = "Pair with a receiver and pick a photo first.";
    return;
  }
  waitingForCatch = true;
  conn.send({
    type: "ready-to-send",
    name: selectedFile.name,
    size: selectedFile.size
  });
  statusEl.textContent = "Waiting for 2nd device to do FIST -> OPEN_HAND...";
}

manualSendBtn.onclick = sendReadySignal;

// Receiver: Trigger catch (from gesture or manual button)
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

function displayReceivedPhoto(data) {
  const blob = new Blob([data.buffer], { type: data.mime });
  const url = URL.createObjectURL(blob);

  const wrapper = document.createElement("div");
  const img = document.createElement("img");
  img.src = url;

  const dl = document.createElement("a");
  dl.href = url;
  dl.download = data.name || "received-photo.jpg";
  dl.textContent = `Save ${data.name || "Photo"}`;

  wrapper.appendChild(img);
  wrapper.appendChild(dl);
  gallery.prepend(wrapper);
}

// MediaPipe Hand Landmarker
async function loadHandLandmarker(badgeEl) {
  if (handLandmarker) return;
  badgeEl.textContent = "LOADING MODEL...";
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU"
    },
    runningMode: "VIDEO",
    numHands: 1
  });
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
  await loadHandLandmarker(gestureBadge);

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user" },
    audio: false
  });
  video.srcObject = stream;
  await video.play();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  senderCamRunning = true;
  cameraBtn.textContent = "Sender Camera Running";
  senderDetectLoop();
};

function senderDetectLoop() {
  if (!senderCamRunning) return;
  const now = performance.now();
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

  requestAnimationFrame(senderDetectLoop);
}

// Start Receiver Camera (watches for FIST -> OPEN_HAND)
recvCameraBtn.onclick = async () => {
  if (receiverCamRunning) return;
  recvCameraBtn.disabled = true;
  await loadHandLandmarker(recvBadge);

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user" },
    audio: false
  });
  recvVideo.srcObject = stream;
  await recvVideo.play();
  recvCanvas.width = recvVideo.videoWidth;
  recvCanvas.height = recvVideo.videoHeight;
  receiverCamRunning = true;
  recvCameraBtn.textContent = "Receiver Camera Running";
  receiverDetectLoop();
};

function receiverDetectLoop() {
  if (!receiverCamRunning) return;
  const now = performance.now();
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

  requestAnimationFrame(receiverDetectLoop);
}

initPeer();

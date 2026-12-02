import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

// Register Service Worker for PWA installability
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// UI Elements
const statusEl = document.getElementById("status");
const tabSend = document.getElementById("tab-send");
const tabReceive = document.getElementById("tab-receive");
const sendPanel = document.getElementById("send-panel");
const receivePanel = document.getElementById("receive-panel");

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

const myCodeEl = document.getElementById("my-code");
const incomingBox = document.getElementById("incoming-box");
const incomingText = document.getElementById("incoming-text");
const acceptBtn = document.getElementById("accept-btn");
const declineBtn = document.getElementById("decline-btn");
const gallery = document.getElementById("received-gallery");

// State
let peer = null;
let conn = null;
let selectedFile = null;
let pendingIncoming = null;
let handLandmarker = null;
let cameraRunning = false;
let holdStart = null;
let sentCooldown = false;
const HOLD_MS = 1500;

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

// Initialize PeerJS with a short pairing code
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

  connection.on("data", (data) => {
    if (data.type === "photo-offer") {
      pendingIncoming = data;
      incomingText.textContent = `Incoming photo: ${data.name} (${Math.round(data.size / 1024)} KB)`;
      incomingBox.classList.remove("hidden");
    } else if (data.type === "photo-accepted") {
      statusEl.textContent = "Receiver accepted! Photo delivered.";
    } else if (data.type === "photo-declined") {
      statusEl.textContent = "Receiver declined the photo.";
    }
  });

  connection.on("close", () => {
    statusEl.textContent = "Disconnected";
    conn = null;
    updateSendButton();
  });
}

// Sender: Pair with receiver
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

// Send photo bytes over WebRTC
async function sendSelectedPhoto() {
  if (!conn || !conn.open || !selectedFile) {
    statusEl.textContent = "Pair with a receiver and pick a photo first.";
    return;
  }
  statusEl.textContent = "Sending photo...";
  const buffer = await selectedFile.arrayBuffer();
  conn.send({
    type: "photo-offer",
    name: selectedFile.name,
    mime: selectedFile.type || "image/jpeg",
    size: selectedFile.size,
    buffer: buffer
  });
  statusEl.textContent = "Photo sent! Waiting for receiver confirmation...";
}

manualSendBtn.onclick = sendSelectedPhoto;

// Receiver: Accept / Decline
acceptBtn.onclick = () => {
  if (!pendingIncoming) return;
  const blob = new Blob([pendingIncoming.buffer], { type: pendingIncoming.mime });
  const url = URL.createObjectURL(blob);

  const wrapper = document.createElement("div");
  const img = document.createElement("img");
  img.src = url;

  const dl = document.createElement("a");
  dl.href = url;
  dl.download = pendingIncoming.name || "received-photo.jpg";
  dl.textContent = `Save ${pendingIncoming.name || "Photo"}`;

  wrapper.appendChild(img);
  wrapper.appendChild(dl);
  gallery.prepend(wrapper);

  if (conn && conn.open) conn.send({ type: "photo-accepted" });
  incomingBox.classList.add("hidden");
  pendingIncoming = null;
  statusEl.textContent = "Photo received!";
};

declineBtn.onclick = () => {
  if (conn && conn.open) conn.send({ type: "photo-declined" });
  incomingBox.classList.add("hidden");
  pendingIncoming = null;
  statusEl.textContent = "Transfer declined.";
};

// MediaPipe Hand Landmarker
async function loadHandLandmarker() {
  gestureBadge.textContent = "LOADING MODEL...";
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

// Simple gesture classifier matching your roadmap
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

cameraBtn.onclick = async () => {
  if (cameraRunning) return;
  cameraBtn.disabled = true;
  if (!handLandmarker) await loadHandLandmarker();

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user" },
    audio: false
  });
  video.srcObject = stream;
  await video.play();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  cameraRunning = true;
  cameraBtn.textContent = "Camera Running";
  detectLoop();
};

function detectLoop() {
  if (!cameraRunning) return;
  const now = performance.now();
  const result = handLandmarker.detectForVideo(video, now);

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (result.landmarks && result.landmarks.length > 0) {
    const lm = result.landmarks[0];
    // Draw hand dots
    ctx.fillStyle = "#38bdf8";
    for (const pt of lm) {
      ctx.beginPath();
      ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    const gesture = classifyGesture(lm);
    gestureBadge.textContent = `GESTURE: ${gesture}`;

    // Hold OPEN_HAND for 1.5s to trigger send
    if (gesture === "OPEN_HAND" && !sentCooldown && conn && conn.open && selectedFile) {
      if (!holdStart) holdStart = now;
      const pct = Math.min(100, ((now - holdStart) / HOLD_MS) * 100);
      holdBar.style.width = pct + "%";

      if (now - holdStart >= HOLD_MS) {
        holdStart = null;
        holdBar.style.width = "0%";
        sentCooldown = true;
        sendSelectedPhoto();
        setTimeout(() => (sentCooldown = false), 3000);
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

  requestAnimationFrame(detectLoop);
}

initPeer();

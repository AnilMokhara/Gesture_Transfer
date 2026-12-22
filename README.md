# Gesture Photo Transfer

A browser-based, peer-to-peer photo transfer web application controlled by real-time hand gestures. Built as an installable Progressive Web App (PWA), it lets you pair two devices with a 4-digit code, "grab" a photo on the sending device by closing your fist, and reveal it on the receiving device by opening your fist.

**Live Demo:** [gesturefiletransfer.vercel.app](https://gesturefiletransfer.vercel.app)

---

## Features

- **4-Digit Device Pairing:** Connect two devices quickly using a numeric pairing code powered by WebRTC ([PeerJS](https://peerjs.com/)).
- **On-Device Hand Tracking:** Uses Google's **MediaPipe Hand Landmarker** directly in the browser—no video frames are ever sent to a server.
- **Distraction-Free Full-Screen Mode:** Hides the camera feed and controls during transfer so only the photo and minimal gesture prompts are visible.
- **Pre-Transfer on Grab:** Closing your fist on the sending device immediately compresses and transfers the photo in chunks over WebRTC, so opening your fist on the receiving device displays it almost instantly.
- **Installable PWA:** Includes a Web App Manifest and Service Worker so it can be installed to an Android home screen from Chrome for a full-screen, app-like experience.

---

## How It Works

1. **Open the App:** Open [gesturefiletransfer.vercel.app](https://gesturefiletransfer.vercel.app) in Chrome on both devices.
2. **Pair Devices:**
   - On the **Receiver**, switch to the **Receive Photo** tab to get a 4-digit code, then tap **Open Full-Screen Receiver**.
   - On the **Sender**, enter the 4-digit code, tap **Pair**, select a photo, and tap **Open Full-Screen Photo**.
3. **Transfer with Gestures:**
   - **Sender:** Show an **Open Hand**, then **Close your Fist** to grab and send the photo.
   - **Receiver:** Once the prompt shows **Open your fist**, make a **Fist** and **Open your Hand** to reveal the photo and save it.

---

## Tech Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript (ES Modules)
- **Computer Vision:** MediaPipe Tasks Vision (`@mediapipe/tasks-vision` — Hand Landmarker)
- **Peer-to-Peer Transfer:** WebRTC via PeerJS (chunked binary transfer with client-side canvas compression)
- **PWA:** Web App Manifest (`manifest.json`), Service Worker (`sw.js`), Screen Wake Lock API
- **Deployment:** Vercel

---

## Project Structure

```text
Gesture_File_Transfer/
├── index.html      # App layout, setup views, and full-screen photo stage
├── style.css       # Mobile-first dark UI and transition animations
├── app.js          # MediaPipe hand tracking, gesture logic, compression, and WebRTC transfer
├── manifest.json   # PWA metadata for Android home screen installation
├── sw.js           # Service worker for PWA installability
├── icon.svg        # Application icon
└── README.md       # Project documentation

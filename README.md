# Gesture_File_Transfer

# Gesture-controlled photo transfer: roadmap and Step 1

This repository starts with a webcam development harness. It detects hand landmarks and labels a few simple poses; it does not transfer files yet.

## Architecture

The planned Android-to-Android flow uses a companion browser client (or app) on both phones. The sender selects one or more local photos, makes a gesture to start sharing, and pairs with a receiver through a short-lived QR code or code. The receiver client confirms the incoming photos. A small Python service can handle pairing/signaling and provide a local-network fallback; the preferred later design sends photo bytes directly between the two clients over WebRTC when both browsers support it. The Python webcam app in Step 1 is a development harness, not the final phone camera path.

Phones without the receiver client cannot accept a transfer, and this prototype does not make a phone universally compatible by itself.

## Implementation roadmap

1. **Gesture prototype (current):** OpenCV webcam capture, MediaPipe Hand Landmarker, overlay, and offline checks for OPEN_HAND, FIST, PEACE, POINT, and PINCH.
2. **Gesture interaction:** Add hold-time/debounce rules and map a deliberate gesture sequence to a share action; avoid accidental sends.
3. **Pairing and receiving client:** Build a receiver page that displays a pairing code/QR and requires the user to accept an incoming transfer.
4. **Photo transfer:** Add a Python signaling/session service, then send encrypted photo data over a local-network/WebRTC connection. Include an explicit receiver confirmation and expiry for pairing sessions.
5. **Android deployment and compatibility pass:** Use browser camera access and web-based hand tracking in the phone clients, then validate the supported Android browsers/devices. Keep a Python webcam mode for desktop development and debugging.

## Step 1: install and run

Use 64-bit Python 3.12 for this pinned environment. MediaPipe 0.10.21 publishes Python 3.12 wheels; the Python 3.15 interpreter currently on the development machine is outside this pinned setup.

From the repository root, create and activate a virtual environment, then install the dependencies:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

On macOS/Linux, use `python3.12 -m venv .venv`, then activate with `source .venv/bin/activate` before the same pip commands.

Download Google's Hand Landmarker model into `models/hand_landmarker.task`:

```powershell
New-Item -ItemType Directory -Force models | Out-Null
Invoke-WebRequest `
  -Uri "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task" `
  -OutFile "models/hand_landmarker.task"
```

Then run the camera prototype:

```powershell
python -m gesture_transfer.webcam_demo
```

Raise one hand in view of the webcam. The preview draws the detected hand landmarks and shows `GESTURE: OPEN_HAND`, `FIST`, `PEACE`, `POINT`, `PINCH`, `OTHER`, or `NO_HAND`. Press **Q** to close it. If camera 0 is unavailable, try `python -m gesture_transfer.webcam_demo --camera 1`.

## Gesture rule checks

Run the offline classifier checks from the repository root:

```powershell
python -m unittest discover -s tests -v
```

These checks use synthetic landmark coordinates and need no webcam or MediaPipe model. They verify the gesture rules, not camera accuracy. Live recognition still depends on camera permissions, lighting, hand position, and the selected browser/device in later Android steps.

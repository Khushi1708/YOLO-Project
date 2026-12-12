/**
 * Camera enumeration and stream acquisition helpers.
 * Handles device selection, graceful fallback when a preferred camera is disconnected,
 * and human-readable error messages for permission/hardware issues.
 */

export async function listCameras() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== "function") return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    let idx = 1;
    return devices
      .filter((d) => d.kind === "videoinput")
      .map((d) => ({
        deviceId: d.deviceId || "",
        label: d.label || `Camera ${idx++}`,
        hasLabel: Boolean(d.label),
      }));
  } catch {
    return [];
  }
}

export async function openCameraStream(deviceId) {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
    throw Object.assign(new Error("insecure context"), { name: "InsecureContext" });
  }
  const baseVideo = { width: { ideal: 1280 }, height: { ideal: 720 } };
  if (deviceId) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...baseVideo, deviceId: { exact: deviceId } },
        audio: false,
      });
      return { stream, fellBack: false };
    } catch (err) {
      if (err && (err.name === "OverconstrainedError" || err.name === "NotFoundError" || err.name === "DevicesNotFoundError")) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: baseVideo, audio: false });
        return { stream, fellBack: true };
      }
      throw err;
    }
  }
  const stream = await navigator.mediaDevices.getUserMedia({ video: baseVideo, audio: false });
  return { stream, fellBack: false };
}

export function describeMediaError(err, source) {
  const n = err && err.name;
  if (source === "cam") {
    if (n === "NotAllowedError" || n === "PermissionDeniedError") {
      return "Camera access is blocked. Allow the camera for this site in your browser’s address bar or site settings, then press Start again.";
    }
    if (n === "NotFoundError" || n === "DevicesNotFoundError") {
      return "No camera was found. Connect one, or switch the source to Video file or Image.";
    }
    if (n === "NotReadableError" || n === "TrackStartError") {
      return "The camera is in use by another app or tab. Close it there and try again.";
    }
    if (n === "OverconstrainedError") {
      return "This camera can’t provide the requested resolution. Try another camera.";
    }
    if (n === "InsecureContext" || n === "SecurityError") {
      return "The camera only works on HTTPS or localhost. Open this page from one of those addresses.";
    }
    return `The camera couldn’t be started (${(err && err.message) || n || "unknown error"}).`;
  }
  if (source === "img") {
    return (err && err.message) || "Couldn’t load that image. Use a valid JPG, JPEG, PNG, or WEBP file.";
  }
  return "This browser can’t play that video. Try an MP4 (H.264) or WebM file.";
}

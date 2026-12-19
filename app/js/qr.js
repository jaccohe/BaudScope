// QR-code tonen en scannen voor het delen van een kamer.
import { qrcode } from '../vendor/qrcode.mjs';

/** Geeft een SVG-string met de QR-code voor `text`. */
export function qrSvg(text) {
  const qr = qrcode(0, 'M'); // 0 = kleinste versie die past
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
}

let jsQRPromise = null;
function loadJsQR() {
  // Alleen nodig als de browser geen BarcodeDetector heeft (bijv. desktop-Firefox).
  jsQRPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/jsQR.js', import.meta.url).href;
    s.onload = () => resolve(window.jsQR);
    s.onerror = () => reject(new Error('QR-scanner kon niet laden'));
    document.head.appendChild(s);
  });
  return jsQRPromise;
}

async function makeDetector() {
  if ('BarcodeDetector' in window) {
    try {
      const formats = await BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) {
        const det = new BarcodeDetector({ formats: ['qr_code'] });
        return async (video) => (await det.detect(video))[0]?.rawValue ?? null;
      }
    } catch { /* val terug op jsQR */ }
  }
  const jsQR = await loadJsQR();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (video) => {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    canvas.width = w; canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    return jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}

/**
 * Start de camera in `video` en lost op met de eerste gescande tekst.
 * Afbreken met `signal`.
 */
export async function scanQr(video, signal) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Geen camera beschikbaar in deze browser');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' } }, audio: false,
  });
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  signal?.addEventListener('abort', stop, { once: true });
  try {
    video.srcObject = stream;
    await video.play();
    const detect = await makeDetector();
    while (!signal?.aborted) {
      const text = await detect(video).catch(() => null);
      if (text) return text;
      await new Promise((r) => setTimeout(r, 150));
    }
    return null;
  } finally {
    stop();
    video.srcObject = null;
  }
}

/** Haalt kamer en wachtwoord uit een BaudScope-link, of null. */
export function parseRoomLink(text) {
  try {
    const url = new URL(text);
    const params = new URLSearchParams(url.hash.slice(1));
    const room = params.get('room');
    return room ? { room, pw: params.get('pw') || '' } : null;
  } catch {
    return null;
  }
}

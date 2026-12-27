// Lit un QR code avec l'appareil photo. L'image reste sur le téléphone.
import jsQR from '../vendor/jsqr.mjs';

export class Scanner {
  constructor(video, onText) { this.video = video; this.onText = onText; }
  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
    if (this.done) { stream.getTracks().forEach((t) => t.stop()); return; }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.timer = setInterval(() => this._look(), 200);
  }
  _look() {
    const v = this.video;
    if (!v.videoWidth) return;
    const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    const w = (this.canvas.width = Math.round(v.videoWidth * k));
    const h = (this.canvas.height = Math.round(v.videoHeight * k));
    this.ctx.drawImage(v, 0, 0, w, h);
    const hit = jsQR(this.ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
    if (hit?.data) this.onText(hit.data);
  }
  stop() {
    this.done = true;
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
  }
}

// Garde l'écran allumé tant que l'appli travaille.
export class Wake {
  constructor(onChange) {
    this.onChange = onChange;
    this.held = false;
    this.on = false;
    this.vis = () => this.ask();
  }
  start() {
    this.on = true;
    document.addEventListener('visibilitychange', this.vis);
    this.timer = setInterval(this.vis, 10000);
    return this.ask();
  }
  async ask() {
    if (!this.on || this.held || this.busy || document.visibilityState !== 'visible') return;
    this.busy = true;
    try {
      const l = await navigator.wakeLock.request('screen');
      if (!this.on) { l.release(); return; }
      this.lock = l;
      this.held = true;
      l.addEventListener('release', () => { this.held = false; this.onChange?.(false); });
    } catch { this.held = false; } finally { this.busy = false; }
    if (this.on) this.onChange?.(this.held);
  }
  stop() {
    this.on = false;
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.vis);
    this.lock?.release().catch(() => {});
    this.lock = null;
  }
}

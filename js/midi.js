// Keyboards connected with a USB cable (MIDI). Works in Chrome and Edge on computers, not on iPhones.
export class Cable {
  static supported = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;

  /** onNote(midi) when a key is pressed; onChange() when a keyboard is plugged in or out. */
  constructor({ onNote, onChange }) {
    Object.assign(this, { onNote, onChange, access: null, name: '', on: false });
  }

  get asked() { return !!this.access; }

  /** Asks the browser for permission. Returns false if that was refused. */
  async connect() {
    if (this.access) return true;
    try { this.access = await navigator.requestMIDIAccess(); } catch { return false; }
    this.access.onstatechange = () => this.#look();
    this.#look();
    return true;
  }

  /** Connects by itself when the player has allowed it before. */
  async reconnect() {
    if (!Cable.supported) return;
    try {
      const { state } = await navigator.permissions.query({ name: 'midi' });
      if (state === 'granted') await this.connect();
    } catch { /* this browser can't tell, so wait for the button */ }
  }

  #look() {
    const inputs = [...this.access.inputs.values()].filter((i) => i.state === 'connected' && !/through/i.test(i.name ?? ''));
    for (const i of inputs) i.onmidimessage = ({ data: [status, key, force] }) => { if ((status & 0xf0) === 0x90 && force > 0) this.onNote(key); };
    const was = this.on + this.name;
    this.on = inputs.length > 0;
    this.name = inputs[0]?.name || 'keyboard';
    if (was !== this.on + this.name) this.onChange();
  }
}

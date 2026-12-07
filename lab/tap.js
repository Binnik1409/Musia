// Runs on the audio thread: passes microphone samples on in blocks, with the frame number of the first one,
// so that notes from a cable can be placed exactly in the recording.
class Tap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(1024);
    this.n = 0;
  }
  process([input]) {
    const ch = input[0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) {
          this.port.postMessage({ frame: currentFrame + i + 1 - this.buf.length, samples: this.buf });
          this.buf = new Float32Array(1024);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('lab-tap', Tap);

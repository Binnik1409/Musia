// Scores recordings away from the page, so it stays responsive.
import { decodeWav } from './wav.js';
import { learn, score } from './score.js';

onmessage = ({ data: { id, name, buf, profile, learnFrom } }) => {
  try {
    if (learnFrom) {
      const p = learn({ ...decodeWav(learnFrom), name });
      postMessage({ id, learned: p });
      return;
    }
    const rec = { ...decodeWav(buf), name };
    postMessage({ id, result: score(rec, profile ? { profile } : {}) });
  } catch (e) {
    postMessage({ id, error: e.message });
  }
};

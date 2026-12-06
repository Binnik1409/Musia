import { bench } from './bench.js';
onmessage = (e) => postMessage(bench(e.data)[0]);

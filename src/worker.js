import { train } from './sim/training.js';
self.onmessage = ({ data }) => {
  try {
    for (const result of train(data)) self.postMessage({ result });
    self.postMessage({ done: true });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};

import { compareWins } from './short-win';

self.onmessage = event => {
  compareWins(event.data, value => self.postMessage(value));
};

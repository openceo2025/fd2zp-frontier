import type { GameState } from '@three-rules/engine';
import { findSwitchWins } from './switch-search';

self.onmessage=({data}:MessageEvent<GameState>)=>{
  const until=performance.now()+4000;
  self.postMessage(findSwitchWins(data,80000,()=>performance.now()>=until));
};

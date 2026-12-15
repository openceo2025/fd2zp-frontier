import { analyzeTrial } from './beta-evidence';
import { analyzeAi } from './ai-evidence';

const ai = process.argv[2] === '--ai';
if (process.argv.length !== (ai ? 4 : 3)) throw new Error('Pass a read-only database path');
console.log(JSON.stringify((ai ? analyzeAi : analyzeTrial)(process.argv.at(-1)!), null, 2));

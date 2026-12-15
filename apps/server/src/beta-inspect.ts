import { analyzeTrial } from './beta-evidence';

if (process.argv.length !== 3) throw new Error('Pass a read-only database path to beta:inspect');
console.log(JSON.stringify(analyzeTrial(process.argv[2]!), null, 2));

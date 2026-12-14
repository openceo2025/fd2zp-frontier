import { preview } from './play-beta.mjs';
import { checkOpponent } from './check-opponent.mjs';
import { chromium } from 'playwright-core';
const site = await preview(0,{},process.argv[2] ?? 'apps/web/dist');
try {
  const browser=await chromium.launch({ headless:true, args:['--disable-gpu'] });
  try { await checkOpponent(browser,site.url,process.env.FRONTIER_SCREENSHOTS,true); }
  finally { await browser.close(); }
} finally { await site.close(); }

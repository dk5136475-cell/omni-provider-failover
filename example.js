import { createFailover } from './index.js';

// Offline demonstration. Advance a clock in memory instead of waiting.
let clock = 0;
let busy = true;
const request = createFailover([
  {
    name: 'primary',
    run(text) {
      if (busy) throw { status: 429, headers: { 'retry-after': '2' } };
      return text.toUpperCase();
    }
  },
  { name: 'backup', run: text => text.toUpperCase() }
], { now: () => clock });

for (clock of [0, 1000, 2000]) {
  const { provider, value, attempts } = await request('namaste');
  console.log(clock + 'ms', provider, value, attempts[0]?.reason ?? 'ready');
  busy = false;
}

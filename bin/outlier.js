#!/usr/bin/env node
import { main } from '../src/app.js';

main(process.argv).catch((err) => {
  process.stdout.write('\x1b[0m\x1b[?25h\n');
  console.error(err?.stack || err);
  process.exit(1);
});

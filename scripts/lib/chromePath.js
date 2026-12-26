#!/usr/bin/env node
/* Exit 0 when puppeteer's own Chrome is installed, 3 when it is not (or puppeteer is not). Run as a child of scripts/prePush.js and
 * never required by it: puppeteer is a test package, and the pull request guard job runs prePush.js with node built-ins only.
 * puppeteer 26 gives the path back as a promise, so it is waited for. */
'use strict';
const fs = require('fs');
Promise.resolve()
  .then(() => require('puppeteer').executablePath())
  .then((p) => process.exit(fs.existsSync(p) ? 0 : 3), () => process.exit(3));

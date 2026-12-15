'use strict';
// Vercel entry point: Vercel finds this file and runs the exported Express app as one function.
// The website and app files in public/ are served by Vercel's CDN; everything else comes here.
require('express');
module.exports = require('./server/app');

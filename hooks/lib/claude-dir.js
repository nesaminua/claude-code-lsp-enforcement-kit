'use strict';

// User settings, plugins and .claude.json live in CLAUDE_CONFIG_DIR when it is set, otherwise in
// ~/.claude and ~/.claude.json (code.claude.com/docs/en/claude-directory). Read on each call:
// hooks inherit the variable from the CLI process.

const os = require('os');
const path = require('path');

function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

function claudeJson() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? path.join(dir, '.claude.json') : path.join(os.homedir(), '.claude.json');
}

module.exports = { claudeDir, claudeJson };

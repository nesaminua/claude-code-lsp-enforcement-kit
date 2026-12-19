'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, run, denied, reason } = require('./helpers');

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

// csharp-lsp as the only provider, its server is one of the sandbox stand-ins
function csharpBox(projectFile = 'App.csproj') {
  const box = sandbox();
  fs.writeFileSync(path.join(box.home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
  fs.mkdirSync(path.join(box.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(box.home, '.claude', 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'csharp-lsp@claude-plugins-official': true } }));
  if (projectFile) fs.writeFileSync(path.join(box.project, projectFile), '');
  return box;
}

for (const file of ['App.csproj', 'App.sln', 'App.slnx']) {
  test(`csharp-lsp counts in a project with ${file}`, () => {
    const r = run(csharpBox(file), 'bash-grep-block.js', bash('grep -rn "GetUserById" src/'));
    assert.equal(denied(r), true);
    assert.match(reason(r), /ToolSearch\("select:LSP"\)/);
  });
}

test('csharp-lsp stays silent without a C# project file', () => {
  const r = run(csharpBox(null), 'bash-grep-block.js', bash('grep -rn "GetUserById" src/'));
  assert.equal(r.stdout.trim(), '');
});

for (const command of [
  'grep -rn "GetUserById" Program.cs',
  'grep -rn GetUserById --include=*.cs .',
  'rg -t cs GetUserById',
  'cat notes.md; grep -rn "GetUserById" Program.cs',
]) {
  test(`a symbol grep over C# code is caught: ${command}`, () => {
    assert.equal(denied(run(csharpBox(), 'bash-grep-block.js', bash(command))), true);
  });
}

test('a grep over MSBuild and solution files runs', () => {
  for (const command of ['grep -n "PackageReference" App.csproj', 'grep -n TargetFramework Directory.Build.props', 'grep -n "GlobalSection" App.sln']) {
    assert.equal(denied(run(csharpBox(), 'bash-grep-block.js', bash(command))), false, command);
  }
});

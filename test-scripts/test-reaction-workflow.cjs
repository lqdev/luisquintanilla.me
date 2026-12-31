'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const reactions = require('../Scripts/reactions.cjs');

function extractStepScript(workflow, stepName) {
  const lines = workflow.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === `- name: ${stepName}`);
  assert.notEqual(start, -1, `workflow step not found: ${stepName}`);
  const scriptLine = lines.findIndex((line, index) => index > start && /^\s+script: \|\s*$/u.test(line));
  assert.notEqual(scriptLine, -1, `script block not found: ${stepName}`);
  const indent = lines[scriptLine].match(/^\s*/u)[0].length + 2;
  const body = [];
  for (let index = scriptLine + 1; index < lines.length; index += 1) {
    if (/^      - name: /u.test(lines[index])) break;
    if (lines[index].trim()) assert.ok(lines[index].startsWith(' '.repeat(indent)), `unexpected indentation in ${stepName}`);
    body.push(lines[index].trim() ? lines[index].slice(indent) : '');
  }
  assert.ok(body.some(Boolean), `empty script block: ${stepName}`);
  return body.join('\n');
}

test('prepare step keeps its status after github-script writes its automatic result', async () => {
  const workflow = fs.readFileSync('.github/workflows/process-reaction.yml', 'utf8');
  const script = extractStepScript(workflow, 'Validate issue and prepare the single data mutation');
  const issue = {
    number: 3221,
    state: 'open',
    user: { login: 'lqdev' },
    title: '[Reaction] 😂 xraymemory/shrooms.md',
    body: '### URL\n\nhttps://github.com/xraymemory/shrooms.md\n\n### Reaction\n\n😂\n\n### URL Title (Optional)\n\nxraymemory/shrooms.md: LOG IN, TURN ON, FREAK OUT',
    labels: [{ name: 'reaction' }],
    created_at: '2026-12-31T13:50:33Z',
  };
  const files = new Map([['Data/reactions.json', '[]']]);
  const outputs = new Map();
  const fsMock = {
    readFileSync: (name, encoding) => {
      assert.equal(encoding, 'utf8');
      return files.get(name);
    },
    writeFileSync: (name, value) => files.set(name, value),
    renameSync: (from, to) => files.set(to, files.get(from)),
  };
  const github = {
    rest: { issues: { get: async () => ({ data: issue }) }, pulls: { list: async () => ({ data: [] }) } },
    paginate: async () => [],
  };
  const core = { setOutput: (name, value) => outputs.set(name, value ?? '') };
  const context = { repo: { owner: 'lqdev', repo: 'luisquintanilla.me' }, payload: { action: 'labeled', sender: { login: 'lqdev' }, issue } };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('require', 'context', 'github', 'core', script);

  await run((name) => name === 'node:fs' ? fsMock : name === './Scripts/reactions.cjs' ? reactions : require(name), context, github, core);
  assert.equal(outputs.get('reaction_status'), 'changed');
  assert.equal(JSON.parse(files.get('Data/reactions.json')).length, 1);

  // actions/github-script writes its own result after the user script returns.
  core.setOutput('result', '');
  assert.equal(outputs.get('result'), '');
  assert.equal(outputs.get('reaction_status'), 'changed');

  assert.match(workflow, /steps\.prepare\.outputs\.reaction_status == 'changed'/u);
});

test('preparation guard rejects an empty status left by a workflow output collision', async () => {
  const workflow = fs.readFileSync('.github/workflows/process-reaction.yml', 'utf8');
  const script = extractStepScript(workflow, 'Verify reaction preparation outcome');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('process', 'core', script);
  const core = { info() {}, setOutput() {} };
  await assert.rejects(run({ env: { REACTION_STATUS: '', REACTION_REQUEST: '' } }, core), /without a recognized status/u);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyPullRequest } = require('./copilot-review-policy');

test('content paths are skipped', () => {
  for (const filename of ['_src/notes/a.md', '_src/posts/a.md', '_src/responses/a.md', '_src/bookmarks/a.md',
    '_src/media/a.jpg', '_src/marketplace/a.md', '_src/reviews/a.md', '_src/playlists/a.md',
    '_src/resources/ai-memex/a.md', 'Data/reactions.json', 'README.md']) {
    assert.equal(classifyPullRequest([{ filename }]).shouldReview, false, filename);
  }
});

test('code, workflow and mixed changes are reviewed', () => {
  for (const filename of ['Domain.fs', 'AtProtoBuilder.fs', '_src/css/custom/main.css', '_src/service-worker.js',
    '_src/offline.html', '.github/workflows/process-reaction.yml', '.github/scripts/example.js',
    'api/package.json', 'staticwebapp.config.json', '.devcontainer.json']) {
    assert.equal(classifyPullRequest([{ filename }]).shouldReview, true, filename);
  }
  assert.equal(classifyPullRequest([{ filename: '_src/posts/a.md' }, { filename: 'Domain.fs' }]).shouldReview, true);
});

test('deleted and renamed code files are reviewed', () => {
  assert.equal(classifyPullRequest([{ filename: 'Domain.fs', status: 'removed' }]).shouldReview, true);
  assert.equal(classifyPullRequest([{ filename: '_src/posts/a.md', previous_filename: 'Domain.fs', status: 'renamed' }]).shouldReview, true);
});

test('empty list is skipped', () => assert.equal(classifyPullRequest([]).shouldReview, false));

'use strict';

const CODE_EXTENSIONS = new Set([
  '.fs', '.fsx', '.fsi', '.fsproj', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.css', '.scss', '.html', '.ps1', '.sh', '.py', '.bicep', '.tf', '.yml', '.yaml'
]);

function isCodeFile(filename) {
  const path = filename.replaceAll('\\', '/').toLowerCase();
  const base = path.split('/').pop();
  if (['.devcontainer.json', 'staticwebapp.config.json', 'global.json', 'packages.lock.json', 'package.json', 'package-lock.json',
    'directory.build.props', 'directory.build.targets', 'directory.packages.props'].includes(base)) return true;
  if (path === 'data/reactions.json' || path.endsWith('.json')) {
    return /^api\//i.test(path) || /^infra\//i.test(path) || ['.devcontainer.json', 'staticwebapp.config.json', 'global.json', 'packages.lock.json', 'package.json', 'package-lock.json'].includes(base);
  }
  if (/\.(md|mdx|txt|jsonld|xml|svg|png|jpe?g|gif|webp|avif|mp4|m3u|woff2?|ttf|eot|ico)$/i.test(path)) return false;
  if (path.startsWith('.github/workflows/') && /\.ya?ml$/i.test(path)) return true;
  if (path.startsWith('.github/actions/') && path.split('/').length === 4 && /^action\.ya?ml$/i.test(base)) return true;
  if (/^api\//i.test(path) || /^infra\//i.test(path)) return CODE_EXTENSIONS.has('.' + base.split('.').pop());
  return CODE_EXTENSIONS.has('.' + base.split('.').pop());
}

function classifyPullRequest(files) {
  return { shouldReview: files.some(file => isCodeFile(file.filename) || (file.previous_filename && isCodeFile(file.previous_filename))) };
}

module.exports = { classifyPullRequest, isCodeFile };

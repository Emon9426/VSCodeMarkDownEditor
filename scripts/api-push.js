/**
 * 经 GitHub REST Data API 推送提交（github.com:443 被阻断、api.github.com 可达时的降级通道）
 * 流程：main tree → 逐文件 create blob → create tree → create commit → create ref
 * 用法：node scripts/api-push.js <分支名> <提交信息文件> <文件1> [文件2 ...]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = 'Emon9426/VSCodeMarkDownEditor';
const TMP = path.join(require('os').tmpdir(), 'mdword-api-push');
fs.mkdirSync(TMP, { recursive: true });

const gh = (args, input) => execFileSync('gh', args, {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  input: input, windowsHide: true
});

const branch = process.argv[2];
const msgFile = process.argv[3];
const files = process.argv.slice(4);
if (!branch || !msgFile || !files.length) {
  console.error('用法: node scripts/api-push.js <分支名> <提交信息文件> <文件...>');
  process.exit(1);
}
const message = fs.readFileSync(msgFile, 'utf8').trim();

// 1) base：远端 main 的 commit + tree
const ref = JSON.parse(gh(['api', `repos/${REPO}/git/ref/heads/main`]));
const baseSha = ref.object.sha;
const baseCommit = JSON.parse(gh(['api', `repos/${REPO}/git/commits/${baseSha}`]));
const baseTree = baseCommit.tree.sha;
console.log('base main:', baseSha.slice(0, 8), 'tree:', baseTree.slice(0, 8));

// 2) 逐文件 blob（内容 base64，规避编码与转义问题）
const tree = [];
for (const f of files) {
  const b64 = fs.readFileSync(f).toString('base64');
  const body = JSON.stringify({ content: b64, encoding: 'base64' });
  const blob = JSON.parse(gh(['api', '--method', 'POST', `repos/${REPO}/git/blobs`, '--input', '-'], body));
  tree.push({ path: f.replace(/\\/g, '/'), mode: '100644', type: 'blob', sha: blob.sha });
  console.log('blob:', f, blob.sha.slice(0, 8));
}

// 3) tree → commit → ref
const newTree = JSON.parse(gh(['api', '--method', 'POST', `repos/${REPO}/git/trees`, '--input', '-'],
  JSON.stringify({ base_tree: baseTree, tree: tree })));
const newCommit = JSON.parse(gh(['api', '--method', 'POST', `repos/${REPO}/git/commits`, '--input', '-'],
  JSON.stringify({ message: message, tree: newTree.sha, parents: [baseSha] })));
console.log('commit:', newCommit.sha);
gh(['api', '--method', 'POST', `repos/${REPO}/git/refs`, '--input', '-'],
  JSON.stringify({ ref: `refs/heads/${branch}`, sha: newCommit.sha }));
console.log('ref created:', branch);

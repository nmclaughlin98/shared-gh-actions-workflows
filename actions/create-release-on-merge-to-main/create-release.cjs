const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const pkgPath = process.env.PKG_PATH || 'package.json';
const tagPrefix = process.env.TAG_PREFIX || 'v';
const releaseBody = process.env.RELEASE_BODY || '';
const isDraft = process.env.IS_DRAFT === 'true';
const targetSha = process.env.GITHUB_SHA || '';
const githubOutput = process.env.GITHUB_OUTPUT;

if (!fs.existsSync(pkgPath)) {
    console.error(`❌ Missing ${pkgPath}.`);
    process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = pkg.version;

if (!version) {
    console.error(`❌ No "version" field found in ${pkgPath}.`);
    process.exit(1);
}

const tagName = `${tagPrefix}${version}`;
console.log(`Creating release ${tagName} from ${pkgPath}...`);

const args = [
    'release',
    'create',
    tagName,
    '--title',
    tagName,
    '--generate-notes',
];

if (targetSha) {
    args.push('--target', targetSha);
}

if (releaseBody.trim()) {
    args.push('--notes', releaseBody);
}

if (isDraft) {
    args.push('--draft');
}

execFileSync('gh', args, { stdio: 'inherit' });

if (githubOutput) {
    fs.appendFileSync(githubOutput, `version=${version}\ntag-name=${tagName}\n`);
}
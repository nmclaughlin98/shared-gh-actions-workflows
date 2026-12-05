const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const pkgPath = process.env.PKG_PATH || 'package.json';
const tagPrefix = process.env.TAG_PREFIX || 'v';
const lockPath = path.join(path.dirname(pkgPath), 'package-lock.json');

if (!fs.existsSync(pkgPath)) {
    console.error(`❌ Missing ${pkgPath}.`);
    process.exit(1);
}

if (!fs.existsSync(lockPath)) {
    console.error(`❌ Missing ${lockPath}. Run 'npm install' to generate it and commit the result.`);
    process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));

const pkgVersion = pkg.version;
const lockRootVersion = lock.version;
const lockPkgVersion = lock.packages?.['']?.version;

console.log(`Current ${pkgPath} version:          ${pkgVersion}`);
console.log(`Lockfile root version:               ${lockRootVersion ?? 'none'}`);
console.log(`Lockfile packages[""] version:     ${lockPkgVersion ?? 'none'}`);

if (pkgVersion !== lockRootVersion || (lockPkgVersion && pkgVersion !== lockPkgVersion)) {
    console.error(
        `❌ Version mismatch between ${pkgPath} (${pkgVersion}) and ${lockPath} (root: ${lockRootVersion ?? 'missing'}, packages[""]: ${lockPkgVersion ?? 'missing'}). Run 'npm install' to sync the lockfile before merging.`
    );
    process.exit(1);
}

const rawTags = execFileSync('git', ['tag', '--list', `${tagPrefix}*`, '--sort=-v:refname'], {
    encoding: 'utf8',
});

const latestTagLine = rawTags
    .split(/\r?\n/)
    .map((t) => t.trim())
    .find(Boolean);

// Filter out floating major tags like v1 if you also have v1.0.0, or strip prefix for comparison
const semverTags = rawTags
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => new RegExp(`^${tagPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+\\.\\d+\\.\\d+$`).test(t))
    .map((t) => t.slice(tagPrefix.length));

const latestTag = semverTags[0] || '';
console.log(`Latest Git tag version:              ${latestTag || 'none'}`);

if (!latestTag) {
    console.log('No existing tags found. Passing check.');
    process.exit(0);
}

const curr = pkgVersion.split('.').map(Number);
const latest = latestTag.split('.').map(Number);

for (let i = 0; i < 3; i++) {
    if ((curr[i] || 0) > (latest[i] || 0)) {
        console.log(`✅ Version ${pkgVersion} is bumped above ${latestTag}.`);
        process.exit(0);
    }
    if ((curr[i] || 0) < (latest[i] || 0)) {
        console.error(`❌ Version ${pkgVersion} is lower than latest tag ${latestTag}.`);
        process.exit(1);
    }
}

console.error(`❌ Version ${pkgVersion} is identical to latest tag ${latestTag}. Bump package.json before merging.`);
process.exit(1);
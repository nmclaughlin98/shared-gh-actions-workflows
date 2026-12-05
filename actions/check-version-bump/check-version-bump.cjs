const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

function parseSemver(version) {
    const match = String(version || '').trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!match) return null;
    return match.slice(1).map(Number);
}

function compareSemver(a, b) {
    for (let i = 0; i < 3; i += 1) {
        if (a[i] !== b[i]) return a[i] - b[i];
    }
    return 0;
}

async function writeStepSummary(markdown) {
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
        await fs.promises.appendFile(summaryPath, `${markdown}\n`, 'utf8');
    }
}

async function main() {
    const packagePath = process.env.PKG_PATH || process.env.INPUT_PACKAGE_PATH || process.argv[2];
    const tagPrefix = process.env.TAG_PREFIX || process.env.INPUT_TAG_PREFIX || process.argv[3] || '';

    if (!packagePath || !fs.existsSync(packagePath)) {
        throw new Error(`Package file not found at: ${packagePath}`);
    }

    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    const currentVersion = pkg.version;
    const currentParsed = parseSemver(currentVersion);

    if (!currentParsed) {
        throw new Error(`Invalid semver version "${currentVersion}" in ${packagePath}`);
    }

    const lockPath = path.join(path.dirname(packagePath), 'package-lock.json');
    let lockVersion = 'n/a';
    let lockMismatch = false;

    if (fs.existsSync(lockPath)) {
        const lockPkg = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        lockVersion = lockPkg.version || lockPkg.packages?.['']?.version || 'missing';
        if (lockVersion !== currentVersion) {
            lockMismatch = true;
        }
    }

    const tagsOutput = execSync(`git tag -l "${tagPrefix}[0-9]*.[0-9]*.[0-9]*"`, {
        encoding: 'utf8',
    }).trim();

    const versions = tagsOutput
        ? tagsOutput
            .split(/\r?\n/)
            .map((tag) => tag.slice(tagPrefix.length))
            .map((ver) => ({ raw: ver, parsed: parseSemver(ver) }))
            .filter((item) => item.parsed !== null)
            .sort((a, b) => compareSemver(b.parsed, a.parsed))
        : [];

    const latestVersion = versions.length ? versions[0].raw : 'none';
    const latestTag = versions.length ? `${tagPrefix}${latestVersion}` : 'none';
    const actionName = tagPrefix.replace(/\/v$/, '') || packagePath;

    const isBumped = !versions.length || compareSemver(currentParsed, versions[0].parsed) > 0;
    const nextPatch = versions.length
        ? `${versions[0].parsed[0]}.${versions[0].parsed[1]}.${versions[0].parsed[2] + 1}`
        : currentVersion;

    const passed = isBumped && !lockMismatch;
    let statusBadge = '✅ **Passed**';
    if (!isBumped) statusBadge = '❌ **Version Bump Required**';
    else if (lockMismatch) statusBadge = '❌ **Lockfile Version Mismatch**';

    const summaryLines = [
        `### Version Check: \`${actionName}\``,
        '',
        '| Action | Latest Tag | `package.json` | `package-lock.json` | Status |',
        '| :--- | :--- | :--- | :--- | :--- |',
        `| \`${actionName}\` | \`${latestTag}\` | \`${currentVersion}\` | \`${lockVersion}\` | ${statusBadge} |`,
    ];

    if (!isBumped) {
        summaryLines.push(
            '',
            `> **Fix required:** Bump \`${packagePath}\` (and \`${lockPath}\`) from \`${currentVersion}\` to at least \`${nextPatch}\` before merging.`,
        );

        await writeStepSummary(summaryLines.join('\n'));
        console.log(
            `::error file=${packagePath}::Version bump required for ${actionName}: package.json is still ${currentVersion} (latest tag is ${latestTag}). Bump to at least ${nextPatch}.`,
        );
        process.exitCode = 1;
        return;
    }

    if (lockMismatch) {
        summaryLines.push(
            '',
            `> **Fix required:** \`${lockPath}\` is at \`${lockVersion}\`, which does not match \`${packagePath}\` (\`${currentVersion}\`). Run \`npm install --package-lock-only\` in \`${path.dirname(packagePath)}\`.`,
        );

        await writeStepSummary(summaryLines.join('\n'));
        console.log(
            `::error file=${lockPath}::Version mismatch for ${actionName}: package.json is ${currentVersion} but package-lock.json is ${lockVersion}.`,
        );
        process.exitCode = 1;
        return;
    }

    await writeStepSummary(summaryLines.join('\n'));
    console.log(`✅ ${actionName}: ${currentVersion} is greater than ${latestTag} and matches package-lock.json.`);
}

main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
});
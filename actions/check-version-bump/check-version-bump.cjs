const fs = require('node:fs');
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
    const packagePath = process.env.INPUT_PACKAGE_PATH || process.argv[2];
    const tagPrefix = process.env.INPUT_TAG_PREFIX || process.argv[3] || '';

    if (!packagePath || !fs.existsSync(packagePath)) {
        throw new Error(`Package file not found at: ${packagePath}`);
    }

    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    const currentVersion = pkg.version;
    const currentParsed = parseSemver(currentVersion);

    if (!currentParsed) {
        throw new Error(`Invalid semver version "${currentVersion}" in ${packagePath}`);
    }

    execSync('git fetch --tags --force', { stdio: 'ignore' });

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

    const statusBadge = isBumped ? '✅ **Passed**' : '❌ **Version Bump Required**';

    const summaryLines = [
        `### Version Check: \`${actionName}\``,
        '',
        '| Action | Package File | Latest Released Tag | Current `package.json` | Status |',
        '| :--- | :--- | :--- | :--- | :--- |',
        `| \`${actionName}\` | \`${packagePath}\` | \`${latestTag}\` | \`${currentVersion}\` | ${statusBadge} |`,
    ];

    if (!isBumped) {
        summaryLines.push(
            '',
            `> **Fix required:** Bump \`${packagePath}\` (and its \`package-lock.json\`) from \`${currentVersion}\` to at least \`${nextPatch}\` before merging.`,
        );

        await writeStepSummary(summaryLines.join('\n'));
        console.log(
            `::error file=${packagePath}::Version bump required for ${actionName}: package.json is still ${currentVersion} (latest tag is ${latestTag}). Bump to at least ${nextPatch}.`,
        );
        process.exitCode = 1;
        return;
    }

    await writeStepSummary(summaryLines.join('\n'));
    console.log(`✅ ${actionName}: ${currentVersion} is greater than ${latestTag}.`);
}

main().catch(async (error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
});
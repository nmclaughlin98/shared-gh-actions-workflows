const fs = require('node:fs/promises');
const path = require('node:path');
const { resolvePullRequestTitle } = require('./generate-pr-title.cjs');

const commitsMarker = 'pr-commits';
const dateMarker = 'pr-date';
const summaryMarker = 'pr-summary';
const testingMarker = 'pr-testing';
const pageSize = 100;
const BUILD_COMMANDS = new Map([
    ['Check TypeScript Compilation', 'npm run build'],
    ['Synthesize CDK App (dev)', 'npx cdk synth -c env=dev --output cdk-out/dev'],
    ['Synthesize CDK App (prod)', 'npx cdk synth -c env=prod --output cdk-out/prod'],
]);

function escapeHtml(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatCommitShaLink(commit, repositoryUrl = '') {
    const shortSha = commit.sha.slice(0, 7);
    const url = commit.html_url || (repositoryUrl ? `${repositoryUrl.replace(/\/+$/, '')}/commit/${commit.sha}` : '');

    return url ? `[\`${shortSha}\`](${url})` : `\`${shortSha}\``;
}

function formatShortTimestamp(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) throw new Error('Invalid date provided for PR timestamp.');

    const parts = new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Europe/London',
    }).formatToParts(date);

    const getPart = (type) => parts.find((part) => part.type === type)?.value || '';
    const dayPeriod = getPart('dayPeriod').toLowerCase();

    return `${getPart('weekday')}, ${getPart('day')} ${getPart('month')} ${getPart('year')} - ${getPart('hour')}:${getPart('minute')} ${dayPeriod}`;
}

function formatRelativeTimeTag(isoString) {
    const date = new Date(isoString);

    if (Number.isNaN(date.getTime())) throw new Error('Invalid ISO date for relative-time tag.');

    const iso = date.toISOString();

    return `<relative-time datetime="${iso}">${escapeHtml(formatShortTimestamp(iso))}</relative-time>`;
}

function extractExistingSection(body, markerName) {
    const startMarker = `<!-- ${markerName}:start -->`;
    const endMarker = `<!-- ${markerName}:end -->`;
    const startIndex = body.indexOf(startMarker);
    const endIndex = body.indexOf(endMarker);

    if (startIndex < 0 || endIndex < startIndex + startMarker.length) return '';

    return body.slice(startIndex + startMarker.length, endIndex).trim();
}

function parseExistingTimelineRows(existingSection) {
    const rows = [];

    for (const line of existingSection.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|')) continue;

        const cells = trimmed
            .split('|')
            .slice(1, -1)
            .map((cell) => cell.trim());

        if (cells.length !== 4) continue;
        if (cells[0] === 'Status' || /^:?-+:?$/.test(cells[0])) continue;

        rows.push({
            status: cells[0],
            author: cells[1],
            timestamp: cells[2],
            statusUpdated: cells[3],
        });
    }

    return rows;
}

function buildTimelineRow(statusLabel, author, isoTimestamp) {
    return {
        status: statusLabel,
        author,
        timestamp: formatShortTimestamp(isoTimestamp),
        statusUpdated: formatRelativeTimeTag(isoTimestamp),
    };
}

function formatTimelineTable(pullRequest, existingBody = '', eventContext = {}) {
    const existingSection = extractExistingSection(existingBody, dateMarker);
    const rows = parseExistingTimelineRows(existingSection);
    const defaultAuthor = pullRequest.user?.login ? `@${pullRequest.user.login}` : 'Unknown';
    const actor = eventContext.sender?.login ? `@${eventContext.sender.login}` : defaultAuthor;
    const action = eventContext.action || '';
    const nowIso = new Date().toISOString();

    if (rows.length === 0) {
        const initialStatus = pullRequest.draft ? '🟡 **Draft Opened**' : '🟢 **Opened**';
        rows.push(buildTimelineRow(initialStatus, defaultAuthor, pullRequest.created_at));
    }

    const firstStatus = rows[0].status;
    const lastStatus = rows[rows.length - 1].status;
    const startedAsDraft = firstStatus.includes('Draft Opened');

    if (pullRequest.merged_at) {
        if (!lastStatus.includes('Merged')) {
            rows.push(buildTimelineRow('🟣 **Merged**', actor, pullRequest.merged_at));
        }
    } else if (pullRequest.state === 'closed') {
        if (!lastStatus.includes('Closed')) {
            rows.push(buildTimelineRow('🔴 **Closed**', actor, pullRequest.closed_at || nowIso));
        }
    } else if (pullRequest.draft) {
        if (!lastStatus.includes('Draft')) {
            const draftLabel = startedAsDraft ? '🟡 **Draft Opened**' : '🟡 **Marked as Draft**';
            rows.push(buildTimelineRow(draftLabel, actor, nowIso));
        }
    } else if (action === 'ready_for_review' || lastStatus.includes('Draft')) {
        const readyLabel = startedAsDraft ? '🟢 **Ready for Review**' : '🟢 **Opened**';
        if (lastStatus !== readyLabel) {
            rows.push(buildTimelineRow(readyLabel, actor, nowIso));
        }
    }

    const tableLines = [
        '| Status | Author | Timestamp | Status Updated |',
        '| :--- | :--- | :--- | :--- |',
        ...rows.map((row) => `| ${row.status} | ${row.author} | ${row.timestamp} | ${row.statusUpdated} |`),
    ];

    return tableLines.join('\n');
}

function formatCommits(commits, repositoryUrl = '') {
    if (!commits.length) return '- No commits yet.';

    return commits
        .map((commit) => {
            const subject = commit.commit.message.split(/\r?\n/, 1)[0].trim() || '(empty commit message)';
            const safeSubject = escapeHtml(subject.replace(/`/g, "'"));
            const shaLink = formatCommitShaLink(commit, repositoryUrl);

            return `- ${shaLink} ${safeSubject}`;
        })
        .join('\n');
}

function parseCommitFileSections(rawDetails) {
    const sections = new Map();
    let currentFile = null;
    let currentBullets = [];

    const flush = () => {
        if (currentFile && currentBullets.length > 0) {
            sections.set(currentFile, currentBullets);
        }
    };

    for (const line of rawDetails.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        const headingMatch = trimmed.match(/^##\s+(.+)$/);
        if (headingMatch) {
            flush();
            currentFile = headingMatch[1].trim().replace(/`/g, "'");
            currentBullets = [];
            continue;
        }

        if (currentFile && /^[-*]\s+/.test(trimmed)) {
            currentBullets.push(`  ${trimmed}`);
        }
    }

    flush();

    return sections;
}

function formatCommitDetailsSummary(commits, repositoryUrl = '') {
    const latestByFile = new Map();

    for (const commit of commits) {
        const lines = commit.commit.message.split(/\r?\n/);
        const rawDetails = lines.slice(1).join('\n').trim();
        if (!rawDetails) continue;

        const fileSections = parseCommitFileSections(rawDetails);
        const shaLink = formatCommitShaLink(commit, repositoryUrl);

        for (const [filePath, bullets] of fileSections.entries()) {
            // Re-setting overwrites older entries so only the latest commit's changes remain per file
            latestByFile.delete(filePath);
            latestByFile.set(filePath, { shaLink, bullets });
        }
    }

    if (!latestByFile.size) return '';

    return [...latestByFile.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filePath, { shaLink, bullets }]) => `- **\`${filePath}\`** (${shaLink})\n${bullets.join('\n')}`)
        .join('\n');
}

function categorizeFile(filename) {
    const lower = filename.toLowerCase();

    if (lower.startsWith('.github/')) return 'CI & Workflows';
    if (/(^|\/)(test|tests|__tests__|spec|specs)\//i.test(lower) || /\.(test|spec)\.[^.]+$/i.test(lower)) {
        return 'Tests';
    }
    if (/(^|\/)(cdk|infra|infrastructure|terraform|cloudformation)\//i.test(lower) || lower.endsWith('.tf')) {
        return 'Infrastructure';
    }
    if (/\.(md|mdx|txt)$/i.test(lower) || lower.startsWith('docs/')) return 'Documentation';
    if (/\.(tsx|jsx|css|scss|html|svg)$/i.test(lower) || lower.includes('/components/')) {
        return 'UI & Components';
    }
    if (/(package(-lock)?\.json|tsconfig.*\.json|\.eslintrc.*|eslint\.config\..*|vite\.config\..*)$/i.test(lower)) {
        return 'Dependencies & Config';
    }

    return 'Core Logic';
}

function formatDeterministicSummary(commits, files) {
    if (!commits.length && !files.length) return '- No changes recorded yet.';

    const totalAdditions = files.reduce((sum, file) => sum + (file.additions || 0), 0);
    const totalDeletions = files.reduce((sum, file) => sum + (file.deletions || 0), 0);
    const commitLabel = `${commits.length} commit${commits.length === 1 ? '' : 's'}`;
    const fileLabel = `${files.length} file${files.length === 1 ? '' : 's'}`;

    const header = files.length
        ? `Updated **${fileLabel}** (\`+${totalAdditions}\` / \`-${totalDeletions}\` lines) across **${commitLabel}**:`
        : `Summary across **${commitLabel}**:`;

    if (!files.length) {
        return [
            header,
            ...commits.map((commit) => {
                const subject = commit.commit.message.split(/\r?\n/, 1)[0].trim() || '(empty commit message)';

                return `- ${escapeHtml(subject)}`;
            }),
        ].join('\n');
    }

    const grouped = new Map();

    for (const file of files) {
        const category = categorizeFile(file.filename);
        const list = grouped.get(category) || [];
        list.push(file);
        grouped.set(category, list);
    }

    const categoryLines = [...grouped.entries()].map(([category, groupFiles]) => {
        const previewNames = groupFiles
            .slice(0, 3)
            .map((file) => `\`${escapeHtml(path.basename(file.filename))}\``)
            .join(', ');
        const remainder = groupFiles.length > 3 ? `, and ${groupFiles.length - 3} more` : '';
        const countLabel = `${groupFiles.length} file${groupFiles.length === 1 ? '' : 's'}`;

        return `- **${category}:** Updated ${countLabel} (${previewNames}${remainder})`;
    });

    return [header, ...categoryLines].join('\n');
}

async function generateAiSummary(token, pullRequest, commits, files) {
    const endpoint = process.env.GITHUB_MODELS_URL || 'https://models.github.ai/inference/chat/completions';
    const model = process.env.GITHUB_MODELS_MODEL || 'openai/gpt-4o-mini';

    const commitLines = commits
        .slice(0, 30)
        .map((commit) => `- ${commit.commit.message.trim()}`)
        .join('\n');

    const fileLines = files
        .slice(0, 40)
        .map((file) => {
            const patchSnippet = file.patch ? `\n${file.patch.slice(0, 500)}` : '';

            return `File: ${file.filename} (${file.status}, +${file.additions}/-${file.deletions})${patchSnippet}`;
        })
        .join('\n---\n');

    const prompt = [
        'Write a concise, plain-English summary of this pull request for a software engineer.',
        'Focus on what changed and why, rather than quoting commit hashes or listing every file verbatim.',
        'Output 1 short paragraph (2-3 sentences) or up to 4 concise Markdown bullet points. Do not include a heading.',
        '',
        `PR Title: ${pullRequest.title || '(untitled)'}`,
        '',
        'Commits:',
        commitLines || '(none)',
        '',
        'Changed files and diff excerpts:',
        fileLines || '(none)',
    ].join('\n');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            signal: controller.signal,
            headers: {
                Accept: 'application/vnd.github+json',
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                'X-GitHub-Api-Version': '2022-11-28',
            },
            body: JSON.stringify({
                model,
                messages: [
                    {
                        role: 'system',
                        content: 'You write clear, accurate, concise pull request summaries in plain UK English.',
                    },
                    {
                        role: 'user',
                        content: prompt,
                    },
                ],
                temperature: 0.2,
                max_tokens: 250,
            }),
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`GitHub Models API failed (${response.status}): ${errText.slice(0, 200)}`);
        }

        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content?.trim();

        if (!content) throw new Error('GitHub Models returned an empty summary.');

        return content;
    } finally {
        clearTimeout(timeout);
    }
}

async function formatSummary(token, pullRequest, commits, files) {
    try {
        return await generateAiSummary(token, pullRequest, commits, files);
    } catch (error) {
        console.warn(`AI summary unavailable (${error.message}); using deterministic file summary.`);

        return formatDeterministicSummary(commits, files);
    }
}

function formatTesting(jobs) {
    if (!jobs) return 'CI results will be updated when the build workflow completes.';

    const outcomes = new Map();

    for (const job of jobs) {
        for (const step of job.steps || []) {
            const command = BUILD_COMMANDS.get(step.name);

            if (command) outcomes.set(command, step.conclusion || step.status || 'unknown');
        }
    }

    if (!outcomes.size) return 'Build workflow results were unavailable.';

    const results = [
        ['npm test', outcomes.get('npm test') || 'not run in the build workflow'],
        ...outcomes,
    ];

    return results.map(([command, outcome]) => {
        const result = outcome === 'success' ? 'passed' : outcome;

        return `- \`${command}\` — ${escapeHtml(result)}`;
    }).join('\n');
}

function hasMarkerPair(body, markerName) {
    return (
        body.includes(`<!-- ${markerName}:start -->`) ||
        body.includes(`<!-- ${markerName}:end -->`)
    );
}

function replaceMarkedSection(body, markerName, content) {
    const startMarker = `<!-- ${markerName}:start -->`;
    const endMarker = `<!-- ${markerName}:end -->`;
    const startIndex = body.indexOf(startMarker);
    const endIndex = body.indexOf(endMarker);

    if (
        startIndex < 0 ||
        endIndex < startIndex + startMarker.length ||
        body.indexOf(startMarker, startIndex + startMarker.length) >= 0 ||
        body.indexOf(endMarker, endIndex + endMarker.length) >= 0
    ) {
        return null;
    }

    return `${body.slice(0, startIndex + startMarker.length)}\n${content}\n${body.slice(endIndex)}`;
}

function extractTopPreamble(body) {
    const templateStartIndex = body.search(/^##\s+(Overview|Timeline|Date)\b/m);

    if (templateStartIndex <= 0) {
        return { preamble: '', remainingBody: body };
    }

    const preamble = body.slice(0, templateStartIndex).trim();
    const remainingBody = body.slice(templateStartIndex);

    return { preamble, remainingBody };
}

async function buildPullRequestBody(body, commits, pullRequest, jobs, summaryContent, eventContext = {}) {
    const { remainingBody } = extractTopPreamble(body);
    let result = remainingBody;
    const repositoryUrl = pullRequest.base?.repo?.html_url || eventContext.repositoryUrl || '';

    if (hasMarkerPair(result, dateMarker)) {
        const timelineContent = formatTimelineTable(pullRequest, result, eventContext);
        const withDate = replaceMarkedSection(result, dateMarker, timelineContent);
        if (withDate == null) return null;
        result = withDate;
    }

    if (hasMarkerPair(result, commitsMarker)) {
        const withCommits = replaceMarkedSection(result, commitsMarker, formatCommits(commits, repositoryUrl));
        if (withCommits == null) return null;
        result = withCommits;
    }

    if (hasMarkerPair(result, summaryMarker)) {
        const commitDetails = formatCommitDetailsSummary(commits, repositoryUrl);
        const finalSummary = commitDetails || summaryContent;
        const withSummary = replaceMarkedSection(result, summaryMarker, finalSummary);
        if (withSummary == null) return null;
        result = withSummary;
    }

    if (hasMarkerPair(result, testingMarker)) {
        const withTesting = replaceMarkedSection(result, testingMarker, formatTesting(jobs));
        if (withTesting == null) return null;
        result = withTesting;
    }

    return result;
}

async function requestJson(url, token, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...options.headers,
        },
    });

    const responseText = await response.text();
    let data = null;

    if (responseText) {
        try {
            data = JSON.parse(responseText);
        } catch (error) {
            throw new Error(`GitHub returned invalid JSON (${response.status}).`, { cause: error });
        }
    }

    if (!response.ok) {
        throw new Error(data?.message || `GitHub API request failed (${response.status}).`);
    }

    return data;
}

async function fetchPaginated(baseUrl, token) {
    const items = [];
    let page = 1;

    while (true) {
        const separator = baseUrl.includes('?') ? '&' : '?';
        const pageItems = await requestJson(
            `${baseUrl}${separator}per_page=${pageSize}&page=${page}`,
            token,
        );

        if (!Array.isArray(pageItems)) {
            throw new Error(`GitHub returned an invalid paginated list for ${baseUrl}.`);
        }

        items.push(...pageItems);

        if (pageItems.length < pageSize) break;

        page += 1;
    }

    return items;
}

async function writeRunPreview(title, body) {
    const previewLines = [
        '### Generated PR Preview',
        '',
        `**Title:** \`${title}\``,
        '',
        '````markdown',
        body,
        '````',
    ];
    const previewOutput = `${previewLines.join('\n')}\n`;

    console.log('\n--- Generated PR Markdown Preview ---\n');
    console.log(previewOutput);
    console.log('-------------------------------------\n');

    const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (stepSummaryPath) {
        await fs.appendFile(stepSummaryPath, previewOutput, 'utf8');
    }
}

async function main() {
    const eventPath = process.env.GITHUB_EVENT_PATH;
    const token = process.env.GITHUB_TOKEN;

    if (!eventPath || !token) throw new Error('GitHub event path and token are required.');

    const event = JSON.parse(await fs.readFile(eventPath, 'utf8'));
    const repository = event.repository;
    let pullRequest = event.pull_request;
    let jobs;

    if (!repository?.owner?.login || !repository?.name) {
        throw new Error('GitHub repository details are missing from the event.');
    }

    const apiUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
    const repositoryPath = `${repository.owner.login}/${repository.name}`;
    const repositoryUrl = repository.html_url || `https://github.com/${repositoryPath}`;

    if (event.workflow_run) {
        const run = event.workflow_run;
        const associatedPullRequests = await requestJson(
            `${apiUrl}/repos/${repositoryPath}/commits/${run.head_sha}/pulls?per_page=${pageSize}`,
            token,
        );

        if (!Array.isArray(associatedPullRequests)) {
            throw new Error('GitHub returned an invalid pull request list for the build commit.');
        }

        pullRequest = associatedPullRequests.find(
            (candidate) => candidate.state === 'open' && candidate.head?.sha === run.head_sha,
        );

        if (!pullRequest) {
            console.log('No open pull request matches the completed build.');

            return;
        }

        const result = await requestJson(
            `${apiUrl}/repos/${repositoryPath}/actions/runs/${run.id}/jobs?per_page=${pageSize}`,
            token,
        );

        if (!Array.isArray(result?.jobs)) throw new Error('GitHub returned invalid build job results.');
        jobs = result.jobs;
    } else if (!pullRequest) {
        throw new Error('This workflow requires a pull_request or workflow_run event.');
    }

    const body = pullRequest.body || '';
    const needsSummary = hasMarkerPair(body, summaryMarker);

    const commits = await fetchPaginated(
        `${apiUrl}/repos/${repositoryPath}/pulls/${pullRequest.number}/commits`,
        token,
    );

    const commitDetailsSummary = needsSummary ? formatCommitDetailsSummary(commits, repositoryUrl) : '';
    const shouldGenerateFallbackSummary = needsSummary && !commitDetailsSummary;
    const shouldFetchFiles = shouldGenerateFallbackSummary || commits.length > 1;

    const files = shouldFetchFiles
        ? await fetchPaginated(`${apiUrl}/repos/${repositoryPath}/pulls/${pullRequest.number}/files`, token)
        : [];

    const inferredTitle = await resolvePullRequestTitle(token, pullRequest, commits, files);

    const summaryContent = shouldGenerateFallbackSummary
        ? await formatSummary(token, pullRequest, commits, files)
        : '';

    const updatedBody = await buildPullRequestBody(
        body,
        commits,
        pullRequest,
        jobs,
        summaryContent,
        { action: event.action, sender: event.sender, repositoryUrl },
    );

    if (updatedBody == null) {
        console.warn('PR body markers are malformed or duplicated; generated sections were not updated.');

        return;
    }

    await writeRunPreview(inferredTitle || pullRequest.title || '(untitled)', updatedBody);

    const titleChanged = Boolean(inferredTitle && inferredTitle !== pullRequest.title);
    const bodyChanged = updatedBody !== body;

    if (!titleChanged && !bodyChanged) {
        console.log('Generated PR title and details are already up to date.');

        return;
    }

    const patchPayload = {};
    if (titleChanged) patchPayload.title = inferredTitle;
    if (bodyChanged) patchPayload.body = updatedBody;

    await requestJson(`${apiUrl}/repos/${repositoryPath}/pulls/${pullRequest.number}`, token, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchPayload),
    });

    console.log(`Updated generated details for PR #${pullRequest.number}.`);
}

if (require.main === module) {
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}

module.exports = {
    buildPullRequestBody,
    buildTimelineRow,
    categorizeFile,
    extractExistingSection,
    extractTopPreamble,
    formatCommitDetailsSummary,
    formatCommits,
    formatCommitShaLink,
    formatDeterministicSummary,
    formatRelativeTimeTag,
    formatShortTimestamp,
    formatSummary,
    formatTesting,
    formatTimelineTable,
    generateAiSummary,
    hasMarkerPair,
    parseCommitFileSections,
    parseExistingTimelineRows,
    replaceMarkedSection,
};
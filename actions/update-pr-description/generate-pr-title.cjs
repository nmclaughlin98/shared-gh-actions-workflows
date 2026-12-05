async function generateAiTitle(token, pullRequest, commits, files) {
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
        'Write a single concise pull request title based on these commits and file changes.',
        'Format strictly as: TYPE: Description (or TYPE(scope): Description if a scope is clear).',
        'TYPE must be in ALL CAPS from: FEAT, FIX, DOCS, STYLING, REFACTOR, PERF, TEST, CHORE, CI.',
        'Capitalize the first letter of Description, use past tense, and keep the entire title under 65 characters with no trailing period.',
        'Return ONLY the title text, with no quotes, markdown, or explanation.',
        '',
        `Current PR Title: ${pullRequest.title || '(untitled)'}`,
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
                        content: 'You write concise, conventional pull request titles in plain UK English.',
                    },
                    {
                        role: 'user',
                        content: prompt,
                    },
                ],
                temperature: 0.2,
                max_tokens: 60,
            }),
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`GitHub Models API failed (${response.status}): ${errText.slice(0, 200)}`);
        }

        const data = await response.json();
        const rawTitle = data?.choices?.[0]?.message?.content?.trim();

        if (!rawTitle) throw new Error('GitHub Models returned an empty title.');

        return rawTitle.replace(/^["'`]+|["'`]+$/g, '').replace(/\.$/, '').trim();
    } finally {
        clearTimeout(timeout);
    }
}

async function resolvePullRequestTitle(token, pullRequest, commits, files = []) {
    const fallbackTitle = pullRequest.title || '';

    if (!commits.length) return fallbackTitle;

    if (commits.length === 1) {
        const firstSubject = commits[0].commit.message.split(/\r?\n/, 1)[0].trim();

        return firstSubject || fallbackTitle;
    }

    try {
        const aiTitle = await generateAiTitle(token, pullRequest, commits, files);

        return aiTitle || fallbackTitle;
    } catch (error) {
        console.warn(`AI title generation unavailable (${error.message}); keeping existing PR title.`);

        return fallbackTitle;
    }
}

module.exports = {
    generateAiTitle,
    resolvePullRequestTitle,
};
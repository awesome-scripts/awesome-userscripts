import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, it } from 'node:test'
import { URL } from 'node:url'
import { parseHeading, validateReadme } from './check-readme.mjs'

function makeEntry({
    title = 'Alpha Script',
    href = 'https://example.com/alpha',
    description = 'Does something useful.',
    img = '<img width=511 src="https://example.com/alpha.png">',
    install = 'https://example.com/alpha.user.js',
    summaryIndent = '    ',
    closed = true
} = {}) {
    return [
        `<details> <!-- ${title} -->`,
        `${summaryIndent}<summary><a href="${href}">${title}</a> - ${description}</summary><br>`,
        '    <blockquote>',
        `        <a href="${href}">`,
        `            ${img}</a>`,
        '    </blockquote>',
        '    <blockquote>',
        `        💾 <a href="${install}">`,
        '            Install</a>',
        '    </blockquote>',
        ...(closed ? ['</details>'] : [])
    ].join('\n')
}

function makeValidReadme({
    toc = [
        '- [Scripts](#scripts)',
        '  - [Alpha](#-alpha)',
        '  - [Beta](#-beta)',
        '- [License](#license)'
    ],
    scriptsBody = [
        '### <img height=16 src="https://example.com/a.png"> Alpha',
        '',
        makeEntry({ title: 'Alpha Script' }),
        '',
        '### <img height=16 src="https://example.com/b.png"> Beta',
        '',
        makeEntry({ title: 'Beta Script', href: 'https://example.com/beta', install: 'https://example.com/beta.user.js' })
    ],
    trailingSection = ['## License', '', 'CC0.']
} = {}) {
    return [
        '# Contents',
        '',
        ...toc,
        '',
        '## Scripts',
        '',
        ...scriptsBody,
        '',
        ...trailingSection
    ].join('\n')
}

describe('parseHeading', () => {
    it('parses plain headings without a leading dash', () => {
        assert.deepEqual(parseHeading('Additional Catalogues'), {
            label: 'Additional Catalogues',
            anchor: 'additional-catalogues'
        })
    })

    it('adds a leading dash only when whitespace separates an icon from text', () => {
        assert.deepEqual(parseHeading('<picture><source srcset="x"><img height=16 src="y"></picture> Text-to-speech'), {
            label: 'Text-to-speech',
            anchor: '-text-to-speech'
        })
        assert.deepEqual(parseHeading('<img src="y">NoSpace'), {
            label: 'NoSpace',
            anchor: 'nospace'
        })
    })
})

describe('validateReadme', () => {
    it('passes on the repository README.md', () => {
        const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
        const result = validateReadme(readme)
        assert.deepEqual(result.errors, [])
        assert.ok(result.categories.length > 0)
        assert.ok(result.entriesByTitle.size > 0)
    })

    it('passes on a minimal valid document including when ## Scripts is the final section', () => {
        const readme = makeValidReadme({
            toc: ['- [Scripts](#scripts)', '  - [Alpha](#-alpha)', '  - [Beta](#-beta)'],
            trailingSection: []
        })
        const result = validateReadme(readme)
        assert.deepEqual(result.errors, [])
        assert.equal(result.categories.length, 2)
        assert.equal(result.entriesByTitle.size, 2)
    })

    it('reports missing # Contents without emitting a spurious count mismatch', () => {
        const readme = '## Scripts\n\n### Alpha\n\n' + makeEntry()
        const { errors } = validateReadme(readme)
        assert.deepEqual(errors, ['README.md: Missing "# Contents" section.'])
    })

    it('reports missing ## Scripts section', () => {
        const readme = '# Contents\n\n- [License](#license)\n\n## License\n\nCC0.\n'
        const { errors } = validateReadme(readme)
        assert.deepEqual(errors, ['README.md: Missing "## Scripts" section.'])
    })

    it('reports TOC mismatches', () => {
        const readme = makeValidReadme({
            toc: [
                '- [Scripts](#scripts)',
                '  - [Beta](#-beta)',
                '  - [Alpha](#-alpha)',
                '- [License](#license)'
            ]
        })
        const { errors } = validateReadme(readme)
        assert.equal(errors.length, 2)
        assert.match(errors[0], /TOC entry "\[Beta\]\(#-beta\)" does not match heading "Alpha"/)
    })

    it('reports unbalanced HTML tags including code and picture', () => {
        const readme = makeValidReadme({
            scriptsBody: [
                '### <picture><img height=16 src="https://example.com/a.png"> Alpha',
                '',
                makeEntry({ description: 'Uses <code>unclosed.' }),
                '',
                '### <img height=16 src="https://example.com/b.png"> Beta',
                '',
                makeEntry({ title: 'Beta Script' })
            ]
        })
        const { errors } = validateReadme(readme)
        assert.ok(errors.some(err => err.includes('Unbalanced <picture> tags')))
        assert.ok(errors.some(err => err.includes('Unbalanced <code> tags')))
    })

    it('reports entry markup issues: indentation, punctuation, backticks, spaces in URLs, and missing width', () => {
        const readme = makeValidReadme({
            scriptsBody: [
                '### <img height=16 src="https://example.com/a.png"> Alpha',
                '',
                makeEntry({ title: 'Bad Indent', summaryIndent: '' }),
                '',
                makeEntry({
                    title: 'Bad Markup',
                    description: 'Uses `backticks` and misses period',
                    img: '<img src="https://example.com/has space.png">'
                }),
                '',
                '### <img height=16 src="https://example.com/b.png"> Beta',
                '',
                makeEntry({ title: 'Beta Script' })
            ]
        })
        const { errors } = validateReadme(readme)
        assert.ok(errors.some(err => err.includes('Malformed or improperly indented <summary>')))
        assert.ok(errors.some(err => err.includes('description should end with terminal punctuation')))
        assert.ok(errors.some(err => err.includes('uses Markdown backticks inside HTML <summary>')))
        assert.ok(errors.some(err => err.includes('unescaped whitespace in URL')))
        assert.ok(errors.some(err => err.includes('missing a width attribute')))
    })

    it('reports unclosed <details> without swallowing later entries', () => {
        const readme = makeValidReadme({
            scriptsBody: [
                '### <img height=16 src="https://example.com/a.png"> Alpha',
                '',
                makeEntry({ title: 'Unclosed', closed: false }),
                '',
                '### <img height=16 src="https://example.com/b.png"> Beta',
                '',
                makeEntry({ title: 'Beta Script', description: 'Missing punctuation' })
            ]
        })
        const { errors } = validateReadme(readme)
        assert.ok(errors.some(err => err.includes('Unclosed <details> block.')))
        assert.ok(errors.some(err => err.includes('Entry "Beta Script" description should end with terminal punctuation.')))
    })

    it('reports out-of-order categories, duplicate categories, and duplicate entries in the same category', () => {
        const readme = makeValidReadme({
            toc: [
                '- [Scripts](#scripts)',
                '  - [Beta](#-beta)',
                '  - [Alpha](#-alpha)',
                '  - [Alpha](#-alpha)',
                '- [License](#license)'
            ],
            scriptsBody: [
                '### <img height=16 src="https://example.com/b.png"> Beta',
                '',
                makeEntry({ title: 'Zeta' }),
                '',
                makeEntry({ title: 'Alpha' }),
                '',
                makeEntry({ title: 'Alpha' }),
                '',
                '### <img height=16 src="https://example.com/a.png"> Alpha',
                '',
                makeEntry({ title: 'One' }),
                '',
                '### <img height=16 src="https://example.com/a.png"> Alpha',
                '',
                makeEntry({ title: 'Two' })
            ]
        })
        const { errors } = validateReadme(readme)
        assert.ok(errors.some(err => err.includes('Category "Alpha" is out of alphabetical order')))
        assert.ok(errors.some(err => err.includes('Duplicate category "Alpha"')))
        assert.ok(errors.some(err => err.includes('Entry "Alpha" in "Beta" is out of alphabetical order')))
        assert.ok(errors.some(err => err.includes('Duplicate entry "Alpha" in "Beta"')))
    })

    it('reports drifted cross-listed entries across categories (case-insensitive)', () => {
        const readme = makeValidReadme({
            scriptsBody: [
                '### <img height=16 src="https://example.com/a.png"> Alpha',
                '',
                makeEntry({ title: 'Shared Script', description: 'Original description.' }),
                '',
                '### <img height=16 src="https://example.com/b.png"> Beta',
                '',
                makeEntry({ title: 'Shared script', description: 'Drifted description.' })
            ]
        })
        const { errors } = validateReadme(readme)
        assert.ok(errors.some(err => err.includes('Cross-listed entry "Shared script" in "Beta" differs from "Alpha"')))
    })
})

import console from 'node:console'
import fs from 'node:fs'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'

const BALANCED_TAGS = [
    'details', 'summary', 'blockquote', 'table', 'thead',
    'tbody', 'tr', 'td', 'a', 'code', 'picture'
]

// Headings are plain text with an optional leading HTML icon
export function parseHeading(rawHeading) {
    const [, icon, text] = rawHeading.trim().match(/^((?:<[^>]+>\s*)*)(.*)$/s)
    const slug = text.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')
    return { label: text, anchor: /\s$/.test(icon) ? `-${slug}` : slug }
}

export function validateReadme(readme) {
    const lines = readme.split(/\r?\n/)
    const errors = []

    function addError(line, message) {
        errors.push(line ? `README.md:${line}: ${message}` : `README.md: ${message}`)
    }

    // 1. Check balanced HTML tags
    for (const tag of BALANCED_TAGS) {
        const opens = (readme.match(new RegExp(`<${tag}\\b`, 'gi')) || []).length
        const closes = (readme.match(new RegExp(`</${tag}\\s*>`, 'gi')) || []).length
        if (opens !== closes)
            addError(null, `Unbalanced <${tag}> tags: ${opens} opening vs ${closes} closing.`)
    }

    // 2. Check Table of Contents against actual ## / ### headings
    const tocStart = lines.findIndex(line => line.trim() === '# Contents')
    const tocEnd = tocStart === -1
        ? -1
        : lines.findIndex((line, idx) => idx > tocStart && /^##\s+/.test(line))

    const bodyHeadings = []
    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(/^(#{2,3})\s+(.+)$/)
        if (!match) continue
        bodyHeadings.push({ line: i + 1, level: match[1].length, ...parseHeading(match[2]) })
    }

    if (tocStart === -1 || tocEnd === -1) {
        addError(null, 'Missing "# Contents" section.')
    } else {
        const tocItems = []
        for (let i = tocStart + 1; i < tocEnd; i++) {
            const match = lines[i].match(/^\s*[-*]\s+\[([^\]]+)\]\(#([^)]+)\)\s*$/)
            if (match)
                tocItems.push({ line: i + 1, label: match[1], anchor: match[2] })
        }

        if (tocItems.length !== bodyHeadings.length) {
            addError(tocStart + 1, `TOC has ${tocItems.length} items, but body has ${bodyHeadings.length} ##/### headings.`)
        } else {
            for (let i = 0; i < tocItems.length; i++) {
                const toc = tocItems[i]
                const heading = bodyHeadings[i]
                if (toc.label !== heading.label || toc.anchor !== heading.anchor)
                    addError(toc.line, `TOC entry "[${toc.label}](#${toc.anchor})" does not match heading "${heading.label}" (#${heading.anchor}) at line ${heading.line}.`)
            }
        }
    }

    // 3. Parse script categories and entries under ## Scripts
    const scriptsStart = lines.findIndex(line => line.trim() === '## Scripts')
    const categories = []
    const entriesByCategory = new Map()
    const entriesByTitle = new Map()

    if (scriptsStart === -1) {
        addError(null, 'Missing "## Scripts" section.')
        return { errors, categories, entriesByTitle }
    }

    const nextSection = lines.findIndex((line, idx) => idx > scriptsStart && /^##\s+/.test(line))
    const scriptsEnd = nextSection === -1 ? lines.length : nextSection

    let currentCategory = null
    for (let i = scriptsStart + 1; i < scriptsEnd; i++) {
        const line = lines[i]
        if (line.startsWith('### ')) {
            const name = parseHeading(line.slice(4)).label
            const key = name.toLowerCase()
            currentCategory = name
            categories.push({ line: i + 1, name })
            if (entriesByCategory.has(key))
                addError(i + 1, `Duplicate category "${name}".`)
            else
                entriesByCategory.set(key, { name, entries: [] })
            continue
        }

        if (line.includes('<details>')) {
            const startLine = i + 1
            const blockLines = [line]
            let closed = line.includes('</details>')
            while (!closed && i + 1 < scriptsEnd) {
                const nextLine = lines[i + 1]
                if (nextLine.startsWith('### ') || nextLine.includes('<details>'))
                    break
                i++
                blockLines.push(nextLine)
                if (nextLine.includes('</details>'))
                    closed = true
            }
            if (!closed) {
                addError(startLine, 'Unclosed <details> block.')
                continue
            }

            const block = blockLines.join('\n')
            const summaryRegex = /^ {4}<summary><a href="([^"]+)">([^<]+)<\/a>\s*-\s*(.*?)<\/summary><br>$/
            const summaryIdx = blockLines.findIndex(blockLine => summaryRegex.test(blockLine))
            if (summaryIdx === -1) {
                addError(startLine, 'Malformed or improperly indented <summary> line in <details> entry.')
                continue
            }

            const summaryLine = startLine + summaryIdx
            const [, , title, description] = blockLines[summaryIdx].match(summaryRegex)
            if (!currentCategory) {
                addError(startLine, `Entry "${title}" appears before any ### category heading.`)
                continue
            }

            if (!/[.!?]\)?$/.test(description))
                addError(summaryLine, `Entry "${title}" description should end with terminal punctuation.`)
            if (description.includes('`'))
                addError(summaryLine, `Entry "${title}" uses Markdown backticks inside HTML <summary>; use <code>...</code> instead.`)

            const urls = [...block.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1])
            for (const url of urls) {
                if (/\s/.test(url))
                    addError(startLine, `Entry "${title}" contains unescaped whitespace in URL: ${url}`)
            }

            const imgs = [...block.matchAll(/<img\b[^>]*>/g)].map(m => m[0])
            for (const img of imgs) {
                if (!/\bwidth=/.test(img))
                    addError(startLine, `Entry "${title}" screenshot <img> is missing a width attribute.`)
            }

            const entry = { line: startLine, category: currentCategory, title, block }
            const categoryBucket = entriesByCategory.get(currentCategory.toLowerCase())
            const duplicateInCategory = categoryBucket.entries.find(
                existing => existing.title.toLowerCase() === title.toLowerCase()
            )
            if (duplicateInCategory)
                addError(startLine, `Duplicate entry "${title}" in "${currentCategory}" (first seen at line ${duplicateInCategory.line}).`)
            categoryBucket.entries.push(entry)
            const titleKey = title.toLowerCase()
            if (!entriesByTitle.has(titleKey)) entriesByTitle.set(titleKey, [])
            entriesByTitle.get(titleKey).push(entry)
        }
    }

    // 4. Verify alphabetical ordering of categories and entries
    for (let i = 1; i < categories.length; i++) {
        const prev = categories[i - 1]
        const curr = categories[i]
        if (prev.name.toLowerCase() > curr.name.toLowerCase())
            addError(curr.line, `Category "${curr.name}" is out of alphabetical order (after "${prev.name}").`)
    }

    for (const { name: category, entries } of entriesByCategory.values()) {
        for (let i = 1; i < entries.length; i++) {
            const prev = entries[i - 1]
            const curr = entries[i]
            if (prev.title.toLowerCase() > curr.title.toLowerCase())
                addError(curr.line, `Entry "${curr.title}" in "${category}" is out of alphabetical order (after "${prev.title}").`)
        }
    }

    // 5. Verify cross-listed entries do not drift out of sync
    for (const occurrences of entriesByTitle.values()) {
        if (occurrences.length < 2) continue
        const first = occurrences[0]
        for (let i = 1; i < occurrences.length; i++) {
            const other = occurrences[i]
            if (other.block !== first.block)
                addError(other.line, `Cross-listed entry "${other.title}" in "${other.category}" differs from "${first.category}" (line ${first.line}).`)
        }
    }

    return { errors, categories, entriesByTitle }
}

const isMain = Boolean(process.argv[1]) && fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))

if (isMain) {
    const readmePath = new URL('../README.md', import.meta.url)
    const readme = fs.readFileSync(readmePath, 'utf8')
    const { errors, categories, entriesByTitle } = validateReadme(readme)

    if (errors.length > 0) {
        for (const err of errors)
            console.error(err)
        process.exit(1)
    }

    console.log(`README check passed (${categories.length} categories, ${entriesByTitle.size} unique scripts).`)
}

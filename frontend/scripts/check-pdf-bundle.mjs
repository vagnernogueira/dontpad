import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Check the shipped code. html2pdf.js can embed a second jsPDF inside its distribution.
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const expected = lock.packages['node_modules/jspdf'].version
const versions = new Set()
for (const file of readdirSync('dist/assets')) {
    if (!file.endsWith('.js')) continue
    const code = readFileSync(join('dist/assets', file), 'utf8')
    for (const match of code.matchAll(/\.API=\{events:\[\]\},[\w$]+\.version=["']([^"']+)["']/g)) {
        versions.add(match[1])
    }
}

if (versions.size !== 1 || !versions.has(expected)) {
    throw new Error(`Expected jsPDF ${expected} in generated assets, found ${[...versions].join(', ') || 'no version'}`)
}
console.log(`Verified jsPDF ${expected} in generated assets`)

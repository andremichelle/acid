// Bumps every @opendaw dependency to its latest npm release, reinstalls and builds. `--dry` only reports.
import {execSync} from "node:child_process"
import {readFileSync, writeFileSync} from "node:fs"

const dry = process.argv.includes("--dry")
const path = new URL("../package.json", import.meta.url)
const manifest = JSON.parse(readFileSync(path, "utf8"))
const sections = ["dependencies", "devDependencies"]
const run = (command, capture = false) =>
    execSync(command, {stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit", encoding: "utf8"})
const latestOf = name => run(`npm view ${name} version`, true).trim()
const changes = []
sections.forEach(section => Object.entries(manifest[section] ?? {})
    .filter(([name]) => name.startsWith("@opendaw/"))
    .forEach(([name, range]) => {
        const current = range.replace(/^[\^~]/, "")
        const latest = latestOf(name)
        console.log(`${name.padEnd(32)} ${current.padEnd(10)} -> ${latest}${current === latest ? "" : "  *"}`)
        if (current !== latest) {
            manifest[section][name] = `^${latest}`
            changes.push(name)
        }
    }))
if (changes.length === 0) {
    console.log("\nSDK is up to date.")
    process.exit(0)
}
if (dry) {
    console.log(`\n${changes.length} package(s) would change. Run without --dry to apply.`)
    process.exit(0)
}
writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`\nUpdated ${changes.length} package(s), installing...`)
run("npm install --no-audit --no-fund")
console.log("\nBuilding...")
run("npm run build")
console.log("\nDone. Review the diff, then commit package.json and package-lock.json and push to main to deploy.")

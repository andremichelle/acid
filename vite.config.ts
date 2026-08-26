import {existsSync, readdirSync, readFileSync} from "fs"
import {createRequire} from "module"
import {dirname, resolve} from "path"
import {defineConfig} from "vite"
import crossOriginIsolation from "vite-plugin-cross-origin-isolation"

// The engine binaries ship inside the npm package. Served under /wasm-engine/ in dev, copied into the bundle.
const wasmSourceDir = dirname(createRequire(import.meta.url).resolve("@opendaw/studio-core-wasm/wasm-processor.js"))

const isWasmEngineAsset = (name: string): boolean =>
    name.startsWith("wasm/") && name.endsWith(".wasm") && !name.includes("..")

export default defineConfig(({command}) => {
    const certsExist = existsSync(resolve(__dirname, "certs/localhost-key.pem"))
    return {
        // Relative, so the same build works on a project page (/acid/) and on a custom domain (/).
        base: "./",
        resolve: {alias: {"@": resolve(__dirname, "./src")}},
        build: {target: "esnext", sourcemap: true},
        esbuild: {target: "esnext"},
        server: {
            port: 8082,
            host: "localhost",
            https: command === "serve" && certsExist ? {
                key: readFileSync(resolve(__dirname, "certs/localhost-key.pem")),
                cert: readFileSync(resolve(__dirname, "certs/localhost.pem"))
            } : undefined,
            headers: {
                "Cross-Origin-Opener-Policy": "same-origin",
                "Cross-Origin-Embedder-Policy": "require-corp",
                "Cross-Origin-Resource-Policy": "cross-origin"
            }
        },
        plugins: [
            crossOriginIsolation(),
            {
                name: "wasm-engine-assets",
                configureServer(server) {
                    server.middlewares.use("/wasm-engine", (req, res, next) => {
                        const name = (req.url ?? "").split("?")[0].replace(/^\//, "")
                        const file = resolve(wasmSourceDir, name)
                        if (!isWasmEngineAsset(name) || !existsSync(file)) {return next()}
                        res.setHeader("Content-Type", "application/wasm")
                        res.setHeader("Cache-Control", "no-store")
                        res.end(readFileSync(file))
                    })
                },
                generateBundle() {
                    if (!existsSync(resolve(wasmSourceDir, "wasm"))) {
                        this.error("wasm-engine-assets: no engine binaries in @opendaw/studio-core-wasm")
                    }
                    const walk = (relative: string): ReadonlyArray<string> =>
                        readdirSync(resolve(wasmSourceDir, relative), {withFileTypes: true}).flatMap(entry =>
                            entry.isDirectory() ? walk(`${relative}/${entry.name}`) : [`${relative}/${entry.name}`])
                    walk("wasm").filter(isWasmEngineAsset).forEach(name => this.emitFile({
                        type: "asset",
                        fileName: `wasm-engine/${name}`,
                        source: readFileSync(resolve(wasmSourceDir, name))
                    }))
                }
            }
        ]
    }
})

import {existsSync, readFileSync} from "fs"
import {resolve} from "path"
import {defineConfig} from "vite"
import crossOriginIsolation from "vite-plugin-cross-origin-isolation"
import {openDAW} from "@opendaw/studio-sdk/vite"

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
            openDAW()
        ]
    }
})

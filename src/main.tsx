import "./style.sass"
import workersUrl from "@opendaw/studio-core/workers-main.js?worker&url"
import workletsUrl from "@opendaw/studio-core/processors.js?url"
import wasmProcessorUrl from "@opendaw/studio-core-wasm/wasm-processor.js?url"
import wasmOfflineWorkerUrl from "@opendaw/studio-core-wasm/wasm-offline-worker.js?worker&url"
import {int, MutableObservableOption, Option, Progress, UUID} from "@opendaw/lib-std"
import {Promises} from "@opendaw/lib-runtime"
import {createElement, replaceChildren} from "@opendaw/lib-jsx"
import {AnimationFrame, Files} from "@opendaw/lib-dom"
import {ProjectBundle, ProjectMeta, ProjectProfile} from "@opendaw/studio-core"
import {compose, setup, Track} from "@/boot"
import smileyUrl from "@/assets/acid-smiley.svg?url"
import {Vhs} from "@/visuals/Vhs"
import {Isolation} from "@/isolation"

const tape: HTMLCanvasElement = <canvas className="tape"/>
const hint = <div className="hint">acid</div>
const smiley: HTMLImageElement = <img className="smiley" src={smileyUrl} alt="acid smiley" draggable={false}/>
const prev: HTMLButtonElement = <button>prev</button>
const next: HTMLButtonElement = <button>next</button>
const download: HTMLButtonElement = <button>download opendaw bundle</button>
const bar = <div className="bar hidden">
    <div className="row">{prev}{next}</div>
    {download}</div>
const face = <div className="face">{smiley}
    <div className="below">{hint}{bar}</div>
</div>
const stage = <div className="stage">{face}</div>

replaceChildren(document.body, tape, stage)

// The tape draws the face itself, so the DOM one only keeps the layout. Without WebGL it stays visible.
const vhs = Vhs.create(tape, smiley, face)
vhs.ifSome(() => smiley.classList.add("ghost"))

// The slot under the face shows either a message or the buttons, never both, so both land at the same offset.
const progress = (message: string): void => {
    hint.textContent = message
    hint.classList.remove("hidden")
    bar.classList.add("hidden")
}
const idle = (): void => {
    hint.textContent = ""
    hint.classList.add("hidden")
    bar.classList.remove("hidden")
}
const newSeed = (): int => Math.floor(Math.random() * 0x7FFFFFFF)

// Every seed ever played, in order. "prev" walks back, "next" walks forward and only draws a new seed at the end.
const seeds: int[] = [newSeed()]
let cursor: int = 0
const busy = (value: boolean): void => {
    prev.disabled = value || cursor === 0
    next.disabled = value
    download.disabled = value
    stage.classList.toggle("busy", value)
}

const run = async (): Promise<void> => {
    AnimationFrame.start(window)
    const env = await setup({workersUrl, workletsUrl, wasmProcessorUrl, wasmOfflineWorkerUrl}, progress)
    const current = new MutableObservableOption<Track>()
    const replace = (track: Track): void => {
        current.clear(previous => previous.project.terminate())
        current.wrap(track)
        vhs.ifSome(vhs => track.project.own(vhs.listen(track.project,
            track.drums.audioUnitBox.address, track.bass.audioUnitBox.address)))
        if (import.meta.env.DEV) {Object.assign(window, {acid: {...env, ...track}})}
    }
    replace(await compose(env, seeds[cursor], progress))
    busy(false)
    const jump = async (index: int): Promise<void> => {
        if (index < 0) {return}
        if (index === seeds.length) {seeds.push(newSeed())}
        busy(true)
        const {status, value: track, error} = await Promises.tryCatch(compose(env, seeds[index], progress))
        if (status === "rejected") {
            busy(false)
            console.error(error)
            progress(String(error))
            return
        }
        cursor = index
        busy(false)
        replace(track)
        track.arranger.start()
        idle()
    }
    prev.onclick = () => jump(cursor - 1)
    next.onclick = () => jump(cursor + 1)
    download.onclick = async () => {
        const {project, spec} = current.unwrap()
        busy(true)
        progress("encoding bundle")
        const profile = new ProjectProfile(UUID.generate(), project, ProjectMeta.init(`Acid ${spec.seed}`), Option.None)
        const {status, value: bundle, error} = await Promises.tryCatch(ProjectBundle.encode(profile, Progress.Empty))
        busy(false)
        idle()
        if (status === "rejected") {
            console.warn(error)
            return
        }
        await Files.save(bundle, {suggestedName: `acid-${spec.seed}.odb`})
    }
    // A browser will not start audio without a gesture. Whichever gesture comes first disarms the other.
    const start = async () => {
        window.removeEventListener("pointerdown", start)
        if (env.audioContext.state === "suspended") {await env.audioContext.resume()}
        current.unwrap().arranger.start()
        idle()
    }
    progress("click to play")
    window.addEventListener("pointerdown", start)
}

Isolation.recover().then(isolated => {
    if (!isolated) {
        progress("crossOriginIsolated must be enabled")
        return
    }
    run().catch(reason => {
        console.error(reason)
        progress(String(reason))
    })
})

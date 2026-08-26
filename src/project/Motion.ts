import {int} from "@opendaw/lib-std"
import {PrimitiveValues} from "@opendaw/lib-box"
import {CubedDeviceBox, ModulationBox, RandomModulatorBox} from "@opendaw/studio-boxes"
import {
    AutomatableParameterFieldAdapter,
    CubedDeviceBoxAdapter,
    Modulators,
    RandomModulatorBoxAdapter
} from "@opendaw/studio-adapters"
import {Project} from "@opendaw/studio-core"
import {Rng} from "@/generate/Rng"

type Parameter = AutomatableParameterFieldAdapter<PrimitiveValues>

export type MotionOptions = {
    seed: int
    enabled: boolean
}

type LaneSpec = {
    name: string
    parameter: (adapter: CubedDeviceBoxAdapter) => Parameter
}

type Lane = {spec: LaneSpec, box: RandomModulatorBox, modulation: ModulationBox}

// Every knob is owned by its modulator: the device stores 0 and a unipolar random walk at full depth is the
// whole dial, 0 to 100 %, fully smoothed so it never steps.
const Specs: ReadonlyArray<LaneSpec> = [
    {name: "cutoff", parameter: adapter => adapter.namedParameter.cutoff},
    {name: "resonance", parameter: adapter => adapter.namedParameter.resonance},
    {name: "env-mod", parameter: adapter => adapter.namedParameter.envMod},
    {name: "decay", parameter: adapter => adapter.namedParameter.decay},
    {name: "accent", parameter: adapter => adapter.namedParameter.accent}
]

export class Motion {
    // Free-running, off the grid, one seeded rate per knob so they never line up.
    static readonly SlowestHz = 0.2
    static readonly FastestHz = 0.5

    static create(project: Project, device: CubedDeviceBox, options: MotionOptions): Motion {
        const adapter = project.boxAdapters.adapterFor(device, CubedDeviceBoxAdapter)
        const lanes = project.editing.modify(() => Specs.map((spec, index): Lane => {
            const box = Modulators.createRandom(project, spec.name)
            box.index.setValue(index)
            const modulation = Modulators.assign(project, box, spec.parameter(adapter).modulationTarget, 1.0)
            return {spec, box, modulation}
        })).unwrap("motion")
        const motion = new Motion(project, lanes)
        // Written BEFORE the worklet starts so the settings travel in the engine's initial graph dump.
        motion.write(options)
        return motion
    }

    readonly #project: Project
    readonly #lanes: ReadonlyArray<Lane>

    constructor(project: Project, lanes: ReadonlyArray<Lane>) {
        this.#project = project
        this.#lanes = lanes
    }

    write({seed, enabled}: MotionOptions): void {
        this.#project.editing.modify(() => this.#lanes.forEach(({box, modulation}, index) => {
            const rng = new Rng(seed + index * 5171)
            box.enabled.setValue(enabled)
            box.rateSync.setValue(0)
            box.rateAbsolute.setValue(Motion.SlowestHz + rng.next() * (Motion.FastestHz - Motion.SlowestHz))
            box.phase.setValue(0.0)
            box.bipolar.setValue(false)
            box.amount.setValue(1.0)
            box.smooth.setValue(1.0)
            box.loop.setValue(0)
            box.levels.setValue(0)
            box.seed.setValue(rng.nextInt(0, RandomModulatorBoxAdapter.MaxSeed))
            modulation.depth.setValue(1.0)
        }))
    }
}

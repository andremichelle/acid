import {int, panic} from "@opendaw/lib-std"
import {ArrayField, DeviceFields, Float32Field, InstrumentDeviceSchemaBox, Int32Field} from "@opendaw/lib-box"
import {AudioUnitBox} from "@opendaw/studio-boxes"
import {InstrumentFactories, PluginBoxes} from "@opendaw/studio-adapters"
import {Project} from "@opendaw/studio-core"
import {AcidTrackSpec} from "@/generate/AcidTrack"
import {CubedStep} from "@/generate/CubedStep"
import {BassGenerator, BassOptions} from "@/generate/BassGenerator"
import {Motion} from "./Motion"

export class BassLine {
    static readonly UnitVolume = -6.0
    static readonly DeviceVolume = -12.0
    // The one knob the device holds a value for: its modulator is bipolar and swings +/- this much (Motion).
    static readonly Resonance = 0.75

    static create(project: Project, spec: AcidTrackSpec): BassLine {
        const {api, editing} = project
        const {instrumentBox, audioUnitBox} = editing.modify(() => {
            const {instrumentBox, audioUnitBox} = api.createInstrument(InstrumentFactories.Cubed, {name: "Line"})
            audioUnitBox.volume.setValue(BassLine.UnitVolume)
            // The knobs sit at zero, Motion's modulators own the whole dial. Resonance is the exception: it
            // rests high and its bipolar modulator swings around that.
            const knob = (name: string, value: number) => DeviceFields.typed(instrumentBox, name, Float32Field).setValue(value)
            knob("cutoff", 0.0)
            knob("resonance", BassLine.Resonance)
            knob("envMod", 0.0)
            knob("decay", 0.0)
            knob("accent", 0.0)
            knob("volume", BassLine.DeviceVolume)
            return {instrumentBox, audioUnitBox}
        }).unwrap("bass-line")
        Motion.create(project, instrumentBox, spec.motion)
        const line = new BassLine(project, audioUnitBox, instrumentBox)
        // Written BEFORE the worklet starts so the bank travels in the engine's initial graph dump.
        line.write(spec.bass)
        return line
    }

    readonly #project: Project
    readonly #audioUnitBox: AudioUnitBox
    readonly #box: InstrumentDeviceSchemaBox

    #bank: int = 1

    constructor(project: Project, audioUnitBox: AudioUnitBox, box: InstrumentDeviceSchemaBox) {
        this.#project = project
        this.#audioUnitBox = audioUnitBox
        this.#box = box
    }

    get audioUnitBox(): AudioUnitBox {return this.#audioUnitBox}
    get box(): InstrumentDeviceSchemaBox {return this.#box}

    // The next variation in the bank, wrapping. The arranger calls this after a break.
    advance(): void {
        const patternIndex = DeviceFields.typed(this.#box, "patternIndex", Int32Field)
        this.#project.editing.modify(() => patternIndex.setValue((patternIndex.getValue() + 1) % this.#bank))
    }

    write(options: BassOptions): ReadonlyArray<ReadonlyArray<CubedStep>> {
        const bank = BassGenerator.generate(options)
        this.#bank = bank.length
        this.#project.editing.modify(() => {
            bank.forEach((steps, index) => {
                const length = PluginBoxes.fieldAt(this.#box, `patterns.${index}.length`)
                const stepFields = PluginBoxes.fieldAt(this.#box, `patterns.${index}.steps`)
                if (!(length instanceof Int32Field) || !(stepFields instanceof ArrayField)) {
                    return panic("Cubed's pattern fields changed")
                }
                length.setValue(steps.length)
                stepFields.fields().forEach((field, step) => field instanceof Int32Field && field.setValue(
                    step < steps.length ? CubedStep.pack(steps[step]) : CubedStep.pack({
                        note: CubedStep.DefaultNote, active: false, slide: false, accent: false
                    })))
            })
        })
        return bank
    }
}

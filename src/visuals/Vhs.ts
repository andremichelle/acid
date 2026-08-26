import {clamp, Nullable, Option, Terminable, Terminator, unitValue} from "@opendaw/lib-std"
import {Address} from "@opendaw/lib-box"
import {AnimationFrame} from "@opendaw/lib-dom"
import {EngineAddresses} from "@opendaw/studio-adapters"
import {Project} from "@opendaw/studio-core"

const Vertex = `#version 300 es
void main() {
    vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`

// Texture rows are flipped on upload, so uv.y == 0 is the bottom of the screen, where the head switches.
const Fragment = `#version 300 es
precision highp float;
uniform sampler2D uTape;
uniform vec2 uResolution;
uniform float uTime;
uniform float uSeed;
uniform float uDrums;
uniform float uKick;
uniform float uBass;
uniform float uMaster;
out vec4 outColor;

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float wander(float x) {
    float i = floor(x);
    return mix(hash(vec2(i, uSeed)), hash(vec2(i + 1.0, uSeed)), smoothstep(0.0, 1.0, fract(x)));
}

vec3 tap(vec2 uv) {
    return texture(uTape, clamp(uv, 0.0, 1.0)).rgb;
}

vec3 hue(vec3 color, float angle) {
    const vec3 k = vec3(0.57735);
    float c = cos(angle), s = sin(angle);
    return color * c + cross(k, color) * s + k * dot(k, color) * (1.0 - c);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float t = uTime;
    float line = floor(uv.y * uResolution.y);
    // The whole picture rides up and down: a slow breathing plus a jolt on every kick.
    uv.y += (wander(t * 1.5) - 0.5) * 0.001 + (wander(t * 50.0) - 0.5) * 0.005 * uKick;
    // Slow horizontal error that neighbouring lines share, so it bends the picture instead of shredding it.
    float wobble = sin(uv.y * 30.0 + t * 3.0) * 0.0002
        + (wander(uv.y * 18.0 + t * 4.0) - 0.5) * 0.0007 * (0.4 + uMaster)
        + (wander(uv.y * 90.0 + t * 12.0 + 31.0) - 0.5) * 0.0002;
    // A tracking band roams the screen and tears the lines it crosses, worst when the drums hit.
    float bandY = 1.0 - fract(t * 0.3 + uSeed);
    float band = smoothstep(0.05, 0.0, abs(uv.y - bandY));
    float tearing = step(0.3, wander(t * 9.0 + 7.0));
    wobble += band * tearing * (0.0025 + 0.012 * uDrums) * (wander(uv.y * 120.0 + t * 12.0 + 57.0) - 0.35);
    // Head switching at the bottom edge: the last lines are torn sideways and full of noise.
    float head = smoothstep(0.035, 0.0, uv.y);
    wobble += head * 0.01 * (hash(vec2(line, floor(t * 90.0))) - 0.5);
    uv.x += wobble;
    // Chroma comes apart: three planes, three offsets, red and blue smeared sideways like tape chroma.
    float split = 0.001 + 0.003 * uBass + 0.002 * uKick;
    vec2 dr = vec2(split, 0.0008);
    vec2 dg = vec2(-split * 0.3, -0.0006);
    vec2 db = vec2(-split * 1.2, 0.0003);
    vec2 smear = vec2(0.002, 0.0);
    float r = (tap(uv + dr).r + tap(uv + dr + smear).r + tap(uv + dr - smear).r) / 3.0;
    float g = tap(uv + dg).g;
    float b = (tap(uv + db).b + tap(uv + db + smear * 1.3).b + tap(uv + db - smear * 1.3).b) / 3.0;
    vec3 color = vec3(r, g, b);
    // Washed tape colour, the 303 pushes the hue around and saturates it back.
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(vec3(luma), color, 0.75 + 0.3 * uBass);
    color = hue(color, (wander(t * 0.3) - 0.5) * 0.25 + uBass * 0.35);
    color = color * vec3(1.03, 0.97, 1.06) + vec3(0.025, 0.012, 0.035);
    // Scanlines, grain, dropouts.
    color *= 0.95 + 0.05 * step(0.5, fract(gl_FragCoord.y * 0.5));
    float grain = hash(gl_FragCoord.xy + fract(t) * 1000.0) - 0.5;
    color += grain * (0.06 + 0.16 * uMaster + 0.2 * head + 0.1 * band * tearing);
    float dropout = step(0.9985 - 0.006 * uDrums, hash(vec2(line * 0.37 + 1.0, floor(t * 20.0))));
    color += dropout * hash(vec2(line, floor(t * 20.0))) * 0.2;
    color = mix(color, vec3(hash(vec2(gl_FragCoord.x * 0.1 + t * 300.0, line))), head * 0.6);
    // Vignette and a light pump on the kick.
    vec2 centered = uv - 0.5;
    color *= 1.0 - dot(centered, centered) * 0.7;
    color *= 1.0 + 0.12 * uKick;
    outColor = vec4(color, 1.0);
}`

type Levels = {drums: unitValue, kick: unitValue, bass: unitValue, master: unitValue}

// The picture is a 2D canvas the size of the screen with the face drawn where the DOM lays it out. The GL pass
// treats the whole screen as tape, so nothing is cropped when the effects push pixels around.
export class Vhs implements Terminable {
    static readonly MaxPixelRatio = 2.0
    static readonly Background = "#151819"

    static create(canvas: HTMLCanvasElement, source: HTMLImageElement, anchor: HTMLElement): Option<Vhs> {
        const gl = canvas.getContext("webgl2", {antialias: false, alpha: false, premultipliedAlpha: false})
        return gl === null ? Option.None : Option.wrap(new Vhs(canvas, gl, source, anchor))
    }

    readonly #terminator = new Terminator()
    readonly #canvas: HTMLCanvasElement
    readonly #gl: WebGL2RenderingContext
    readonly #source: HTMLImageElement
    readonly #anchor: HTMLElement
    readonly #tape: HTMLCanvasElement
    readonly #texture: WebGLTexture
    readonly #uniforms: Record<keyof Levels | "time" | "seed" | "resolution", Nullable<WebGLUniformLocation>>
    readonly #seed: number
    readonly #peaks = {drums: 0.0, bass: 0.0, master: 0.0}
    readonly #levels: Levels = {drums: 0.0, kick: 0.0, bass: 0.0, master: 0.0}
    readonly #last = {drums: 0.0}

    private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, source: HTMLImageElement,
                        anchor: HTMLElement) {
        this.#canvas = canvas
        this.#gl = gl
        this.#source = source
        this.#anchor = anchor
        this.#tape = document.createElement("canvas")
        this.#seed = Math.random() * 100.0
        const program = this.#link()
        gl.useProgram(program)
        this.#texture = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, this.#texture)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
        this.#uniforms = {
            drums: gl.getUniformLocation(program, "uDrums"),
            kick: gl.getUniformLocation(program, "uKick"),
            bass: gl.getUniformLocation(program, "uBass"),
            master: gl.getUniformLocation(program, "uMaster"),
            time: gl.getUniformLocation(program, "uTime"),
            seed: gl.getUniformLocation(program, "uSeed"),
            resolution: gl.getUniformLocation(program, "uResolution")
        }
        gl.uniform1i(gl.getUniformLocation(program, "uTape"), 0)
        const observer = new ResizeObserver(() => this.#layout())
        observer.observe(document.body)
        observer.observe(anchor)
        this.#terminator.own({terminate: () => observer.disconnect()})
        this.#terminator.own(AnimationFrame.add(() => this.#frame()))
        if (source.complete) {this.#layout()} else {source.addEventListener("load", () => this.#layout(), {once: true})}
    }

    // Peaks from the engine's live stream: the two units by their audio-unit address, the master by its own.
    listen(project: Project, drums: Address, bass: Address): Terminable {
        const {liveStreamReceiver} = project
        return Terminable.many(
            liveStreamReceiver.subscribeFloats(drums, values => this.#peaks.drums = Math.max(values[0], values[1])),
            liveStreamReceiver.subscribeFloats(bass, values => this.#peaks.bass = Math.max(values[0], values[1])),
            liveStreamReceiver.subscribeFloats(EngineAddresses.PEAKS,
                values => this.#peaks.master = Math.max(values[2], values[3])),
            {terminate: () => Object.assign(this.#peaks, {drums: 0.0, bass: 0.0, master: 0.0})}
        )
    }

    terminate(): void {this.#terminator.terminate()}

    #frame(): void {
        this.#follow()
        const gl = this.#gl
        const {drums, kick, bass, master} = this.#levels
        gl.uniform1f(this.#uniforms.time, performance.now() / 1000.0)
        gl.uniform1f(this.#uniforms.drums, drums)
        gl.uniform1f(this.#uniforms.kick, kick)
        gl.uniform1f(this.#uniforms.bass, bass)
        gl.uniform1f(this.#uniforms.master, master)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    // Envelope followers. The units sit well below 0 dBFS, so the peaks are lifted into 0..1 with a soft knee.
    #follow(): void {
        const lift = (peak: number, gain: number): unitValue => clamp(Math.sqrt(peak * gain), 0.0, 1.0)
        const drums = lift(this.#peaks.drums, 3.0)
        const bass = lift(this.#peaks.bass, 4.0)
        const master = lift(this.#peaks.master, 4.0)
        const onset = clamp((this.#peaks.drums - this.#last.drums) * 12.0, 0.0, 1.0)
        this.#last.drums = this.#peaks.drums
        const levels = this.#levels
        levels.drums += (drums - levels.drums) * (drums > levels.drums ? 0.7 : 0.15)
        levels.bass += (bass - levels.bass) * (bass > levels.bass ? 0.12 : 0.03)
        levels.master += (master - levels.master) * 0.2
        levels.kick = Math.max(onset, levels.kick * 0.8)
    }

    // The face lands exactly where the DOM element sits, so the buttons below still line up with it.
    #layout(): void {
        const ratio = Math.min(window.devicePixelRatio, Vhs.MaxPixelRatio)
        const width = Math.max(1, Math.round(window.innerWidth * ratio))
        const height = Math.max(1, Math.round(window.innerHeight * ratio))
        this.#canvas.width = width
        this.#canvas.height = height
        this.#tape.width = width
        this.#tape.height = height
        const context = this.#tape.getContext("2d")
        if (context === null) {return}
        context.fillStyle = Vhs.Background
        context.fillRect(0, 0, width, height)
        const rect = this.#anchor.getBoundingClientRect()
        if (this.#source.complete && this.#source.naturalWidth > 0) {
            context.drawImage(this.#source, rect.left * ratio, rect.top * ratio, rect.width * ratio, rect.height * ratio)
        }
        const gl = this.#gl
        gl.viewport(0, 0, width, height)
        gl.bindTexture(gl.TEXTURE_2D, this.#texture)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.#tape)
        gl.uniform2f(this.#uniforms.resolution, width, height)
        gl.uniform1f(this.#uniforms.seed, this.#seed)
    }

    #link(): WebGLProgram {
        const gl = this.#gl
        const compile = (type: GLenum, code: string): WebGLShader => {
            const shader = gl.createShader(type)
            if (shader === null) {throw new Error("Could not create shader")}
            gl.shaderSource(shader, code)
            gl.compileShader(shader)
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error(gl.getShaderInfoLog(shader) ?? "Shader did not compile")
            }
            return shader
        }
        const program = gl.createProgram()
        gl.attachShader(program, compile(gl.VERTEX_SHADER, Vertex))
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, Fragment))
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) ?? "Program did not link")
        }
        return program
    }
}

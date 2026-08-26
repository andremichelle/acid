import {Promises} from "@opendaw/lib-runtime"

// Static hosts send no COOP/COEP headers. The service worker adds them, but only takes effect on the next
// load, so the very first visit registers it and reloads once. The flag stops a loop if it still fails.
export namespace Isolation {
    const Flag = "coi-reloaded"

    export const recover = async (): Promise<boolean> => {
        if (crossOriginIsolated) {return true}
        if (!("serviceWorker" in navigator) || sessionStorage.getItem(Flag) === "1") {return false}
        const {status} = await Promises.tryCatch(navigator.serviceWorker.register("./coi-sw.js", {scope: "./"}))
        if (status === "rejected") {return false}
        sessionStorage.setItem(Flag, "1")
        location.reload()
        return false
    }
}

import { DexcomApi } from "./dexcom/DexcomApi";
import { DexcomApiResponse } from "./dexcom/DexcomApiResponse";

const READING_MS = 300000;
const PUBLICATION_DELAY_MS = 15000;
const LATE_RECHECK_MS = 20000;
const TIMEOUT_MS = 70000;

// Align to the sample time, never to the time we happened to receive it.
function nextDelay(sampleTime: number, now: number): number {
    const due = sampleTime + READING_MS + PUBLICATION_DELAY_MS;
    if (due <= now) return LATE_RECHECK_MS;
    return Math.max(5000, due - now);
}

export function startPolling(
    api: DexcomApi,
    updateSecs: number,
    adaptive: boolean,
    publish: (response: DexcomApiResponse) => void
): () => void {
    const interval = isFinite(updateSecs) && updateSecs > 0 ? updateSecs * 1000 : READING_MS;
    const align = adaptive && interval === READING_MS;
    let stopped = false;
    let failures = 0;
    let next = setTimeout(poll, 500);
    let deadline: ReturnType<typeof setTimeout>;

    function poll() {
        let settled = false;
        const fail = (message: string) => finish({ error: { statusCode: -1, message }, readings: [] });
        // A late callback must never publish over a newer reading or start another loop.
        function finish(response: DexcomApiResponse) {
            if (settled || stopped) return;
            settled = true;
            clearTimeout(deadline);
            clearTimeout(next);
            const reading = response.readings[0];
            const timestamp = reading && reading.date ? reading.date.getTime() : NaN;
            const now = Date.now();
            let delay = interval;
            if (response.error || !isFinite(timestamp) || timestamp > now + 60000) {
                const limited = response.error && response.error.statusCode === 429;
                if (align || limited) {
                    delay = limited ? READING_MS : Math.min(READING_MS, 30000 * Math.pow(2, failures));
                }
                failures = Math.min(failures + 1, 4);
                if (!response.error) {
                    response = { error: { statusCode: -1, message: "No valid reading available" }, readings: [] };
                }
            } else {
                failures = 0;
                if (align) delay = nextDelay(timestamp, now);
            }
            next = setTimeout(poll, delay);
            publish(response);
        }

        function attempt(number: number) {
            if (settled || stopped) return;
            try {
                api.fetchDataCached(response => {
                    if (settled || stopped) return;
                    // Preserve silent transient retries, but never retry a rate limit immediately.
                    if (response.error && response.error.statusCode !== 429 && number < 3) {
                        next = setTimeout(() => attempt(number + 1), number * 1000);
                    } else {
                        finish(response);
                    }
                }, 1);
            } catch {
                fail("Unable to request readings");
            }
        }

        deadline = setTimeout(() => fail("API request timed out"), TIMEOUT_MS);
        attempt(1);
    }

    return () => {
        stopped = true;
        clearTimeout(next);
        clearTimeout(deadline);
    };
}

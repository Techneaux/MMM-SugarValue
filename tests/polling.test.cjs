const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const bundle = fs.readFileSync(require.resolve("../node_helper.js"), "utf8");

// Exercise the deployed bundle with a deterministic clock and no network.
function setup(options = {}) {
    let now = Date.UTC(2026, 0, 1);
    const timers = new Map();
    const events = [];
    const requests = [];
    const context = {
        module: { exports: {} }, exports: {},
        require(name) {
            if (name === "node_helper") return { create: helper => helper };
            if (["qs", "request", "https"].includes(name)) return {};
            throw Error(name);
        },
        Date: { now: () => now },
        setTimeout(fn, delay) {
            timers.set(fn, now + delay);
            return fn;
        },
        clearTimeout(fn) { timers.delete(fn); }
    };
    vm.runInNewContext(bundle, context);
    const helper = context.module.exports;
    helper.sendSocketNotification = (type, payload) => events.push({ type, ...payload });
    function configure() {
        helper.socketNotificationReceived("CONFIG", { config: { updateSecs: 300, ...options } });
        helper.api.fetchDataCached = (send, count) => requests.push({ send, count, at: now });
    }
    configure();
    function advance(ms) {
        const end = now + ms;
        for (;;) {
            const [first] = [...timers].sort((a, b) => a[1] - b[1]);
            if (!first || first[1] > end) break;
            timers.delete(first[0]);
            now = first[1];
            first[0]();
        }
        now = end;
    }
    advance(500);
    return { advance, configure, events, requests, helper, timers };
}
const reading = ms => ({ readings: [{ date: new Date(ms), sugarMg: 100, trend: 4 }] });
const failure = code => ({ readings: [], error: { statusCode: code, message: "test" } });

test("align to the sample, retry a delayed publication and realign without drift", () => {
    const { requests, events, advance } = setup();
    const sample = requests[0].at - 272000;
    requests[0].send(reading(sample));
    assert.equal(events.length, 1);
    advance(42999);
    assert.equal(requests.length, 1);
    advance(1);
    requests[1].send(reading(sample));
    advance(19999);
    assert.equal(requests.length, 2);
    advance(1);
    const fresh = reading(sample + 300000);
    requests[2].send(fresh);
    assert.equal(events.at(-1).apiResponse, fresh);
    advance(280000);
    assert.equal(requests[3].at, sample + 615000);
    for (let i = 3; i < 15; i++) {
        requests[i].send(reading(sample + (i - 1) * 300000));
        advance(300000);
        assert.equal(requests[i + 1].at, sample + i * 300000 + 15000);
    }
});

test("overdue data keeps its timestamp and a history request cannot shift the poll", () => {
    const { requests, events, helper, advance } = setup();
    const old = reading(requests[0].at - 1800000);
    requests[0].send(old);
    assert.equal(events[0].apiResponse, old);
    helper.socketNotificationReceived("REQUEST_HISTORY", { historyRequest: { minutes: 180, requestId: 1 } });
    assert.equal(requests[1].count, 37);
    requests[1].send(reading(requests[1].at));
    assert.equal(events[1].type, "HISTORY_DATA");
    advance(20000);
    assert.equal(requests[2].count, 1);
});

test("transient errors retry silently, then back off and recover on valid data", () => {
    const { requests, events, advance } = setup();
    for (const delay of [30000, 60000, 120000, 240000, 300000, 300000]) {
        const before = events.length;
        requests.at(-1).send(failure(503));
        advance(1000);
        requests.at(-1).send(failure(503));
        advance(2000);
        assert.equal(events.length, before);
        requests.at(-1).send(failure(503));
        assert.equal(events.at(-1).apiResponse.error.statusCode, 503);
        const count = requests.length;
        advance(delay - 1);
        assert.equal(requests.length, count);
        advance(1);
        assert.equal(requests.length, count + 1);
    }
    requests.at(-1).send(reading(requests.at(-1).at - 15000));
    advance(300000);
    requests.at(-1).send({ readings: [] });
    const count = requests.length;
    advance(30000);
    assert.equal(requests.length, count + 1);
});

test("rate limits skip rapid retries", () => {
    const { requests, advance } = setup();
    requests[0].send(failure(429));
    advance(299999);
    assert.equal(requests.length, 1);
    advance(1);
    assert.equal(requests.length, 2);
});

test("timeout, reconfiguration and stop invalidate pending callbacks and timers", () => {
    const { requests, events, configure, helper, advance, timers } = setup();
    advance(70000);
    assert.ok(events[0].apiResponse.error);
    advance(30000);
    requests[0].send(reading(requests[0].at));
    configure();
    configure();
    requests[1].send(failure(500));
    advance(500);
    assert.equal(requests.length, 3);
    requests[2].send(failure(503));
    helper.stop();
    advance(600000);
    assert.equal(requests.length, 3);
    assert.equal(events.length, 1);
    assert.equal(timers.size, 0);
});

test("missing, invalid and future timestamps cannot schedule an unbounded wait", () => {
    for (const response of [{ readings: [] }, reading(NaN), reading(Date.UTC(2035, 0, 1))]) {
        const { requests, events, advance } = setup();
        requests[0].send(response);
        assert.ok(events[0].apiResponse.error);
        advance(30000);
        assert.equal(requests.length, 2);
    }
});

test("an explicit opt-out or custom interval keeps fixed polling", () => {
    for (const options of [{ adaptivePolling: false }, { updateSecs: 120 }]) {
        const { requests, advance } = setup(options);
        requests[0].send(reading(requests[0].at - 123000));
        advance((options.updateSecs || 300) * 1000 - 1);
        assert.equal(requests.length, 1);
        advance(1);
        assert.equal(requests.length, 2);
    }
});

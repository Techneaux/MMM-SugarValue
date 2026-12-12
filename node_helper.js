(function (global, factory) {
    typeof exports === 'object' && typeof module !== 'undefined' ? factory(require('request'), require('qs'), require('https')) :
    typeof define === 'function' && define.amd ? define(['request', 'qs', 'https'], factory) :
    (global = typeof globalThis !== 'undefined' ? globalThis : global || self, factory(global.request, global.qs, global.https));
})(this, (function (request, qs, https) { 'use strict';

    function _interopNamespaceDefault(e) {
        var n = Object.create(null);
        if (e) {
            Object.keys(e).forEach(function (k) {
                if (k !== 'default') {
                    var d = Object.getOwnPropertyDescriptor(e, k);
                    Object.defineProperty(n, k, d.get ? d : {
                        enumerable: true,
                        get: function () { return e[k]; }
                    });
                }
            });
        }
        n.default = e;
        return Object.freeze(n);
    }

    var qs__namespace = /*#__PURE__*/_interopNamespaceDefault(qs);

    var DexcomTrend;
    (function (DexcomTrend) {
        DexcomTrend[DexcomTrend["NONE"] = 0] = "NONE";
        DexcomTrend[DexcomTrend["DOUBLE_UP"] = 1] = "DOUBLE_UP";
        DexcomTrend[DexcomTrend["SINGLE_UP"] = 2] = "SINGLE_UP";
        DexcomTrend[DexcomTrend["FORTYFIVE_UP"] = 3] = "FORTYFIVE_UP";
        DexcomTrend[DexcomTrend["FLAT"] = 4] = "FLAT";
        DexcomTrend[DexcomTrend["FORTYFIVE_DOWN"] = 5] = "FORTYFIVE_DOWN";
        DexcomTrend[DexcomTrend["SINGLE_DOWN"] = 6] = "SINGLE_DOWN";
        DexcomTrend[DexcomTrend["DOUBLE_DOWN"] = 7] = "DOUBLE_DOWN";
        DexcomTrend[DexcomTrend["NOT_COMPUTABLE"] = 8] = "NOT_COMPUTABLE";
        DexcomTrend[DexcomTrend["RATE_OUT_OF_RANGE"] = 9] = "RATE_OUT_OF_RANGE";
    })(DexcomTrend || (DexcomTrend = {}));

    var TREND_ENUM_MAP = {
        "0": DexcomTrend.NONE,
        "1": DexcomTrend.DOUBLE_UP,
        "2": DexcomTrend.SINGLE_UP,
        "3": DexcomTrend.FORTYFIVE_UP,
        "4": DexcomTrend.FLAT,
        "5": DexcomTrend.FORTYFIVE_DOWN,
        "6": DexcomTrend.SINGLE_DOWN,
        "7": DexcomTrend.DOUBLE_DOWN,
        "8": DexcomTrend.NOT_COMPUTABLE,
        "9": DexcomTrend.RATE_OUT_OF_RANGE,
        'NONE': DexcomTrend.NONE,
        'DOUBLEUP': DexcomTrend.DOUBLE_UP,
        'SINGLEUP': DexcomTrend.SINGLE_UP,
        'FORTYFIVEUP': DexcomTrend.FORTYFIVE_UP,
        'FLAT': DexcomTrend.FLAT,
        'FORTYFIVEDOWN': DexcomTrend.FORTYFIVE_DOWN,
        'SINGLEDOWN': DexcomTrend.SINGLE_DOWN,
        'DOUBLEDOWN': DexcomTrend.DOUBLE_DOWN,
        'NOT COMPUTABLE': DexcomTrend.NOT_COMPUTABLE,
        'RATE OUT OF RANGE': DexcomTrend.RATE_OUT_OF_RANGE
    };
    var DexcomReadingImpl = /** @class */ (function () {
        function DexcomReadingImpl(raw) {
            var dateMatch = raw.WT.match(/\((.*)\)/);
            this.date = dateMatch === null || dateMatch.length == 0 ? undefined : new Date(parseInt(dateMatch[1]));
            this.sugarMg = raw.Value;
            this.sugarMmol = Math.floor(10 * (raw.Value / 18.0)) / 10;
            this.trend = DexcomReadingImpl.convertTrend(raw.Trend);
        }
        DexcomReadingImpl.convertTrend = function (trend) {
            return trend === undefined ? DexcomTrend.NONE : TREND_ENUM_MAP[trend.toString().toUpperCase()];
        };
        return DexcomReadingImpl;
    }());

    var DexcomApiImpl = /** @class */ (function () {
        function DexcomApiImpl(server, username, password) {
            // Cached credentials to reduce API calls
            this._accountId = null; // Cached permanently until module restart
            this._sessionId = null; // Cached until it expires (non-200 response)
            this._server = server;
            this._username = username;
            this._password = password;
        }
        DexcomApiImpl.prototype.doPost = function (uri, body, callback) {
            var bodyAsString = body == undefined ? "" : JSON.stringify(body);
            return request({
                uri: "https://" + uri,
                method: "POST",
                timeout: 20000,
                agent: new https.Agent({
                    host: this._server,
                    port: 443,
                    path: '/',
                    rejectUnauthorized: false
                }),
                headers: {
                    'User-Agent': DexcomApiImpl.AGENT,
                    'Content-Type': DexcomApiImpl.CONTENT_TYPE,
                    'Content-Length': bodyAsString == undefined ? 0 : bodyAsString.length,
                    'Accept': DexcomApiImpl.ACCEPT
                },
                body: bodyAsString
            }, callback);
        };
        DexcomApiImpl.prototype.stripQuotes = function (body) {
            if (typeof body !== 'string' || body.length < 2) {
                return null;
            }
            if (body[0] !== '"' || body[body.length - 1] !== '"') {
                return null;
            }
            return body.substring(1, body.length - 1);
        };
        // Parse Dexcom error responses for better error messages
        DexcomApiImpl.prototype.parseErrorResponse = function (statusCode, error, body, step) {
            var message = step + " failed";
            var resolvedStatusCode = statusCode !== undefined ? statusCode : -1;
            // Try to parse Dexcom's JSON error response (contains Code, Message, SubCode)
            if (body && typeof body === 'string') {
                try {
                    var parsed = JSON.parse(body);
                    if (parsed.Message) {
                        message = step + ": " + parsed.Message;
                        if (parsed.Code)
                            message += " (" + parsed.Code + ")";
                    }
                }
                catch (e) {
                    // Not JSON, use raw error if available
                    if (error)
                        message = step + ": " + error;
                }
            }
            else if (error) {
                message = step + ": " + error;
            }
            return {
                statusCode: resolvedStatusCode,
                message: message
            };
        };
        DexcomApiImpl.prototype.authenticatePublisherAccount = function (callback) {
            return this.doPost(this._server + "/ShareWebServices/Services/General/AuthenticatePublisherAccount", {
                "accountName": this._username,
                "password": this._password,
                "applicationId": DexcomApiImpl.APPLICATION_ID
            }, callback);
        };
        DexcomApiImpl.prototype.loginById = function (accountId, callback) {
            return this.doPost(this._server + "/ShareWebServices/Services/General/LoginPublisherAccountById", {
                "accountId": accountId,
                "password": this._password,
                "applicationId": DexcomApiImpl.APPLICATION_ID
            }, callback);
        };
        DexcomApiImpl.prototype.fetchLatest = function (sessionId, maxCount, minutes, callback) {
            return this.doPost(this._server + "/ShareWebServices/Services/Publisher/ReadPublisherLatestGlucoseValues?" + qs__namespace.stringify({
                sessionID: sessionId,
                minutes: minutes === undefined ? 1440 : Math.max(1, minutes),
                maxCount: maxCount === undefined ? 1 : Math.max(1, maxCount),
            }), undefined, callback);
        };
        /**
         * Fetch data with session + UUID caching to reduce API calls.
         * Single-try design: tries once with current cache state, clears caches on failure.
         * External retry wrapper (fetchDataWithRetry) handles all retries.
         *
         * - Cold start: 3 calls (auth → login → fetch)
         * - Normal poll: 1 call (fetch with cached session)
         * - Session expired: returns error, clears sessionId. Next retry does login → fetch.
         */
        DexcomApiImpl.prototype.fetchDataCached = function (callback, maxCount, minutes) {
            var _this = this;
            // Helper to handle fetch result
            var handleFetchResult = function (error, response, body) {
                if (!response) {
                    callback({ error: _this.parseErrorResponse(undefined, error, body, "Fetch readings"), readings: [] });
                }
                else if (error != null || response.statusCode !== 200) {
                    // Session invalid - clear it so next retry starts fresh
                    console.log("[MMM-SugarValue] Fetch failed, clearing session");
                    _this._sessionId = null;
                    callback({ error: _this.parseErrorResponse(response.statusCode, error, body, "Fetch readings"), readings: [] });
                }
                else {
                    try {
                        var rawReadings = JSON.parse(body);
                        callback({ error: undefined, readings: rawReadings.map(function (r) { return new DexcomReadingImpl(r); }) });
                    }
                    catch (parseError) {
                        callback({ error: _this.parseErrorResponse(response.statusCode, parseError, body, "Parse readings"), readings: [] });
                    }
                }
            };
            // Helper to handle login result then fetch
            var handleLoginResult = function (error, response, body) {
                if (!response) {
                    callback({ error: _this.parseErrorResponse(undefined, error, body, "Login"), readings: [] });
                }
                else if (error != null || response.statusCode !== 200) {
                    // AccountId may be stale - clear it so next retry does full auth
                    console.log("[MMM-SugarValue] Login failed, clearing accountId");
                    _this._accountId = null;
                    callback({ error: _this.parseErrorResponse(response.statusCode, error, body, "Login"), readings: [] });
                }
                else {
                    var sessionId = _this.stripQuotes(body);
                    if (!sessionId) {
                        callback({ error: _this.parseErrorResponse(response.statusCode, "Invalid session response", body, "Login"), readings: [] });
                        return;
                    }
                    _this._sessionId = sessionId;
                    _this.fetchLatest(_this._sessionId, maxCount, minutes, handleFetchResult);
                }
            };
            // Main logic - try with current cache state
            if (this._sessionId) {
                this.fetchLatest(this._sessionId, maxCount, minutes, handleFetchResult);
            }
            else if (this._accountId) {
                this.loginById(this._accountId, handleLoginResult);
            }
            else {
                this.authenticatePublisherAccount(function (error, response, body) {
                    if (!response) {
                        callback({ error: _this.parseErrorResponse(undefined, error, body, "Authenticate"), readings: [] });
                    }
                    else if (error != null || response.statusCode !== 200) {
                        callback({ error: _this.parseErrorResponse(response.statusCode, error, body, "Authenticate"), readings: [] });
                    }
                    else {
                        var accountId = _this.stripQuotes(body);
                        if (!accountId) {
                            callback({ error: _this.parseErrorResponse(response.statusCode, "Invalid accountId response", body, "Authenticate"), readings: [] });
                            return;
                        }
                        _this._accountId = accountId;
                        _this.loginById(_this._accountId, handleLoginResult);
                    }
                });
            }
        };
        DexcomApiImpl.APPLICATION_ID = "d89443d2-327c-4a6f-89e5-496bbb0317db";
        DexcomApiImpl.AGENT = "Dexcom Share/3.0.2.11 CFNetwork/711.2.23 Darwin/14.0.0";
        DexcomApiImpl.CONTENT_TYPE = "application/json";
        DexcomApiImpl.ACCEPT = "application/json";
        return DexcomApiImpl;
    }());
    function DexcomApiFactory(server, username, password) {
        return new DexcomApiImpl(server, username, password);
    }

    var ModuleNotification;
    (function (ModuleNotification) {
        ModuleNotification["CONFIG"] = "CONFIG";
        ModuleNotification["DATA"] = "DATA";
        ModuleNotification["ALL_MODULES_STARTED"] = "ALL_MODULES_STARTED";
        ModuleNotification["REQUEST_HISTORY"] = "REQUEST_HISTORY";
        ModuleNotification["HISTORY_DATA"] = "HISTORY_DATA";
    })(ModuleNotification || (ModuleNotification = {}));

    var READING_MS = 300000;
    var PUBLICATION_DELAY_MS = 15000;
    var LATE_RECHECK_MS = 20000;
    var TIMEOUT_MS = 70000;
    // Align to the sample time, never to the time we happened to receive it.
    function nextDelay(sampleTime, now) {
        var due = sampleTime + READING_MS + PUBLICATION_DELAY_MS;
        if (due <= now)
            return LATE_RECHECK_MS;
        return Math.max(5000, due - now);
    }
    function startPolling(api, updateSecs, adaptive, publish) {
        var interval = isFinite(updateSecs) && updateSecs > 0 ? updateSecs * 1000 : READING_MS;
        var align = adaptive && interval === READING_MS;
        var stopped = false;
        var failures = 0;
        var next = setTimeout(poll, 500);
        var deadline;
        function poll() {
            var settled = false;
            var fail = function (message) { return finish({ error: { statusCode: -1, message: message }, readings: [] }); };
            // A late callback must never publish over a newer reading or start another loop.
            function finish(response) {
                if (settled || stopped)
                    return;
                settled = true;
                clearTimeout(deadline);
                clearTimeout(next);
                var reading = response.readings[0];
                var timestamp = reading && reading.date ? reading.date.getTime() : NaN;
                var now = Date.now();
                var delay = interval;
                if (response.error || !isFinite(timestamp) || timestamp > now + 60000) {
                    var limited = response.error && response.error.statusCode === 429;
                    if (align || limited) {
                        delay = limited ? READING_MS : Math.min(READING_MS, 30000 * Math.pow(2, failures));
                    }
                    failures = Math.min(failures + 1, 4);
                    if (!response.error) {
                        response = { error: { statusCode: -1, message: "No valid reading available" }, readings: [] };
                    }
                }
                else {
                    failures = 0;
                    if (align)
                        delay = nextDelay(timestamp, now);
                }
                next = setTimeout(poll, delay);
                publish(response);
            }
            function attempt(number) {
                if (settled || stopped)
                    return;
                try {
                    api.fetchDataCached(function (response) {
                        if (settled || stopped)
                            return;
                        // Preserve silent transient retries, but never retry a rate limit immediately.
                        if (response.error && response.error.statusCode !== 429 && number < 3) {
                            next = setTimeout(function () { return attempt(number + 1); }, number * 1000);
                        }
                        else {
                            finish(response);
                        }
                    }, 1);
                }
                catch (_a) {
                    fail("Unable to request readings");
                }
            }
            deadline = setTimeout(function () { return fail("API request timed out"); }, TIMEOUT_MS);
            attempt(1);
        }
        return function () {
            stopped = true;
            clearTimeout(next);
            clearTimeout(deadline);
        };
    }

    var NodeHelper = require("node_helper");
    module.exports = NodeHelper.create({
        api: undefined,
        socketNotificationReceived: function (notification, payload) {
            var _this = this;
            switch (notification) {
                case ModuleNotification.CONFIG:
                    var config = payload.config;
                    if (config !== undefined) {
                        this.stop();
                        this.api = DexcomApiFactory(config.serverUrl, config.username, config.password);
                        this.cancelPolling = startPolling(this.api, config.updateSecs, config.adaptivePolling !== false, function (apiResponse) { return _this._sendSocketNotification(ModuleNotification.DATA, { apiResponse: apiResponse }); });
                    }
                    break;
                case ModuleNotification.REQUEST_HISTORY:
                    if (this.api && payload.historyRequest) {
                        this.fetchHistoryData(payload.historyRequest.minutes, payload.historyRequest.requestId);
                    }
                    break;
            }
        },
        stop: function () {
            if (this.cancelPolling)
                this.cancelPolling();
            this.cancelPolling = undefined;
            this.api = undefined;
        },
        fetchHistoryData: function (minutes, requestId) {
            var _this = this;
            if (!this.api)
                return;
            // Calculate maxCount: ~1 reading per 5 minutes
            var maxCount = Math.ceil(minutes / 5) + 1;
            var api = this.api;
            api.fetchDataCached(function (response) {
                if (api !== _this.api)
                    return;
                _this._sendSocketNotification(ModuleNotification.HISTORY_DATA, {
                    historyResponse: response,
                    historyRequest: { minutes: minutes, requestId: requestId }
                });
            }, maxCount, minutes);
        },
        _sendSocketNotification: function (notification, payload) {
            if (this.sendSocketNotification !== undefined) {
                this.sendSocketNotification(notification, payload);
            }
            else {
                console.error("[MMM-SugarValue] sendSocketNotification is not present");
            }
        },
    });

}));

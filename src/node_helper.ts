import { Config } from "./Config";
import { DexcomApi } from "./dexcom/DexcomApi";
import { DexcomApiResponse } from "./dexcom/DexcomApiResponse";
import { DexcomApiFactory } from "./dexcom/DexcomApiImpl";
import { ModuleNotification } from "./ModuleNotification";
import { NotificationPayload } from "./NotificationPayload";
import { startPolling } from "./polling";

const NodeHelper = require("node_helper");

interface MagicMirrorNodeHelperApi {
    socketNotificationReceived?(notification: ModuleNotification, payload: NotificationPayload): void;
    sendSocketNotification?(notification: ModuleNotification, payload: NotificationPayload): void;
}

interface ModuleNodeHelper extends MagicMirrorNodeHelperApi {
    api: DexcomApi | undefined;
    cancelPolling?: () => void;
    stop(): void;
    fetchHistoryData(minutes: number, requestId: number): void;
    _sendSocketNotification(notification: ModuleNotification, payload: NotificationPayload): void;
}

module.exports = NodeHelper.create({
    api: undefined as DexcomApi | undefined,
    socketNotificationReceived(notification: ModuleNotification, payload: NotificationPayload) {
        switch (notification) {
            case ModuleNotification.CONFIG:
                const config: Config | undefined = payload.config;
                if (config !== undefined) {
                    this.stop();
                    this.api = DexcomApiFactory(config.serverUrl, config.username, config.password);
                    this.cancelPolling = startPolling(
                        this.api, config.updateSecs, config.adaptivePolling !== false,
                        apiResponse => this._sendSocketNotification(ModuleNotification.DATA, { apiResponse })
                    );
                }
                break;
            case ModuleNotification.REQUEST_HISTORY:
                if (this.api && payload.historyRequest) {
                    this.fetchHistoryData(payload.historyRequest.minutes, payload.historyRequest.requestId);
                }
                break;
        }
    },
    stop() {
        if (this.cancelPolling) this.cancelPolling();
        this.cancelPolling = undefined;
        this.api = undefined;
    },
    fetchHistoryData(minutes: number, requestId: number): void {
        if (!this.api) return;

        // Calculate maxCount: ~1 reading per 5 minutes
        const maxCount = Math.ceil(minutes / 5) + 1;

        const api = this.api;
        api.fetchDataCached((response: DexcomApiResponse) => {
            if (api !== this.api) return;
            this._sendSocketNotification(ModuleNotification.HISTORY_DATA, {
                historyResponse: response,
                historyRequest: { minutes, requestId }
            });
        }, maxCount, minutes);
    },
    _sendSocketNotification(notification: ModuleNotification, payload: NotificationPayload): void {
        if (this.sendSocketNotification !== undefined) {
            this.sendSocketNotification(notification, payload);
        } else {
            console.error("[MMM-SugarValue] sendSocketNotification is not present");
        }
    },
} as ModuleNodeHelper);

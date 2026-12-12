const { fetch, Agent } = require("undici");
const AppError = require("../utils/AppError");

const TIMEOUT_MS = 30000;

// IPv4 only (avoids broken IPv6 routes) and hard timeouts, so a slow
// Safaricom response can never hang a customer's request.
const agent = new Agent({
    connect: { family: 4, timeout: TIMEOUT_MS },
    headersTimeout: TIMEOUT_MS,
    bodyTimeout: TIMEOUT_MS
});

const darajaHost = () =>
    process.env.DARAJA_ENV === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";

// Daraja expects East Africa Time (UTC+3) in YYYYMMDDHHmmss format.
const eatTimestamp = () =>
    new Date(Date.now() + 3 * 60 * 60 * 1000)
        .toISOString()
        .replace(/[-:TZ.]/g, "")
        .slice(0, 14);

const normalizePhone = (phone) => {
    let value = String(phone || "").replace(/\D/g, "");

    if (value.startsWith("0")) value = "254" + value.slice(1);
    if (value.startsWith("7") || value.startsWith("1")) value = "254" + value;

    if (!/^254[17]\d{8}$/.test(value)) {
        throw new AppError("Enter a valid Kenyan Safaricom phone number.", 400);
    }

    return value;
};

async function darajaFetch(path, options = {}) {
    let response;

    try {
        response = await fetch(`${darajaHost()}${path}`, {
            ...options,
            dispatcher: agent,
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
    } catch (error) {
        console.error("Daraja network error:", error.message);
        throw new AppError(
            "Could not reach Safaricom. Please try again shortly.",
            502,
            error
        );
    }

    const data = await response.json().catch(() => ({}));
    return { response, data };
}

let cachedToken = { value: null, expiresAt: 0 };

async function getAccessToken() {
    if (cachedToken.value && Date.now() < cachedToken.expiresAt) {
        return cachedToken.value;
    }

    const key = process.env.DARAJA_CONSUMER_KEY;
    const secret = process.env.DARAJA_CONSUMER_SECRET;

    if (!key || !secret) {
        console.error("Daraja consumer credentials are not configured.");
        throw new AppError("M-Pesa is not configured on the server.", 500);
    }

    const credentials = Buffer.from(`${key}:${secret}`).toString("base64");

    const { response, data } = await darajaFetch(
        "/oauth/v1/generate?grant_type=client_credentials",
        { headers: { Authorization: `Basic ${credentials}` } }
    );

    if (!response.ok || !data.access_token) {
        console.error("Daraja token error:", data);
        throw new AppError("Could not connect to M-Pesa. Please try again.", 502);
    }

    const lifetimeSeconds = (Number(data.expires_in) || 3599) - 60;
    cachedToken = {
        value: data.access_token,
        expiresAt: Date.now() + lifetimeSeconds * 1000
    };

    return cachedToken.value;
}

function stkCredentials() {
    const shortcode = process.env.DARAJA_SHORTCODE;
    const passkey = process.env.DARAJA_PASSKEY;

    if (!shortcode || !passkey) {
        console.error("Daraja shortcode/passkey are not configured.");
        throw new AppError("M-Pesa is not configured on the server.", 500);
    }

    const timestamp = eatTimestamp();
    const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");

    return { shortcode, timestamp, password };
}

async function stkPush({ phone, amount, reference, description }) {
    const callbackUrl = process.env.DARAJA_CALLBACK_URL;

    if (!callbackUrl || !callbackUrl.startsWith("https://")) {
        console.error("DARAJA_CALLBACK_URL must be set and use HTTPS.");
        throw new AppError("M-Pesa is not configured on the server.", 500);
    }

    const { shortcode, timestamp, password } = stkCredentials();
    const token = await getAccessToken();

    const { response, data } = await darajaFetch(
        "/mpesa/stkpush/v1/processrequest",
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                BusinessShortCode: shortcode,
                Password: password,
                Timestamp: timestamp,
                TransactionType: "CustomerPayBillOnline",
                Amount: amount,
                PartyA: phone,
                PartyB: shortcode,
                PhoneNumber: phone,
                CallBackURL: callbackUrl,
                AccountReference: reference,
                TransactionDesc: description
            })
        }
    );

    if (!response.ok || data.ResponseCode !== "0") {
        console.error("Daraja STK error:", data);
        throw new AppError(
            data.errorMessage ||
                data.ResponseDescription ||
                "Safaricom could not initiate the payment.",
            502
        );
    }

    return data;
}

// Asks Safaricom what happened to an STK push.
// Returns { done: true, resultCode, description } once the outcome is known,
// or { done: false } while the customer is still being prompted / it is processing.
async function stkQuery(checkoutRequestId) {
    const { shortcode, timestamp, password } = stkCredentials();
    const token = await getAccessToken();

    const { data } = await darajaFetch("/mpesa/stkpushquery/v1/query", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            BusinessShortCode: shortcode,
            Password: password,
            Timestamp: timestamp,
            CheckoutRequestID: checkoutRequestId
        })
    });

    if (data.ResultCode !== undefined && data.ResultCode !== null) {
        return {
            done: true,
            resultCode: Number(data.ResultCode),
            description: data.ResultDesc || ""
        };
    }

    // e.g. errorCode 500.001.1001 "The transaction is being processed"
    return { done: false, raw: data };
}

module.exports = {
    normalizePhone,
    stkPush,
    stkQuery,
    eatTimestamp
};

require("dotenv").config();
const pool = require("../config/db");
const https = require("https");

const darajaHost = () =>
  process.env.DARAJA_ENV === "production"
    ? "https://api.safaricom.co.ke"
    : "https://sandbox.safaricom.co.ke";

function httpsPost(urlString, headers, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const payload = body ? JSON.stringify(body) : null;

    const req = https.request(
      {
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: "POST",
        headers: {
          ...headers,
          ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
        },
        timeout: 60000, // 60 seconds socket timeout
        family: 4,      // force IPv4 — avoid broken IPv6
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Socket timeout after 60s"));
    });
    req.on("error", reject);

    if (payload) req.write(payload);
    req.end();
  });
}

function httpsGet(urlString, headers) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const req = https.request(
      {
        hostname: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: "GET",
        headers,
        timeout: 60000,
        family: 4,
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Socket timeout after 60s")));
    req.on("error", reject);
    req.end();
  });
}

async function getAccessToken() {
  const key = process.env.DARAJA_CONSUMER_KEY;
  const secret = process.env.DARAJA_CONSUMER_SECRET;
  const credentials = Buffer.from(`${key}:${secret}`).toString("base64");
  console.log("Getting access token...");
  const r = await httpsGet(
    `${darajaHost()}/oauth/v1/generate?grant_type=client_credentials`,
    { Authorization: `Basic ${credentials}` }
  );
  if (!r.body.access_token) {
    throw new Error(r.body.errorMessage || "No access token returned");
  }
  console.log("Access token received ✓");
  return r.body.access_token;
}

async function queryStk() {
  try {
    const shortcode = process.env.DARAJA_SHORTCODE;
    const passkey = process.env.DARAJA_PASSKEY;

    const r = await pool.query(
      `SELECT p.id, p.checkout_request_id, o.order_number
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.id = 1 ORDER BY p.id DESC LIMIT 1`
    );
    const payment = r.rows[0];
    if (!payment?.checkout_request_id) throw new Error("No CheckoutRequestID");

    const token = await getAccessToken();
    const ts = new Date(Date.now() + 3 * 60 * 60 * 1000)
      .toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    const pw = Buffer.from(`${shortcode}${passkey}${ts}`).toString("base64");

    console.log("Querying:", payment.order_number);

    const res = await httpsPost(
      `${darajaHost()}/mpesa/stkpushquery/v1/query`,
      { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      {
        BusinessShortCode: shortcode,
        Password: pw,
        Timestamp: ts,
        CheckoutRequestID: payment.checkout_request_id,
      }
    );

    console.log("STATUS:", res.status);
    console.log("RESULT:", JSON.stringify(res.body, null, 2));
  } catch (e) {
    console.error("ERROR:", e.message);
    if (e.code) console.error("CODE:", e.code);
  } finally {
    await pool.end();
  }
}

queryStk();

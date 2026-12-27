// Minimal Chrome DevTools Protocol client. No npm install required.
// Talks to a Chrome already running with --remote-debugging-port=9222,
// which lets us reuse the logged-in Spokeo session instead of re-authenticating.

const HOST = process.env.CDP_HOST || "127.0.0.1";
const PORT = process.env.CDP_PORT || "9222";

export async function listTargets() {
  const res = await fetch(`http://${HOST}:${PORT}/json/list`);
  if (!res.ok) throw new Error(`CDP list failed: ${res.status} — is Chrome running with --remote-debugging-port=${PORT}?`);
  return res.json();
}

export async function openTab(url) {
  const res = await fetch(`http://${HOST}:${PORT}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!res.ok) throw new Error(`CDP new tab failed: ${res.status}`);
  return res.json();
}

export async function closeTab(id) {
  await fetch(`http://${HOST}:${PORT}/json/close/${id}`).catch(() => {});
}

// Connects to a tab's websocket and returns a request/response CDP session.
export async function attach(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("CDP websocket error")), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }
    }, 45_000).unref?.();
  });

  return { send, close: () => ws.close() };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Navigate and wait for the document to settle.
export async function goto(session, url, { timeout = 30_000 } = {}) {
  await session.send("Page.enable");
  await session.send("Page.navigate", { url });
  const deadline = Date.now() + timeout;
  await sleep(600);
  while (Date.now() < deadline) {
    const { result } = await session.send("Runtime.evaluate", {
      expression: "document.readyState",
      returnByValue: true,
    });
    if (result?.value === "complete") break;
    await sleep(400);
  }
  await sleep(900); // let client-side hydration paint contact blocks
}

export async function evaluate(session, expression) {
  const { result, exceptionDetails } = await session.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.text || "page eval failed");
  return result?.value;
}

// Copies songs straight from one device to another.
// The first device shows a code, and the second device types it in.
// PeerJS (peerjs.min.js) helps the two devices find each other.

const ID_START = "my-432-player-";
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no easily confused characters
const CHUNK = 16 * 1024;        // songs travel in small pieces
const MAX_WAITING = 1024 * 1024; // pause when this much is waiting to go out

const box = $("transfer");
let peer = null;
let wakeLock = null;
let finished = false;

const songKey = (title, size) => `${title}|${size}`;

// ---------- 1. The pop-up ----------
function showStep(step) {
  for (const name of ["choose", "send", "get", "progress"]) {
    $(`step-${name}`).hidden = name !== step;
  }
}
function say(text) { $("transfer-status").textContent = text; }
function showProgress(done, total) {
  showStep("progress");
  $("transfer-bar").max = Math.max(total, 1);
  $("transfer-bar").value = total ? done : 1;
}

function stopTransfer() {
  const old = peer;
  peer = null;
  old?.destroy();
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

function fail(text) {
  if (finished) return;
  finished = true;
  stopTransfer();
  showStep("choose");
  say(text);
}

function finish(text) {
  finished = true;
  showProgress(1, 1);
  say(text);
}

async function begin() {
  stopTransfer();
  finished = false;
  // Keeps the screen on while songs copy, where the device allows it
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { /* not available */ }
}

$("open-transfer").addEventListener("click", () => {
  showStep("choose");
  say("");
  box.showModal();
});
$("close-transfer").addEventListener("click", () => box.close());
box.addEventListener("close", () => { finished = true; stopTransfer(); });

function explain(error) {
  console.error(error);
  if (error.type === "peer-unavailable") return "That code didn't work. Check it, and keep the app open on the other device.";
  if (error.type === "browser-incompatible") return "This browser can't copy songs between devices.";
  return "Couldn't connect. Check the internet on both devices and try again.";
}

function count(number) { return `${number} ${number === 1 ? "song" : "songs"}`; }

// ---------- 2. Sending ----------
$("start-send").addEventListener("click", async () => {
  if (songs.length === 0) return say("There are no songs on this device to send.");
  await begin();
  say("Getting a code...");
  const random = crypto.getRandomValues(new Uint32Array(6));
  const code = [...random].map((n) => CODE_LETTERS[n % CODE_LETTERS.length]).join("");

  const me = (peer = new Peer(ID_START + code));
  let connected = false;
  me.on("open", () => {
    if (connected || peer !== me) return;
    $("code").textContent = code;
    showStep("send");
    say("Waiting for your other device...");
  });
  me.on("error", (error) => { if (peer === me && !connected) fail(explain(error)); });
  me.on("connection", (link) => {
    if (connected) return link.close(); // one device at a time
    connected = true;
    sendSongs(link);
  });
});

function sendSongs(link) {
  const waiting = []; // messages from the other device
  let wake = null;
  let closed = false;
  const nextMessage = async () => {
    while (waiting.length === 0) {
      if (closed) throw new Error("closed");
      await new Promise((resolve) => { wake = resolve; });
    }
    return waiting.shift();
  };
  link.on("data", (data) => { waiting.push(JSON.parse(data)); wake?.(); });
  link.on("close", () => { closed = true; wake?.(); });
  link.on("error", () => { closed = true; wake?.(); });
  say("Connecting...");

  (async () => {
    const hello = await nextMessage(); // the songs the other device already has
    const have = new Set(hello.have);
    const toSend = songs.filter((song) => !have.has(songKey(song.title, song.file.size)));
    link.send(JSON.stringify({ type: "start", total: toSend.length }));

    for (const [index, song] of toSend.entries()) {
      showProgress(index, toSend.length);
      say(`Sending ${index + 1} of ${toSend.length}: ${song.title}`);
      link.send(JSON.stringify({
        type: "song", title: song.title, shift: song.shift, size: song.file.size, mime: song.file.type,
      }));
      const channel = link.dataChannel;
      for (let at = 0; at < song.file.size; at += CHUNK * 16) {
        const part = await song.file.slice(at, at + CHUNK * 16).arrayBuffer();
        for (let i = 0; i < part.byteLength; i += CHUNK) link.send(part.slice(i, i + CHUNK));
        while (channel.bufferedAmount > MAX_WAITING) {
          if (closed || channel.readyState !== "open") throw new Error("closed");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      link.send(JSON.stringify({ type: "end" }));
      const answer = await nextMessage(); // wait until it is safely saved
      if (answer.type !== "saved") throw new Error("not saved");
    }
    link.send(JSON.stringify({ type: "done" }));
    finish(toSend.length ? `Done! Sent ${count(toSend.length)}.` : "Your other device already has every song.");
  })().catch((error) => {
    console.error(error);
    fail(error.message === "not saved"
      ? "The other device couldn't save a song. It may be out of space."
      : "The connection stopped. Songs already copied are safe. Start again to send the rest.");
  });
}

// ---------- 3. Receiving ----------
$("start-get").addEventListener("click", () => {
  showStep("get");
  say("");
  $("code-input").value = "";
  $("code-input").focus();
});

$("code-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = $("code-input").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 6) return say("The code has 6 letters and numbers.");
  await begin();
  say("Connecting...");

  const me = (peer = new Peer());
  let connected = false;
  setTimeout(() => {
    if (peer === me && !connected) fail("Couldn't connect. Put both devices on the same Wi-Fi and try again.");
  }, 30000);
  me.on("error", (error) => { if (peer === me && !connected) fail(explain(error)); });
  me.on("open", () => {
    if (peer !== me || connected) return;
    const link = me.connect(ID_START + code, { serialization: "raw", reliable: true });
    link.on("open", () => {
      connected = true;
      link.send(JSON.stringify({
        type: "hello", have: songs.map((song) => songKey(song.title, song.file.size)),
      }));
    });
    receiveSongs(link);
  });
});

function receiveSongs(link) {
  let total = 0;
  let saved = 0;
  let incoming = null; // the song arriving now
  let pieces = [];
  let queue = Promise.resolve(); // handles messages one at a time, in order

  async function handle(data) {
    if (typeof data !== "string") {
      pieces.push(data);
      return;
    }
    const message = JSON.parse(data);
    if (message.type === "start") {
      total = message.total;
    } else if (message.type === "song") {
      incoming = message;
      pieces = [];
      showProgress(saved, total);
      say(`Getting ${saved + 1} of ${total}: ${message.title}`);
    } else if (message.type === "end") {
      const file = new Blob(pieces, { type: incoming.mime || "audio/mpeg" });
      pieces = [];
      const song = { title: incoming.title, file, shift: incoming.shift };
      try {
        if (file.size !== incoming.size) throw new Error("Part of the song is missing");
        song.id = await store("add", song);
      } catch (error) {
        console.error(error);
        link.send(JSON.stringify({ type: "failed" }));
        finished = true;
        showStep("choose");
        say(`Couldn't save "${song.title}". This device may be out of space.`);
        return;
      }
      songs.push(song);
      saved += 1;
      showSongs();
      showProgress(saved, total);
      link.send(JSON.stringify({ type: "saved" }));
    } else if (message.type === "done") {
      finish(total ? `Done! ${count(saved)} added.` : "This device already has every song.");
    }
  }

  link.on("data", (data) => { queue = queue.then(() => handle(data)).catch(console.error); });
  link.on("close", () => {
    queue.then(() => fail("The connection stopped. Songs already copied are safe. Start again to get the rest."));
  });
}
